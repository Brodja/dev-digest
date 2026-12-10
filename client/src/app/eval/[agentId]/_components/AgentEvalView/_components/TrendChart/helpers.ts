/* TrendChart/helpers.ts — pure: the chart's points and coordinates (viewBox 0 0 900 200, domain 0-1). */
import type { EvalRunRecord } from "@devdigest/shared";
import { isFinishedRun } from "@/lib/eval-format";

export interface TrendPoint {
  run: EvalRunRecord;
  /** The previous point's dataset version when it differs from this run's; else null. */
  changedFrom: number | null;
}

/** Done/partial runs of a newest-first list, oldest first. */
export function trendPoints(runs: readonly EvalRunRecord[]): TrendPoint[] {
  const finished = runs.filter((r) => isFinishedRun(r.status)).reverse();
  return finished.map((run, i) => {
    const prev = finished[i - 1];
    return { run, changedFrom: prev && prev.dataset_version !== run.dataset_version ? prev.dataset_version : null };
  });
}

export const VIEW_W = 900;
export const VIEW_H = 200;

export function xOf(i: number, n: number): number {
  return 40 + (i * 820) / (n - 1);
}

export function yOf(v: number): number {
  return 10 + (1 - v) * 180;
}
