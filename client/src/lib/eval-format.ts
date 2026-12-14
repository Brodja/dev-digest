/* eval-format.ts — pure number and run helpers of the eval UI. No React, no
   strings other than digits: components wrap the results in t(). */
import type { EvalRunRecord } from "@devdigest/shared";

type RunStatus = EvalRunRecord["status"];

/** A ratio 0..1 as a whole percentage; null stays null. */
export function pct(v: number | null): number | null {
  return v === null ? null : Math.round(v * 100);
}

/** Whole-point change of two ratios; null when a value is null or the change rounds to 0. */
export function pctDelta(
  next: number | null,
  prev: number | null,
): { dir: "up" | "down"; n: number } | null {
  if (next === null || prev === null) return null;
  const n = Math.round(Math.abs(next - prev) * 100);
  if (n === 0) return null;
  return { dir: next > prev ? "up" : "down", n };
}

/** Dollars without the "$": 2 decimals, 4 below one cent. */
export function costText(v: number | null): string | null {
  if (v === null) return null;
  return v < 0.01 ? v.toFixed(4) : v.toFixed(2);
}

/** Cost change; null when a value is null or the difference is 0 at 4 decimals. */
export function costDelta(
  next: number | null,
  prev: number | null,
): { dir: "up" | "down"; text: string } | null {
  if (next === null || prev === null) return null;
  const diff = Math.abs(next - prev);
  if (diff.toFixed(4) === (0).toFixed(4)) return null;
  return { dir: next > prev ? "up" : "down", text: costText(diff) as string };
}

const two = (n: number) => String(n).padStart(2, "0");

/** Local time "YYYY-MM-DD HH:mm". */
export function ranAtText(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function isActiveRun(status: RunStatus): boolean {
  return status === "queued" || status === "running";
}

export function isFinishedRun(status: RunStatus): boolean {
  return status === "done" || status === "partial";
}

/** The two newest done/partial runs of a newest-first list: [newest, previous]. */
export function finishedPair(runs: readonly EvalRunRecord[]): [EvalRunRecord | null, EvalRunRecord | null] {
  const finished = runs.filter((r) => isFinishedRun(r.status));
  return [finished[0] ?? null, finished[1] ?? null];
}
