/* Counted-finding support for the DiffViewer (Smart Diff, plan 003).
   The viewer never imports a route's FindingCard: the card arrives through the
   `Card` slot. Without a `findings` api the viewer behaves exactly as before. */
import type { ComponentType } from "react";
import type { FindingActionKind, FindingRecord } from "@devdigest/shared";
import type { FindingsIndex } from "@/lib/counted-findings";
import { lineKey } from "./comments";

export interface DiffFindingsApi {
  /** Counted findings by file path. */
  byPath: FindingsIndex;
  /** Whether cards, stripes and labels render (dots and counters always do). */
  show: boolean;
  pendingId: string | null;
  Card: ComponentType<{
    finding: FindingRecord;
    onAction(a: FindingActionKind): void;
    pending: boolean;
  }>;
  onAction(f: FindingRecord, a: FindingActionKind): void;
}

/** Split a file's findings into ones whose RIGHT line is rendered and the rest. */
export function partitionFindings(
  findings: readonly FindingRecord[],
  renderedKeys: ReadonlySet<string>,
): { matched: Map<string, FindingRecord[]>; outOfPatch: FindingRecord[] } {
  const matched = new Map<string, FindingRecord[]>();
  const outOfPatch: FindingRecord[] = [];
  for (const f of findings) {
    const key = lineKey("RIGHT", f.start_line);
    if (key && renderedKeys.has(key)) {
      const list = matched.get(key) ?? [];
      list.push(f);
      matched.set(key, list);
    } else {
      outOfPatch.push(f);
    }
  }
  return { matched, outOfPatch };
}
