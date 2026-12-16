import type { PrMeta } from "@devdigest/shared";
import type { PickerRow } from "@/lib/hooks/multi-agent";

/** The pull requests by number, newest first. */
export function sortPulls(pulls: PrMeta[]): PrMeta[] {
  return [...pulls].sort((a, b) => b.number - a.number);
}

/**
 * The estimate of the ticked agents: the largest mean duration (they run in parallel)
 * and the sum of the mean costs. A total is null when a ticked agent has no mean for
 * it, or nothing is ticked.
 */
export function estimateTotals(ticked: PickerRow[]): { durationMs: number | null; costUsd: number | null } {
  if (ticked.length === 0) return { durationMs: null, costUsd: null };
  const durations = ticked.map((r) => r.avgDurationMs);
  const costs = ticked.map((r) => r.avgCostUsd);
  return {
    durationMs: durations.some((d) => d === null) ? null : Math.max(...(durations as number[])),
    costUsd: costs.some((c) => c === null) ? null : (costs as number[]).reduce((a, b) => a + b, 0),
  };
}
