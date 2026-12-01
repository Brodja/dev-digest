import type { ReviewRecord, RunSummary, Severity } from '@devdigest/shared';
import { log } from '../log.js';
import { MAX_FILE, MAX_RATIONALE, MAX_TITLE, SEVERITIES, truncate } from './constants.js';

export interface Counts {
  critical: number;
  warning: number;
  suggestion: number;
}

export interface FindingView {
  severity: Severity;
  title: string;
  file: string;
  start_line: number;
  end_line: number;
  rationale: string;
}

export interface FindingsView {
  run_id: string;
  agent: string | null;
  ran_at: string | null;
  verdict: ReviewRecord['verdict'];
  score: number | null;
  counts: Counts;
  total: number;
  returned: number;
  findings: FindingView[];
}

const RANK = new Map<string, number>(SEVERITIES.map((s, i) => [s, i]));

function isSeverity(value: string): value is Severity {
  return RANK.has(value);
}

export function countBySeverity(severities: readonly Severity[]): Counts {
  const counts: Counts = { critical: 0, warning: 0, suggestion: 0 };
  for (const s of severities) {
    if (s === 'CRITICAL') counts.critical++;
    else if (s === 'WARNING') counts.warning++;
    else counts.suggestion++;
  }
  return counts;
}

/** Counts of a review's findings; unknown severities are not counted. */
export function countReview(review: ReviewRecord): Counts {
  return countBySeverity(review.findings.map((f) => f.severity).filter(isSeverity));
}

/** The review record of a run (a run can also own non-review records). */
export function reviewForRun(reviews: readonly ReviewRecord[], runId: string): ReviewRecord | undefined {
  return reviews.find((r) => r.run_id === runId && r.kind === 'review');
}

export function formatFindings(
  run: RunSummary,
  review: ReviewRecord | undefined,
  opts: { minSeverity: Severity; limit: number },
): FindingsView {
  const valid: FindingView[] = [];
  for (const f of review?.findings ?? []) {
    // findings.severity is unvalidated text in the DB (server/src/modules/reviews/helpers.ts:37).
    if (!isSeverity(f.severity)) {
      log(`dropping finding ${f.id}: unknown severity "${String(f.severity)}"`);
      continue;
    }
    valid.push({
      severity: f.severity,
      title: truncate(f.title, MAX_TITLE),
      file: truncate(f.file, MAX_FILE),
      start_line: f.start_line,
      end_line: f.end_line,
      rationale: truncate(f.rationale, MAX_RATIONALE),
    });
  }

  const minRank = RANK.get(opts.minSeverity) ?? SEVERITIES.length - 1;
  const kept = valid
    .filter((f) => (RANK.get(f.severity) ?? 99) <= minRank)
    .sort(
      (a, b) =>
        (RANK.get(a.severity) ?? 99) - (RANK.get(b.severity) ?? 99) ||
        a.file.localeCompare(b.file) ||
        a.start_line - b.start_line,
    );
  const page = kept.slice(0, opts.limit);

  return {
    run_id: run.run_id,
    agent: run.agent_name,
    ran_at: run.ran_at,
    verdict: review?.verdict ?? null,
    score: review?.score ?? run.score,
    counts: countBySeverity(valid.map((f) => f.severity)),
    total: kept.length,
    returned: page.length,
    findings: page,
  };
}
