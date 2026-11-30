import type { SmartDiff, SmartDiffFile, SmartDiffRole } from '@devdigest/shared';
import { classifyFile } from './classify.js';
import { DISPLAY_ORDER } from './constants.js';

export interface PrFileSlice {
  path: string;
  additions: number;
  deletions: number;
}

export interface CountableReview {
  review: { agentId: string | null; kind: string };
  findings: { file: string; startLine: number }[];
}

/**
 * Counted reviews (plan 003 §6.1): the newest `kind='review'` per agent_id
 * (null agent = its own key). Rows arrive newest first, so the first one seen
 * per key wins (also on a tie). Dismissed findings still count.
 */
export function countedReviews<T extends CountableReview>(rows: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    if (row.review.kind !== 'review') continue;
    const key = row.review.agentId ?? '\0none';
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

export function buildSmartDiff(files: PrFileSlice[], rows: CountableReview[]): SmartDiff {
  const linesByPath = new Map<string, Set<number>>();
  for (const { findings } of countedReviews(rows)) {
    for (const f of findings) {
      let set = linesByPath.get(f.file);
      if (!set) linesByPath.set(f.file, (set = new Set()));
      set.add(f.startLine);
    }
  }

  const byRole = new Map<SmartDiffRole, SmartDiffFile[]>(DISPLAY_ORDER.map((r) => [r, []]));
  let total = 0;
  for (const f of files) {
    total += f.additions + f.deletions;
    byRole.get(classifyFile(f.path))?.push({
      path: f.path,
      pseudocode_summary: null,
      additions: f.additions,
      deletions: f.deletions,
      finding_lines: [...(linesByPath.get(f.path) ?? [])].sort((a, b) => a - b),
    });
  }

  return {
    groups: DISPLAY_ORDER.map((role) => ({
      role,
      files: (byRole.get(role) ?? []).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    })),
    split_suggestion: { too_big: false, total_lines: total, proposed_splits: [] },
  };
}
