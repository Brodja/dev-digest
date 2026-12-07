import type { Dropped } from "@devdigest/shared";

/** Token count for the meta line: below 1 000 as is, else one decimal and "K" with ".0" dropped (8200 -> "8.2K"). */
export function formatKTokens(n: number): string {
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
}

/** Items the output check removed (risks + review focus). */
export function droppedTotal(dropped: Dropped): number {
  return dropped.risks + dropped.review_focus;
}
