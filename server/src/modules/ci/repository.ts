import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { CiPostAs, CiRunStatus } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { OutcomeRow } from './results.js';

/**
 * Data access of the CI export: `ci_installations` and the newest `ci_runs`
 * row per installation (Plan 021 writes the runs). Workspace scoping goes
 * through `repos`; the agent is checked by the service before any call here.
 */

export interface RepoRow {
  id: string;
  owner: string;
  name: string;
  fullName: string;
}

export type InstallationRow = typeof t.ciInstallations.$inferSelect;

export interface LastRunRow {
  status: CiRunStatus;
  ranAt: Date;
  githubUrl: string | null;
}

export interface SaveInstallation {
  agentId: string;
  repoId: string;
  /** `owner/name` */
  repo: string;
  /** Used only when the row is new: the slug of an installation never changes. */
  slug: string;
  agentVersion: number;
  reopened: boolean;
  postAs: CiPostAs;
  configHash: string;
  /** Only a hand-edited workflow text. */
  workflow: string | null;
  /** The new PR link; null keeps the earlier one. */
  prUrl: string | null;
}

/** The two methods of the review repository this module uses, on a given connection. */
export interface CiRunStore {
  addCiRun(values: {
    workspaceId: string;
    agentId: string;
    model: string | null;
    status: 'done' | 'failed';
    durationMs: number | null;
    costUsd: number | null;
    findingsCount: number | null;
    ranAt: Date;
  }): Promise<string>;
  deleteAgentRun(workspaceId: string, runId: string): Promise<boolean>;
}

/** A repository with at least one installation. */
export interface InstalledRepo extends RepoRow {
  /** The workflow was seen on GitHub (any installation of the repository). */
  workflowSeen: boolean;
}

/** What one refresh stores for one workflow run. */
export interface StoreRunInput {
  workspaceId: string;
  repoId: string;
  githubRunId: number;
  attempt: number;
  finished: boolean;
  githubUrl: string;
  /** Start of the workflow run. */
  ranAt: Date;
  rows: OutcomeRow[];
}

/** A stored `ci_runs` row of a workflow run, with its repository name. */
export interface StoredCiRun {
  id: string;
  repo: string;
  prNumber: number | null;
  agentId: string | null;
  agent: string | null;
  status: string | null;
  reason: string | null;
  verdict: string | null;
  findingsCount: number | null;
  costUsd: number | null;
  durationMs: number | null;
  ranAt: Date | null;
  githubUrl: string | null;
  commitSha: string | null;
  model: string | null;
  agentVersion: number | null;
  runnerVersion: string | null;
}

const RUN_LIST_LIMIT = 100;

const RUN_STATUSES: CiRunStatus[] = ['running', 'succeeded', 'failed', 'skipped'];

export class CiRepository {
  constructor(
    private db: Db,
    private reviewRepoIn: (db: Db) => CiRunStore,
  ) {}

  async getRepo(workspaceId: string, repoId: string): Promise<RepoRow | undefined> {
    const [row] = await this.db
      .select({
        id: t.repos.id,
        owner: t.repos.owner,
        name: t.repos.name,
        fullName: t.repos.fullName,
      })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    return row;
  }

