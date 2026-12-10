/**
 * Pure eval scorer (AC-1...AC-9). No provider, no I/O: every value comes from the
 * stored expectations and the engine's findings.
 */

export type CaseKind = 'must_find' | 'must_not_flag';
export type MatchLabel = CaseKind | 'none';

export interface LineRange {
  file: string;
  start_line: number;
  end_line: number;
}

/** Same file (exact) and the line spans overlap, both ends included. */
export function matches(f: LineRange, r: LineRange): boolean {
  return f.file === r.file && f.start_line <= r.end_line && r.start_line <= f.end_line;
}

export interface CaseScoreInput<F extends LineRange = LineRange> {
  kind: CaseKind;
  ranges: LineRange[];
  /** Grounded findings the gate kept, engine order. */
  kept: F[];
  /** Number of findings the gate dropped. */
  dropped: number;
}

export interface CaseScore {
  /** One label per kept finding, same order. */
  labels: MatchLabel[];
  status: 'pass' | 'fail';
  expected_count: number;
  got_count: number;
  must_find_total: number;
  must_find_matched: number;
  true_positives: number;
  false_positives: number;
  candidate_findings: number;
  invalid_citations: number;
}

export function scoreCase<F extends LineRange>(input: CaseScoreInput<F>): CaseScore {
  const { kind, ranges, kept, dropped } = input;
  const overlapping = kept.map((f) => ranges.some((r) => matches(f, r)));
  const labels: MatchLabel[] = overlapping.map((hit) => (hit ? kind : 'none'));
  const tp = labels.filter((l) => l === 'must_find').length;
  const fp = kept.length - tp;

  if (kind === 'must_find') {
    const matched = ranges.filter((r) => kept.some((f) => matches(f, r))).length;
    return {
      labels,
      status: matched === ranges.length ? 'pass' : 'fail',
      expected_count: ranges.length,
      got_count: matched,
      must_find_total: ranges.length,
      must_find_matched: matched,
      true_positives: tp,
      false_positives: fp,
      candidate_findings: kept.length + dropped,
      invalid_citations: dropped,
    };
  }
  const hits = overlapping.filter(Boolean).length;
  return {
    labels,
    status: hits === 0 ? 'pass' : 'fail',
    expected_count: 0,
    got_count: hits,
    must_find_total: 0,
    must_find_matched: 0,
    true_positives: tp,
    false_positives: fp,
    candidate_findings: kept.length + dropped,
    invalid_citations: dropped,
  };
}

/** A case result as the run sees it: a score, or an error with no score. */
export type CaseOutcome =
  | ({ status: 'pass' | 'fail' } & Omit<CaseScore, 'labels' | 'status'>)
  | { status: 'error' };

export interface RunScore {
  recall: number | null;
  precision: number | null;
  grounding_pass_rate: number | null;
  must_find_total: number;
  must_find_matched: number;
  true_positives: number;
  false_positives: number;
  candidate_findings: number;
  invalid_citations: number;
  cases_passed: number;
  cases_failed: number;
  cases_errored: number;
}

function ratio(n: number, d: number): number | null {
  return d === 0 ? null : n / d;
}

/** Metrics and pass/fail counts come from pass/fail cases only (AC-9). */
export function scoreRun(results: CaseOutcome[]): RunScore {
  const s: RunScore = {
    recall: null,
    precision: null,
    grounding_pass_rate: null,
    must_find_total: 0,
    must_find_matched: 0,
    true_positives: 0,
    false_positives: 0,
    candidate_findings: 0,
    invalid_citations: 0,
    cases_passed: 0,
    cases_failed: 0,
    cases_errored: 0,
  };
  for (const r of results) {
    if (r.status === 'error') {
      s.cases_errored += 1;
      continue;
    }
    if (r.status === 'pass') s.cases_passed += 1;
    else s.cases_failed += 1;
    s.must_find_total += r.must_find_total;
    s.must_find_matched += r.must_find_matched;
    s.true_positives += r.true_positives;
    s.false_positives += r.false_positives;
    s.candidate_findings += r.candidate_findings;
    s.invalid_citations += r.invalid_citations;
  }
  s.recall = ratio(s.must_find_matched, s.must_find_total);
  s.precision = ratio(s.true_positives, s.true_positives + s.false_positives);
  s.grounding_pass_rate = ratio(s.candidate_findings - s.invalid_citations, s.candidate_findings);
  return s;
}
