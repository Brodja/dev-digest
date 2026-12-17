import type { Db } from '../../../db/client.js';
import * as t from '../../../db/schema.js';

/**
 * One finished agent run of a CI workflow run (AC-19): source `ci`, no PR, no
 * review, no finding, no multi-agent run, no trace. Returns its id.
 */
export async function insertCiRun(
  db: Db,
  values: {
    workspaceId: string;
    agentId: string;
    model: string | null;
    status: 'done' | 'failed';
    durationMs: number | null;
    costUsd: number | null;
    findingsCount: number | null;
    /** Start of the workflow run. */
    ranAt: Date;
  },
): Promise<string> {
  const [row] = await db
    .insert(t.agentRuns)
    .values({
      workspaceId: values.workspaceId,
      agentId: values.agentId,
      provider: 'openrouter',
      model: values.model,
      status: values.status,
      source: 'ci',
      durationMs: values.durationMs,
      costUsd: values.costUsd,
      findingsCount: values.findingsCount,
      ranAt: values.ranAt,
    })
    .returning({ id: t.agentRuns.id });
  return row!.id;
}