  async getInstallation(agentId: string, repoId: string): Promise<InstallationRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.ciInstallations)
      .where(and(eq(t.ciInstallations.agentId, agentId), eq(t.ciInstallations.repoId, repoId)));
    return row;
  }

  /** Slugs of the other agents' installations in this repository. */
  async otherSlugs(repoId: string, agentId: string): Promise<string[]> {
    const rows = await this.db
      .select({ slug: t.ciInstallations.slug })
      .from(t.ciInstallations)
      .where(and(eq(t.ciInstallations.repoId, repoId), ne(t.ciInstallations.agentId, agentId)));
    return rows.map((r) => r.slug);
  }

  /** The newest installation in this repository (by `updated_at`), of any agent. */
  async newestInstallation(repoId: string): Promise<InstallationRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.ciInstallations)
      .where(eq(t.ciInstallations.repoId, repoId))
      .orderBy(desc(t.ciInstallations.updatedAt))
      .limit(1);
    return row;
  }

  /**
   * One installation per (agent, repository). An existing row keeps its `slug`
   * and `installed_at`, and keeps `pr_url` when there is no new link.
   */
  async save(input: SaveInstallation): Promise<InstallationRow> {
    const [row] = await this.db
      .insert(t.ciInstallations)
      .values({
        agentId: input.agentId,
        repoId: input.repoId,
        repo: input.repo,
        targetType: 'gha',
        slug: input.slug,
        agentVersion: input.agentVersion,
        reopened: input.reopened,
        postAs: input.postAs,
        configHash: input.configHash,
        workflow: input.workflow,
        prUrl: input.prUrl,
      })
      .onConflictDoUpdate({
        target: [t.ciInstallations.agentId, t.ciInstallations.repoId],
        set: {
          repo: input.repo,
          agentVersion: input.agentVersion,
          reopened: input.reopened,
          postAs: input.postAs,
          configHash: input.configHash,
          workflow: input.workflow,
          prUrl: input.prUrl ?? sql`${t.ciInstallations.prUrl}`,
          updatedAt: sql`now()`,
        },
      })
      .returning();
    return row!;
  }

  /** The newest run of this repository that belongs to this agent or to no agent. */
  async lastRun(repoId: string, agentId: string): Promise<LastRunRow | null> {
    return (await this.lastRuns([repoId], agentId)).get(repoId) ?? null;
  }

  /** `lastRun` of several repositories in one query, by repository id; a repository without a run is absent. */
  private async lastRuns(repoIds: string[], agentId: string): Promise<Map<string, LastRunRow>> {
    if (repoIds.length === 0) return new Map();
    const rows = await this.db
      .selectDistinctOn([t.ciRuns.repoId], {
        repoId: t.ciRuns.repoId,
        status: t.ciRuns.status,
        ranAt: t.ciRuns.ranAt,
        githubUrl: t.ciRuns.githubUrl,
      })
      .from(t.ciRuns)
      .where(
        and(
          inArray(t.ciRuns.repoId, repoIds),
          // "No agent" = a row that names neither an agent nor a slug (C-7, EC-18).
          or(
            eq(t.ciRuns.agentId, agentId),
            and(isNull(t.ciRuns.agentId), isNull(t.ciRuns.slug)),
          ),
          isNotNull(t.ciRuns.ranAt),
          inArray(t.ciRuns.status, RUN_STATUSES),
        ),
      )
      .orderBy(t.ciRuns.repoId, desc(t.ciRuns.ranAt));
    const out = new Map<string, LastRunRow>();
    for (const r of rows) {
      if (r.ranAt) out.set(r.repoId, { status: r.status as CiRunStatus, ranAt: r.ranAt, githubUrl: r.githubUrl });
    }
    return out;
  }

  /** The agent's installations, oldest export first, each with its newest run. */
  async list(agentId: string): Promise<Array<{ row: InstallationRow; lastRun: LastRunRow | null }>> {
    const rows = await this.db
      .select()
      .from(t.ciInstallations)
      .where(eq(t.ciInstallations.agentId, agentId))
      .orderBy(t.ciInstallations.installedAt, t.ciInstallations.id);
    const lastRuns = await this.lastRuns(
      rows.map((row) => row.repoId),
      agentId,
    );
    return rows.map((row) => ({ row, lastRun: lastRuns.get(row.repoId) ?? null }));
  }

  // ------------------------------------------------------------------ refresh (plan 021)

  /** The workspace's repositories with an installation. */
  async installedRepos(workspaceId: string): Promise<InstalledRepo[]> {
    const rows = await this.db
      .select({
        id: t.repos.id,
        owner: t.repos.owner,
        name: t.repos.name,
        fullName: t.repos.fullName,
        workflowSeen: sql<boolean>`bool_or(${t.ciInstallations.workflowSeen})`,
      })
      .from(t.repos)
      .innerJoin(t.ciInstallations, eq(t.ciInstallations.repoId, t.repos.id))
      .where(eq(t.repos.workspaceId, workspaceId))
      .groupBy(t.repos.id)
      .orderBy(asc(t.repos.fullName));
    return rows;
  }

  /** The workflow was listed by GitHub: set for every installation of the repository. */
  async markWorkflowSeen(repoId: string): Promise<void> {
    await this.db
      .update(t.ciInstallations)
      .set({ workflowSeen: true })
      .where(eq(t.ciInstallations.repoId, repoId));
  }

  /** Attempt and `finished` of the stored workflow runs, by GitHub run id. */
  async storedWorkflowRuns(
    repoId: string,
    githubRunIds: number[],
  ): Promise<Map<number, { attempt: number; finished: boolean }>> {
    if (githubRunIds.length === 0) return new Map();
    const rows = await this.db
      .select({
        id: t.ciWorkflowRuns.githubRunId,
        attempt: t.ciWorkflowRuns.runAttempt,
        finished: t.ciWorkflowRuns.finished,
      })
      .from(t.ciWorkflowRuns)
      .where(
        and(
          eq(t.ciWorkflowRuns.repoId, repoId),
          inArray(t.ciWorkflowRuns.githubRunId, githubRunIds),
        ),
      );
    return new Map(rows.map((r) => [r.id, { attempt: r.attempt, finished: r.finished }]));
  }

  /**
   * S7: one statement. Removes the unfinished workflow runs that GitHub did not
   * list and whose id is below the highest listed; the cascade takes their rows.
   * The condition is in the statement, so a run another refresh has just
   * finished stays. No ids, no statement.
   */
  async removeStaleRuns(repoId: string, listedIds: number[]): Promise<void> {
    if (listedIds.length === 0) return;
    await this.db
      .delete(t.ciWorkflowRuns)
      .where(
        and(
          eq(t.ciWorkflowRuns.repoId, repoId),
          eq(t.ciWorkflowRuns.finished, false),
          sql`${t.ciWorkflowRuns.githubRunId} NOT IN (${sql.join(
            listedIds.map((id) => sql`${id}`),
            sql`, `,
          )})`,
          lt(t.ciWorkflowRuns.githubRunId, Math.max(...listedIds)),
        ),
      );
  }

  /**
   * S4: one transaction per workflow run. It starts with an upsert that changes
   * the row only for a higher attempt, or for the same attempt going from
   * unfinished to finished; no row back means another refresh got there first
   * and nothing is written. Then the old rows and their agent runs go, and the
   * new rows (with one agent run per slug that has an installation) come.
   * Returns false when nothing was written.
   */
  async storeRun(input: StoreRunInput): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [wf] = await tx
        .insert(t.ciWorkflowRuns)
        .values({
          repoId: input.repoId,
          githubRunId: input.githubRunId,
          runAttempt: input.attempt,
          finished: input.finished,
        })
        .onConflictDoUpdate({
          target: [t.ciWorkflowRuns.repoId, t.ciWorkflowRuns.githubRunId],
          set: { runAttempt: input.attempt, finished: input.finished },
          setWhere: sql`${t.ciWorkflowRuns.runAttempt} < excluded.run_attempt
            OR (${t.ciWorkflowRuns.runAttempt} = excluded.run_attempt
              AND NOT ${t.ciWorkflowRuns.finished} AND excluded.finished)`,
        })
        .returning({ id: t.ciWorkflowRuns.id });
      if (!wf) return false;

      const store = this.reviewRepoIn(tx as unknown as Db);
      const old = await tx
        .delete(t.ciRuns)
        .where(eq(t.ciRuns.workflowRunId, wf.id))
        .returning({ agentRunId: t.ciRuns.agentRunId });
      for (const o of old) {
        if (o.agentRunId) await store.deleteAgentRun(input.workspaceId, o.agentRunId);
      }

      const installs = await tx
        .select({
          id: t.ciInstallations.id,
          agentId: t.ciInstallations.agentId,
          slug: t.ciInstallations.slug,
        })
        .from(t.ciInstallations)
        .where(eq(t.ciInstallations.repoId, input.repoId));
      const bySlug = new Map(installs.map((i) => [i.slug, i]));

      for (const row of input.rows) {
        const install = row.slug === null ? undefined : bySlug.get(row.slug);
        const agentRunId = install
          ? await store.addCiRun({
              workspaceId: input.workspaceId,
              agentId: install.agentId,
              model: row.model,
              status: row.status === 'succeeded' ? 'done' : 'failed',
              durationMs: row.durationMs,
              costUsd: row.costUsd,
              findingsCount: row.findingsCount,
              ranAt: input.ranAt,
            })
          : null;
        await tx.insert(t.ciRuns).values({
          ciInstallationId: install?.id ?? null,
          repoId: input.repoId,
          agentId: install?.agentId ?? null,
          prNumber: row.prNumber,
          ranAt: input.ranAt,
          status: row.status,
          findingsCount: row.findingsCount,
          costUsd: row.costUsd,
          githubUrl: input.githubUrl,
          source: 'ci',
          workflowRunId: wf.id,
          agentRunId,
          slug: row.slug,
          agent: row.agent,
          reason: row.reason,
          verdict: row.verdict,
          commitSha: row.commitSha,
          model: row.model,
          runnerVersion: row.runnerVersion,
          durationMs: row.durationMs,
          agentVersion: row.agentVersion,
        });
      }
      return true;
    });
  }

  /** C-9: stored rows of workflow runs, newest first (at most 100), of the workspace. */
  async listRuns(workspaceId: string, agentId?: string): Promise<StoredCiRun[]> {
    return this.db
      .select({
        id: t.ciRuns.id,
        repo: t.repos.fullName,
        prNumber: t.ciRuns.prNumber,
        agentId: t.ciRuns.agentId,
        agent: t.ciRuns.agent,
        status: t.ciRuns.status,
        reason: t.ciRuns.reason,
        verdict: t.ciRuns.verdict,
        findingsCount: t.ciRuns.findingsCount,
        costUsd: t.ciRuns.costUsd,
        durationMs: t.ciRuns.durationMs,
        ranAt: t.ciRuns.ranAt,
        githubUrl: t.ciRuns.githubUrl,
        commitSha: t.ciRuns.commitSha,
        model: t.ciRuns.model,
        agentVersion: t.ciRuns.agentVersion,
        runnerVersion: t.ciRuns.runnerVersion,
      })
      .from(t.ciRuns)
      .innerJoin(t.repos, eq(t.repos.id, t.ciRuns.repoId))
      .innerJoin(t.ciWorkflowRuns, eq(t.ciWorkflowRuns.id, t.ciRuns.workflowRunId))
      .where(
        and(
          eq(t.repos.workspaceId, workspaceId),
          agentId ? eq(t.ciRuns.agentId, agentId) : undefined,
        ),
      )
      .orderBy(
        desc(t.ciRuns.ranAt),
        desc(t.ciWorkflowRuns.githubRunId),
        asc(t.ciRuns.slug),
      )
      .limit(RUN_LIST_LIMIT);
  }
}
