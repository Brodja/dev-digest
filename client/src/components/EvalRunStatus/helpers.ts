/* EvalRunStatus/helpers.ts — pure: what the Status column shows for a run. */
import type { EvalRunRecord } from "@devdigest/shared";

export type StatusLabel =
  | { key: "queued" }
  | { key: "running"; done: number; total: number }
  | { key: "partial"; count: number }
  | { key: "failed" };

/** What the Status column shows; null for a `done` run. */
export function statusLabel(run: EvalRunRecord): StatusLabel | null {
  switch (run.status) {
    case "queued":
      return { key: "queued" };
    case "running":
      return { key: "running", done: run.cases_done, total: run.cases_total };
    case "partial":
      return { key: "partial", count: run.cases_errored };
    case "failed":
      return { key: "failed" };
    default:
      return null;
  }
}
