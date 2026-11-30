/* counted-findings.ts — the one client-side "which findings count" rule (plan 003
   §6.1), mirrored on the server: per agent, only the newest kind='review' counts
   (agent_id null is its own key); dismissed findings still count. Group `● N`,
   file dots and the cards under diff lines all read the index built here. */
import type { FindingRecord, ReviewRecord } from "@devdigest/shared";

/** file path → counted findings of that file, ordered by start_line. */
export type FindingsIndex = Map<string, FindingRecord[]>;

const SEVERITY_RANK: Record<string, number> = { CRITICAL: 3, WARNING: 2, SUGGESTION: 1 };

/** Newest `review` per agent. Ties on created_at keep the first (API order is newest first). */
export function countedReviews(reviews: readonly ReviewRecord[] | undefined): ReviewRecord[] {
  const newest = new Map<string, ReviewRecord>();
  for (const r of reviews ?? []) {
    if (r.kind !== "review") continue;
    const key = r.agent_id ?? "";
    const cur = newest.get(key);
    if (!cur || r.created_at > cur.created_at) newest.set(key, r);
  }
  return [...newest.values()];
}

export function buildFindingsIndex(reviews: readonly ReviewRecord[] | undefined): FindingsIndex {
  const index: FindingsIndex = new Map();
  for (const r of countedReviews(reviews)) {
    for (const f of r.findings) {
      const list = index.get(f.file) ?? [];
      list.push(f);
      index.set(f.file, list);
    }
  }
  for (const list of index.values()) list.sort((a, b) => a.start_line - b.start_line);
  return index;
}

/** Highest severity among findings (CRITICAL > WARNING > SUGGESTION), or null. */
export function highestSeverity(findings: readonly FindingRecord[]): FindingRecord["severity"] | null {
  let best: FindingRecord["severity"] | null = null;
  for (const f of findings) {
    if (best === null || (SEVERITY_RANK[f.severity] ?? 0) > (SEVERITY_RANK[best] ?? 0)) best = f.severity;
  }
  return best;
}
