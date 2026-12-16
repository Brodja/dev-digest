import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { CiPostAs, CiRunStatus } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';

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

const RUN_STATUSES: CiRunStatus[] = ['running', 'succeeded', 'failed', 'skipped'];

export class CiRepository {
  constructor(private db: Db) {}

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
    const [row] = await this.db
      .select({
        status: t.ciRuns.status,
        ranAt: t.ciRuns.ranAt,
        githubUrl: t.ciRuns.githubUrl,
      })
      .from(t.ciRuns)
      .where(
        and(
          eq(t.ciRuns.repoId, repoId),
          or(eq(t.ciRuns.agentId, agentId), isNull(t.ciRuns.agentId)),
          isNotNull(t.ciRuns.ranAt),
          inArray(t.ciRuns.status, RUN_STATUSES),
        ),
      )
      .orderBy(desc(t.ciRuns.ranAt))
      .limit(1);
    if (!row?.ranAt || !row.status) return null;
    return { status: row.status as CiRunStatus, ranAt: row.ranAt, githubUrl: row.githubUrl };
  }

  /** The agent's installations, oldest export first, each with its newest run. */
  async list(agentId: string): Promise<Array<{ row: InstallationRow; lastRun: LastRunRow | null }>> {
    const rows = await this.db
      .select()
      .from(t.ciInstallations)
      .where(eq(t.ciInstallations.agentId, agentId))
      .orderBy(t.ciInstallations.installedAt, t.ciInstallations.id);
    return Promise.all(
      rows.map(async (row) => ({ row, lastRun: await this.lastRun(row.repoId, agentId) })),
    );
  }
}
