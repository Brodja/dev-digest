/* AgentEvalView/helpers.ts — pure: id check, metric series, deltas, regression dips. */
import type { EvalRunRecord } from "@devdigest/shared";
import { isFinishedRun, pctDelta } from "@/lib/eval-format";

export type MetricField = "recall" | "precision" | "grounding_pass_rate";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(id: string): boolean {
  return UUID.test(id);
}

/** Values of the 10 newest done/partial runs of a newest-first list, oldest first, nulls dropped. */
export function metricSeries(runs: readonly EvalRunRecord[], field: MetricField): number[] {
  const out: number[] = [];
  for (const r of runs.filter((x) => isFinishedRun(x.status)).slice(0, 10).reverse()) {
    const v = r[field];
    if (v !== null) out.push(v);
  }
  return out;
}

/** |next - prev| at 2 decimals; null when a value is null or the text is "0.00". */
export function absDelta(next: number | null, prev: number | null): { dir: "up" | "down"; text: string } | null {
  if (next === null || prev === null) return null;
  const text = Math.abs(next - prev).toFixed(2);
  if (text === "0.00") return null;
  return { dir: next > prev ? "up" : "down", text };
}

export type Dip = { metric: "recall" | "precision" | "grounding"; n: number };

const DIP_METRICS = [
  { metric: "recall", field: "recall" },
  { metric: "precision", field: "precision" },
  { metric: "grounding", field: "grounding_pass_rate" },
] as const;

/** [] unless both runs exist on the same dataset version; else each metric that fell by 1+ whole points. */
export function regressionDips(latest: EvalRunRecord | null, previous: EvalRunRecord | null): Dip[] {
  if (!latest || !previous || latest.dataset_version !== previous.dataset_version) return [];
  const dips: Dip[] = [];
  for (const m of DIP_METRICS) {
    const d = pctDelta(latest[m.field], previous[m.field]);
    if (d && d.dir === "down") dips.push({ metric: m.metric, n: d.n });
  }
  return dips;
}
