/* RunsTable/helpers.ts — pure: the two-run selection and the status column. */
import type { EvalRunRecord } from "@devdigest/shared";

/** Untick a ticked id; else add it, dropping the one ticked first when two are ticked. */
export function toggleSelected(sel: readonly string[], id: string): string[] {
  if (sel.includes(id)) return sel.filter((x) => x !== id);
  if (sel.length < 2) return [...sel, id];
  return [sel[1] as string, id];
}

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
