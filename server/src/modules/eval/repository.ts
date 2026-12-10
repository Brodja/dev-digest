import { and, asc, desc, eq, inArray, lte, ne, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { ExpectedRange } from '@devdigest/shared';
import {
  DASHBOARD_RECENT_RUNS,
  INTERRUPTED_MESSAGE,
  MAX_CASES_PER_AGENT,
  MAX_RUN_LIST,
  RECALL_SERIES_POINTS,
} from './constants.js';
import {
  expectedCount,
  snapshotRun,
  type CaseResultWrite,
  type LoadedRun,
  type RunFinish,
  type RunProgress,
  type RunResultRow,
  type RunRow,
  type RunSkillSnapshot,
  type SnapshotAgent,
  type SnapshotSkill,
} from './helpers.js';

/**
 * Eval cases data-access. Every case write goes through `withDataset`: it locks the
 * agent's `eval_datasets` row, so each check and its write share one locked
 * transaction and the dataset version moves with the write.
 */

export type EvalCaseRow = typeof t.evalCases.$inferSelect;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface NewCase {
  workspaceId: string;
  agentId: string;
  sourceFindingId: string;
  name: string;
  kind: 'must_find' | 'must_not_flag';
  inputDiff: string;
  inputMeta: { title: string; body: string | null };
  expectedOutput: ExpectedRange[];
}

export type CaseWriteCode = 'eval_case_exists' | 'eval_case_name_taken' | 'eval_case_limit';
export type CreateResult = { ok: true; row: EvalCaseRow } | { ok: false; code: CaseWriteCode };
export type UpdateResult =
  | { ok: true; row: EvalCaseRow }
  | { ok: false; code: 'eval_case_name_taken' | 'not_found' };

export interface LastResultRow {
  caseId: string;
  runId: string;
  ranAt: Date;
  status: 'pending' | 'pass' | 'fail' | 'error';
  expectedCount: number;
  gotCount: number;
  durationMs: number | null;
  costUsd: number | null;
  error: string | null;
}

/** JSON text with object keys sorted, so jsonb key reordering does not read as a change. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

export type CreateRunResult =
  | { ok: true; run: RunRow }
  | { ok: false; code: 'eval_no_cases' | 'eval_run_in_progress' };

export interface DashboardRows {
  agents: Array<{
    id: string;
    name: string;
    provider: RunRow['provider'];
    model: string;
    casesTotal: number;
    latest: RunRow | null;
    active: RunRow | null;
    recallSeries: number[];
  }>;
  recent: RunRow[];
}

export class EvalRepository {
  constructor(private readonly db: Db) {}

  /** Insert the dataset row if missing, lock it, then run `fn` with the current version. */
  async withDataset<T>(agentId: string, fn: (tx: Tx, version: number) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.insert(t.evalDatasets).values({ agentId }).onConflictDoNothing();
      const [row] = await tx
        .select({ version: t.evalDatasets.version })
        .from(t.evalDatasets)
        .where(eq(t.evalDatasets.agentId, agentId))
        .for('update');
      return fn(tx, row?.version ?? 0);
    });
  }

  private async bump(tx: Tx, agentId: string): Promise<void> {
    await tx
      .update(t.evalDatasets)
      .set({ version: sql`${t.evalDatasets.version} + 1` })
      .where(eq(t.evalDatasets.agentId, agentId));
  }

  async createCase(input: NewCase): Promise<CreateResult> {
    return this.withDataset(input.agentId, async (tx) => {
      const owned = and(eq(t.evalCases.ownerKind, 'agent'), eq(t.evalCases.ownerId, input.agentId));
      const [exists] = await tx
        .select({ id: t.evalCases.id })
        .from(t.evalCases)
        .where(and(owned, eq(t.evalCases.sourceFindingId, input.sourceFindingId)));
      if (exists) return { ok: false, code: 'eval_case_exists' } as const;
      const [taken] = await tx
        .select({ id: t.evalCases.id })
        .from(t.evalCases)
        .where(and(owned, eq(t.evalCases.name, input.name)));
      if (taken) return { ok: false, code: 'eval_case_name_taken' } as const;
      const [count] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(t.evalCases)
        .where(owned);
      if ((count?.n ?? 0) >= MAX_CASES_PER_AGENT) return { ok: false, code: 'eval_case_limit' } as const;
      const [row] = await tx
        .insert(t.evalCases)
        .values({
          workspaceId: input.workspaceId,
          ownerKind: 'agent',
          ownerId: input.agentId,
          name: input.name,
          kind: input.kind,
          sourceFindingId: input.sourceFindingId,
          inputDiff: input.inputDiff,
          inputMeta: input.inputMeta,
          expectedOutput: input.expectedOutput,
        })
        .returning();
      if (!row) throw new Error('eval case insert returned no row');
      await this.bump(tx, input.agentId);
      return { ok: true, row } as const;
    });
  }

  async updateCase(
    workspaceId: string,
    caseId: string,
    patch: { name?: string; expectedOutput?: ExpectedRange[] },
  ): Promise<UpdateResult> {
    const current = await this.getCase(workspaceId, caseId);
    if (!current) return { ok: false, code: 'not_found' };
    return this.withDataset(current.ownerId, async (tx) => {
      const [row] = await tx
        .select()
        .from(t.evalCases)
        .where(and(eq(t.evalCases.id, caseId), eq(t.evalCases.workspaceId, workspaceId)));
      if (!row) return { ok: false, code: 'not_found' } as const;
      if (patch.name !== undefined) {
        const [taken] = await tx
          .select({ id: t.evalCases.id })
          .from(t.evalCases)
          .where(
            and(
              eq(t.evalCases.ownerKind, 'agent'),
              eq(t.evalCases.ownerId, row.ownerId),
              eq(t.evalCases.name, patch.name),
              ne(t.evalCases.id, caseId),
            ),
          );
        if (taken) return { ok: false, code: 'eval_case_name_taken' } as const;
      }
      const set: Partial<typeof t.evalCases.$inferInsert> = {};
      if (patch.name !== undefined && patch.name !== row.name) set.name = patch.name;
      if (
        patch.expectedOutput !== undefined &&
        canonicalJson(patch.expectedOutput) !== canonicalJson(row.expectedOutput)
      ) {
        set.expectedOutput = patch.expectedOutput;
      }
      if (Object.keys(set).length === 0) return { ok: true, row } as const;
      const [updated] = await tx
        .update(t.evalCases)
        .set({ ...set, updatedAt: new Date() })
        .where(eq(t.evalCases.id, caseId))
        .returning();
      if (!updated) return { ok: false, code: 'not_found' } as const;
      await this.bump(tx, row.ownerId);
      return { ok: true, row: updated } as const;
    });
  }

  /** True when a case was deleted. */
  async deleteCase(workspaceId: string, caseId: string): Promise<boolean> {
    const current = await this.getCase(workspaceId, caseId);
    if (!current) return false;
    return this.withDataset(current.ownerId, async (tx) => {
      const deleted = await tx
        .delete(t.evalCases)
        .where(and(eq(t.evalCases.id, caseId), eq(t.evalCases.workspaceId, workspaceId)))
        .returning({ id: t.evalCases.id });
      if (deleted.length === 0) return false;
      await this.bump(tx, current.ownerId);
      return true;
    });
  }

  async listCases(workspaceId: string, agentId: string): Promise<EvalCaseRow[]> {
    return this.db
      .select()
      .from(t.evalCases)
      .where(
        and(
          eq(t.evalCases.workspaceId, workspaceId),
          eq(t.evalCases.ownerKind, 'agent'),
          eq(t.evalCases.ownerId, agentId),
        ),
      )
      .orderBy(asc(t.evalCases.createdAt), asc(t.evalCases.id));
  }

  /** 0 when the agent has no dataset row yet. */
  async datasetVersion(agentId: string): Promise<number> {
    const [row] = await this.db
      .select({ version: t.evalDatasets.version })
      .from(t.evalDatasets)
      .where(eq(t.evalDatasets.agentId, agentId));
    return row?.version ?? 0;
  }

  async getCase(workspaceId: string, caseId: string): Promise<EvalCaseRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalCases)
      .where(and(eq(t.evalCases.id, caseId), eq(t.evalCases.workspaceId, workspaceId)));
    return row;
  }

  /** Cases made from a finding, any agent. */
  async casesFromFinding(
    workspaceId: string,
    findingId: string,
  ): Promise<Array<{ id: string; name: string; ownerId: string }>> {
    return this.db
      .select({ id: t.evalCases.id, name: t.evalCases.name, ownerId: t.evalCases.ownerId })
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.sourceFindingId, findingId)))
      .orderBy(asc(t.evalCases.createdAt), asc(t.evalCases.id));
  }

  /** Names of the agent's cases. */
  async caseNames(agentId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ name: t.evalCases.name })
      .from(t.evalCases)
      .where(and(eq(t.evalCases.ownerKind, 'agent'), eq(t.evalCases.ownerId, agentId)));
    return new Set(rows.map((r) => r.name));
  }

  /** Per case: the newest non-pending result of a done, partial or failed run. */
  async lastResults(caseIds: string[]): Promise<Map<string, LastResultRow>> {
    const out = new Map<string, LastResultRow>();
    if (caseIds.length === 0) return out;
    const rows = await this.db
      .selectDistinctOn([t.evalRunResults.caseId], {
        caseId: t.evalRunResults.caseId,
        runId: t.evalRuns.id,
        ranAt: t.evalRuns.ranAt,
        status: t.evalRunResults.status,
        expectedCount: t.evalRunResults.expectedCount,
        gotCount: t.evalRunResults.gotCount,
        durationMs: t.evalRunResults.durationMs,
        costUsd: t.evalRunResults.costUsd,
        error: t.evalRunResults.error,
      })
      .from(t.evalRunResults)
      .innerJoin(t.evalRuns, eq(t.evalRuns.id, t.evalRunResults.runId))
      .where(
        and(
          inArray(t.evalRunResults.caseId, caseIds),
          ne(t.evalRunResults.status, 'pending'),
          inArray(t.evalRuns.status, ['done', 'partial', 'failed']),
        ),
      )
      .orderBy(t.evalRunResults.caseId, desc(t.evalRuns.ranAt), desc(t.evalRuns.id));
    for (const r of rows) out.set(r.caseId, r);
    return out;
  }

  // ============================================================ Runs (plan 015)

  /**
   * AC-29, AC-30, AC-40, AC-41: the case read, the checks, the snapshot and the inserts share
   * one transaction that holds the agent's dataset lock, so a case write or a second POST
   * waits and sees the result.
   */
  async createRun(input: {
    workspaceId: string;
    agentId: string;
    agent: SnapshotAgent;
    skills: readonly SnapshotSkill[];
  }): Promise<CreateRunResult> {
    return this.withDataset(input.agentId, async (tx, version) => {
      const cases = await tx
        .select()
        .from(t.evalCases)
        .where(
          and(
            eq(t.evalCases.workspaceId, input.workspaceId),
            eq(t.evalCases.ownerKind, 'agent'),
            eq(t.evalCases.ownerId, input.agentId),
          ),
        )
        .orderBy(asc(t.evalCases.createdAt), asc(t.evalCases.id));
      if (cases.length === 0) return { ok: false, code: 'eval_no_cases' } as const;
      const [active] = await tx
        .select({ id: t.evalRuns.id })
        .from(t.evalRuns)
        .where(and(eq(t.evalRuns.agentId, input.agentId), inArray(t.evalRuns.status, ['queued', 'running'])))
        .limit(1);
      if (active) return { ok: false, code: 'eval_run_in_progress' } as const;

      const snap = snapshotRun(input.agent, input.skills, cases, version);
      const [run] = await tx
        .insert(t.evalRuns)
        .values({
          workspaceId: input.workspaceId,
          agentId: input.agentId,
          status: 'queued',
          agentName: snap.agentName,
          agentVersion: snap.agentVersion,
          provider: snap.provider,
          model: snap.model,
          systemPrompt: snap.systemPrompt,
          strategy: snap.strategy,
          // The column type lists name and version; the snapshot also holds the prompt blocks.
          skills: snap.skills as unknown as Array<{ name: string; version: number }>,
          datasetVersion: snap.datasetVersion,
          casesTotal: snap.casesTotal,
        })
        .returning();
      if (!run) throw new Error('eval run insert returned no row');
      await tx.insert(t.evalRunResults).values(
        snap.cases.map((c, position) => ({
          runId: run.id,
          position,
          caseId: c.caseId,
          caseName: c.caseName,
          kind: c.kind,
          inputDiff: c.inputDiff,
          inputMeta: c.inputMeta,
          expectedOutput: c.expectedOutput,
          expectedCount: expectedCount(c),
        })),
      );
      return { ok: true, run } as const;
    });
  }

  /** AC-36: the run and its results by position. It never reads `eval_cases` (AC-25). */
  async getRun(
    workspaceId: string,
    runId: string,
  ): Promise<{ run: RunRow; results: RunResultRow[] } | undefined> {
    const [run] = await this.db
      .select()
      .from(t.evalRuns)
      .where(and(eq(t.evalRuns.id, runId), eq(t.evalRuns.workspaceId, workspaceId)));
    if (!run) return undefined;
    const results = await this.db
      .select()
      .from(t.evalRunResults)
      .where(eq(t.evalRunResults.runId, runId))
      .orderBy(asc(t.evalRunResults.position));
    return { run, results };
  }

  /** AC-37 */
  async listRuns(agentId: string): Promise<RunRow[]> {
    return this.db
      .select()
      .from(t.evalRuns)
      .where(eq(t.evalRuns.agentId, agentId))
      .orderBy(desc(t.evalRuns.ranAt), desc(t.evalRuns.id))
      .limit(MAX_RUN_LIST);
  }

  /** AC-48 */
  async dashboard(workspaceId: string): Promise<DashboardRows> {
    const agents = await this.db
      .select({
        id: t.agents.id,
        name: t.agents.name,
        provider: t.agents.provider,
        model: t.agents.model,
      })
      .from(t.agents)
      .where(eq(t.agents.workspaceId, workspaceId))
      .orderBy(asc(t.agents.name), asc(t.agents.id));

    const counts = await this.db
      .select({ agentId: t.evalCases.ownerId, n: sql<number>`count(*)::int` })
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.ownerKind, 'agent')))
      .groupBy(t.evalCases.ownerId);

    const newest = [desc(t.evalRuns.ranAt), desc(t.evalRuns.id)] as const;
    const latest = await this.db
      .selectDistinctOn([t.evalRuns.agentId])
      .from(t.evalRuns)
      .where(and(eq(t.evalRuns.workspaceId, workspaceId), inArray(t.evalRuns.status, ['done', 'partial'])))
      .orderBy(t.evalRuns.agentId, ...newest);
    const active = await this.db
      .selectDistinctOn([t.evalRuns.agentId])
      .from(t.evalRuns)
      .where(and(eq(t.evalRuns.workspaceId, workspaceId), inArray(t.evalRuns.status, ['queued', 'running'])))
      .orderBy(t.evalRuns.agentId, ...newest);

    // The 10 newest done/partial runs of each agent; null recalls are left out after that.
    const ranked = this.db
      .select({
        agentId: t.evalRuns.agentId,
        recall: t.evalRuns.recall,
        ranAt: t.evalRuns.ranAt,
        id: t.evalRuns.id,
        rn: sql<number>`row_number() over (partition by ${t.evalRuns.agentId} order by ${t.evalRuns.ranAt} desc, ${t.evalRuns.id} desc)`.as(
          'rn',
        ),
      })
      .from(t.evalRuns)
      .where(and(eq(t.evalRuns.workspaceId, workspaceId), inArray(t.evalRuns.status, ['done', 'partial'])))
      .as('ranked');
    const points = await this.db
      .select({ agentId: ranked.agentId, recall: ranked.recall })
      .from(ranked)
      .where(lte(ranked.rn, RECALL_SERIES_POINTS))
      .orderBy(ranked.agentId, asc(ranked.ranAt), asc(ranked.id));

    const recent = await this.db
      .select()
      .from(t.evalRuns)
      .where(eq(t.evalRuns.workspaceId, workspaceId))
      .orderBy(...newest)
      .limit(DASHBOARD_RECENT_RUNS);

    const series = new Map<string, number[]>();
    for (const p of points) {
      if (p.recall === null) continue;
      const list = series.get(p.agentId) ?? [];
      list.push(p.recall);
      series.set(p.agentId, list);
    }
    const caseCount = new Map(counts.map((c) => [c.agentId, c.n]));
    const latestBy = new Map(latest.map((r) => [r.agentId, r]));
    const activeBy = new Map(active.map((r) => [r.agentId, r]));
    return {
      agents: agents.map((a) => ({
        ...a,
        casesTotal: caseCount.get(a.id) ?? 0,
        latest: latestBy.get(a.id) ?? null,
        active: activeBy.get(a.id) ?? null,
        recallSeries: series.get(a.id) ?? [],
      })),
      recent,
    };
  }

  // ---- Runner store (`EvalRunStore`) ----

  /** The recorded snapshot, results by position. Read once at the start of a run. */
  async load(runId: string): Promise<LoadedRun | undefined> {
    const [run] = await this.db.select().from(t.evalRuns).where(eq(t.evalRuns.id, runId));
    if (!run) return undefined;
    const results = await this.db
      .select()
      .from(t.evalRunResults)
      .where(eq(t.evalRunResults.runId, runId))
      .orderBy(asc(t.evalRunResults.position));
    return {
      id: run.id,
      provider: run.provider,
      model: run.model,
      systemPrompt: run.systemPrompt,
      strategy: run.strategy,
      skills: run.skills as unknown as RunSkillSnapshot[],
      results: results.map((r) => ({
        position: r.position,
        status: r.status,
        caseId: r.caseId,
        caseName: r.caseName,
        kind: r.kind,
        inputDiff: r.inputDiff,
        inputMeta: r.inputMeta as LoadedRun['results'][number]['inputMeta'],
        expectedOutput: r.expectedOutput as ExpectedRange[],
      })),
    };
  }

  async markRunning(runId: string): Promise<void> {
    await this.db
      .update(t.evalRuns)
      .set({ status: 'running' })
      .where(and(eq(t.evalRuns.id, runId), eq(t.evalRuns.status, 'queued')));
  }

  /** One transaction: the case result and the run counters move together (AC-34). */
  async saveCaseResult(
    runId: string,
    position: number,
    result: CaseResultWrite,
    progress: RunProgress,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(t.evalRunResults)
        .set({
          status: result.status,
          expectedCount: result.expectedCount,
          gotCount: result.gotCount,
          findings: result.findings,
          candidateFindings: result.candidateFindings,
          invalidCitations: result.invalidCitations,
          tokensIn: result.tokensIn,
          tokensOut: result.tokensOut,
          costUsd: result.costUsd,
          durationMs: result.durationMs,
          error: result.error,
        })
        .where(and(eq(t.evalRunResults.runId, runId), eq(t.evalRunResults.position, position)));
      await tx
        .update(t.evalRuns)
        .set({
          casesDone: progress.casesDone,
          casesPassed: progress.casesPassed,
          casesFailed: progress.casesFailed,
          casesErrored: progress.casesErrored,
          tokensIn: progress.tokensIn,
          tokensOut: progress.tokensOut,
          costUsd: progress.costUsd,
        })
        .where(eq(t.evalRuns.id, runId));
    });
  }

  /** AC-34, AC-35: the final status, the metrics (null for `failed`), `finished_at`, `duration_ms`. */
  async finishRun(runId: string, fin: RunFinish): Promise<void> {
    const m = fin.metrics;
    await this.db
      .update(t.evalRuns)
      .set({
        status: fin.status,
        finishedAt: fin.finishedAt,
        durationMs: fin.durationMs,
        recall: m?.recall ?? null,
        precision: m?.precision ?? null,
        groundingPassRate: m?.grounding_pass_rate ?? null,
        mustFindTotal: m?.must_find_total ?? 0,
        mustFindMatched: m?.must_find_matched ?? 0,
        truePositives: m?.true_positives ?? 0,
        falsePositives: m?.false_positives ?? 0,
        candidateFindings: m?.candidate_findings ?? 0,
        invalidCitations: m?.invalid_citations ?? 0,
      })
      .where(eq(t.evalRuns.id, runId));
  }

  /**
   * AC-45: at start-up every queued or running run becomes `failed`, its pending results
   * become `error`, and the run counters are recomputed. One transaction. Returns the run count.
   */
  async reapInterrupted(): Promise<number> {
    return this.db.transaction(async (tx) => {
      const reaped = await tx
        .update(t.evalRuns)
        .set({ status: 'failed', error: INTERRUPTED_MESSAGE, finishedAt: new Date() })
        .where(inArray(t.evalRuns.status, ['queued', 'running']))
        .returning({ id: t.evalRuns.id });
      if (reaped.length === 0) return 0;
      const ids = reaped.map((r) => r.id);
      await this.closeResults(tx, ids, INTERRUPTED_MESSAGE);
      return ids.length;
    });
  }

  /** The runner hit a store error: same as the reaper, for one queued or running run. */
  async failRun(runId: string, message: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const failed = await tx
        .update(t.evalRuns)
        .set({ status: 'failed', error: message, finishedAt: new Date() })
        .where(and(eq(t.evalRuns.id, runId), inArray(t.evalRuns.status, ['queued', 'running'])))
        .returning({ id: t.evalRuns.id });
      if (failed.length === 0) return;
      await this.closeResults(tx, [runId], message);
    });
  }

  /** Pending results of `ids` become `error`, then the run counters are recomputed from the results. */
  private async closeResults(tx: Tx, ids: string[], message: string): Promise<void> {
    await tx
      .update(t.evalRunResults)
      .set({ status: 'error', error: message })
      .where(and(inArray(t.evalRunResults.runId, ids), eq(t.evalRunResults.status, 'pending')));
    const count = (cond: ReturnType<typeof sql>) =>
      sql`(select count(*)::int from ${t.evalRunResults} r where r.run_id = ${t.evalRuns.id} and ${cond})`;
    await tx
      .update(t.evalRuns)
      .set({
        casesDone: count(sql`r.status <> 'pending'`),
        casesPassed: count(sql`r.status = 'pass'`),
        casesFailed: count(sql`r.status = 'fail'`),
        casesErrored: count(sql`r.status = 'error'`),
      })
      .where(inArray(t.evalRuns.id, ids));
  }
}
