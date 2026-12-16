import type { AgentColumn } from "@devdigest/shared";

/** Score colour: the limits of CircularScore (75 and 50). */
export function scoreColor(score: number | null): string {
  if (score === null) return "var(--text-muted)";
  return score >= 75 ? "var(--ok)" : score >= 50 ? "var(--warn)" : "var(--crit)";
}

/** The column whose run id is named by a query value, or null. */
export function findColumn(columns: AgentColumn[], runId: string | null): AgentColumn | null {
  return runId ? (columns.find((c) => c.run_id === runId) ?? null) : null;
}
