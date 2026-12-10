import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { ExpectedRange } from '@devdigest/shared';
import { MAX_CASES_PER_AGENT } from './constants.js';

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
}
