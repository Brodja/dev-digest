import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import * as t from '../../../db/schema.js';
import type { AgentRunRow, FindingRow } from '../../../db/rows.js';
import type { ReviewRow } from './review.repo.js';

// ---- multi-agent runs ------------------------------------------------------

/** One parent row and one `running` agent run per agent, in `agents` order. */
export async function createMultiAgentRun(
  db: Db,
  values: {
    workspaceId: string;
    prId: string;
    agents: { agentId: string; provider: string | null; model: string | null }[];
  },
): Promise<{ id: string; runIds: string[] }> {
  return db.transaction(async (tx) => {
    const [parent] = await tx
      .insert(t.multiAgentRuns)
      .values({ workspaceId: values.workspaceId, prId: values.prId })
      .returning({ id: t.multiAgentRuns.id });
    const rows = await tx
      .insert(t.agentRuns)
      .values(
        values.agents.map((a, position) => ({
          workspaceId: values.workspaceId,
          agentId: a.agentId,
          prId: values.prId,
          provider: a.provider,
          model: a.model,
          status: 'running',
          source: 'local' as const,
          multiAgentRunId: parent!.id,
          multiAgentPosition: position,
        })),
      )
      .returning({ id: t.agentRuns.id, position: t.agentRuns.multiAgentPosition });
    rows.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    return { id: parent!.id, runIds: rows.map((r) => r.id) };
  });
}

export interface MultiAgentColumnRows {
  run: AgentRunRow;
  agentName: string | null;
  review: ReviewRow | null;
  findings: FindingRow[];
}

/**
 * A workspace's multi-agent run: its agent runs by position, each with agent name,
 * review and findings. Statuses are read first, so a `done` column always has its
 * review. Undefined when the run is unknown or no agent run is left.
 */
export async function getMultiAgentRun(
  db: Db,
  workspaceId: string,
  id: string,
): Promise<
  | {
      run: { id: string; prId: string; prNumber: number; prTitle: string; ranAt: Date };
      columns: MultiAgentColumnRows[];
    }
  | undefined
> {
  const [parent] = await db
    .select({
      id: t.multiAgentRuns.id,
      prId: t.multiAgentRuns.prId,
      ranAt: t.multiAgentRuns.ranAt,
      prNumber: t.pullRequests.number,
      prTitle: t.pullRequests.title,
    })
    .from(t.multiAgentRuns)
    .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.multiAgentRuns.prId))
    .where(and(eq(t.multiAgentRuns.workspaceId, workspaceId), eq(t.multiAgentRuns.id, id)));
  if (!parent) return undefined;

  const runs = await db
    .select({ run: t.agentRuns, agentName: t.agents.name })
    .from(t.agentRuns)
    .leftJoin(t.agents, eq(t.agents.id, t.agentRuns.agentId))
    .where(and(eq(t.agentRuns.workspaceId, workspaceId), eq(t.agentRuns.multiAgentRunId, id)))
    .orderBy(asc(t.agentRuns.multiAgentPosition));
  if (runs.length === 0) return undefined;

  const doneIds = runs.filter((r) => r.run.status === 'done').map((r) => r.run.id);
  const reviews = doneIds.length
    ? await db.select().from(t.reviews).where(inArray(t.reviews.runId, doneIds))
    : [];
  const findings = reviews.length
    ? await db
        .select()
        .from(t.findings)
        .where(
          inArray(
            t.findings.reviewId,
            reviews.map((r) => r.id),
          ),
        )
    : [];

  return {
    run: {
      id: parent.id,
      prId: parent.prId,
      prNumber: parent.prNumber,
      prTitle: parent.prTitle,
      ranAt: parent.ranAt,
    },
    columns: runs.map(({ run, agentName }) => {
      const review = reviews.find((r) => r.runId === run.id) ?? null;
      return {
        run,
        agentName: agentName ?? null,
        review,
        findings: review ? findings.filter((f) => f.reviewId === review.id) : [],
      };
    }),
  };
}

/** The repository's multi-agent runs, newest first; runs with no agent run left are skipped. */
export async function listMultiAgentRuns(
  db: Db,
  workspaceId: string,
  repoId: string,
  limit: number,
): Promise<
  { id: string; prId: string; prNumber: number; prTitle: string; ranAt: Date; agentCount: number }[]
> {
  return db
    .select({
      id: t.multiAgentRuns.id,
      prId: t.multiAgentRuns.prId,
      prNumber: t.pullRequests.number,
      prTitle: t.pullRequests.title,
      ranAt: t.multiAgentRuns.ranAt,
      agentCount: sql<number>`count(${t.agentRuns.id})::int`,
    })
    .from(t.multiAgentRuns)
    .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.multiAgentRuns.prId))
    .innerJoin(t.agentRuns, eq(t.agentRuns.multiAgentRunId, t.multiAgentRuns.id))
    .where(and(eq(t.multiAgentRuns.workspaceId, workspaceId), eq(t.pullRequests.repoId, repoId)))
    .groupBy(t.multiAgentRuns.id, t.pullRequests.number, t.pullRequests.title)
    .orderBy(desc(t.multiAgentRuns.ranAt))
    .limit(limit);
}

/** Per agent of the workspace: `done` runs, mean duration and mean cost (NULLs are skipped). */
export async function agentRunAverages(
  db: Db,
  workspaceId: string,
): Promise<
  { agentId: string; runs: number; avgDurationMs: number | null; avgCostUsd: number | null }[]
> {
  const rows = await db
    .select({
      agentId: t.agents.id,
      runs: sql<number>`count(${t.agentRuns.id})::int`,
      avgDurationMs: sql<number | null>`round(avg(${t.agentRuns.durationMs}))::int`,
      avgCostUsd: sql<number | null>`avg(${t.agentRuns.costUsd})`,
    })
    .from(t.agents)
    .leftJoin(
      t.agentRuns,
      and(eq(t.agentRuns.agentId, t.agents.id), eq(t.agentRuns.status, 'done')),
    )
    .where(eq(t.agents.workspaceId, workspaceId))
    .groupBy(t.agents.id, t.agents.name)
    .orderBy(asc(t.agents.name));
  return rows.map((r) => ({
    agentId: r.agentId,
    runs: r.runs,
    avgDurationMs: r.avgDurationMs === null ? null : Number(r.avgDurationMs),
    avgCostUsd: r.avgCostUsd === null ? null : Number(r.avgCostUsd),
  }));
}
