import type {
  BlastDegradedReason,
  BlastRadius,
  Dropped,
  MissingInput,
  ReviewFocusItem,
  Risk,
} from '@devdigest/shared';
import { MAX_REVIEW_FOCUS, MAX_RISKS, MAX_SUMMARY_CHARS } from './constants.js';

/**
 * Pure code of the PR brief: what is read from a patch, what is kept from the
 * model's answer, what is reported as missing. No I/O, no clock, no container.
 * Paths are compared exactly and case-sensitively; numbers are only ever ints.
 */

/** The four numbers of one `@@ -a,b +c,d @@` header. A omitted count means 1. */
export interface HunkRange {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
}

/** New-side lines `start..end`, both included. */
export interface LineRange {
  start: number;
  end: number;
}

const HUNK_HEADER = /^@@ -(\d{1,9})(?:,(\d{1,9}))? \+(\d{1,9})(?:,(\d{1,9}))? @@/;

/**
 * The numbers of every `@@` header of a patch, in order. Nothing else of the patch
 * is read: not a body line, not the text after the second `@@` (AC-11).
 */
export function hunkRanges(patch: string | null | undefined): HunkRange[] {
  if (!patch) return [];
  const out: HunkRange[] = [];
  for (const line of patch.split('\n')) {
    const m = HUNK_HEADER.exec(line);
    if (!m) continue;
    out.push({
      oldStart: Number(m[1]),
      oldLines: m[2] === undefined ? 1 : Number(m[2]),
      newStart: Number(m[3]),
      newLines: m[4] === undefined ? 1 : Number(m[4]),
    });
  }
  return out;
}

/** The new-side range of each hunk that adds or keeps lines: `[c, c+d-1]` when `d > 0`. */
export function newRanges(hunks: readonly HunkRange[]): LineRange[] {
  return hunks
    .filter((h) => h.newLines > 0)
    .map((h) => ({ start: h.newStart, end: h.newStart + h.newLines - 1 }))
    .sort((a, b) => a.start - b.start);
}

/** Path -> new-side changed ranges, for every file of the PR (an empty list: no range). */
export function rangesByPath(
  files: readonly { path: string; patch: string | null | undefined }[],
): Map<string, LineRange[]> {
  return new Map(files.map((f) => [f.path, newRanges(hunkRanges(f.patch))]));
}

/** What `reviewsForPull` hands over, as far as this module reads it (newest first). */
export interface ReviewWithFindings {
  review: { kind: string };
  findings: readonly { file: string; startLine: number }[];
}

/** Path -> sorted distinct start lines of the findings of the latest `kind='review'` row. */
export function latestReviewLines(rows: readonly ReviewWithFindings[]): Map<string, number[]> {
  const latest = rows.find((r) => r.review.kind === 'review');
  const out = new Map<string, Set<number>>();
  for (const f of latest?.findings ?? []) {
    const set = out.get(f.file) ?? new Set<number>();
    set.add(f.startLine);
    out.set(f.file, set);
  }
  return sortedLines(out);
}

/** Changed-symbol files and caller files of the blast radius. */
export function blastFiles(blast: BlastRadius | null): Set<string> {
  const out = new Set<string>();
  for (const s of blast?.changed_symbols ?? []) out.add(s.file);
  for (const d of blast?.downstream ?? []) for (const c of d.callers) out.add(c.file);
  return out;
}

/** Path -> sorted distinct lines of the callers of the changed symbols. */
export function blastCallerLines(blast: BlastRadius | null): Map<string, number[]> {
  const out = new Map<string, Set<number>>();
  for (const d of blast?.downstream ?? []) {
    for (const c of d.callers) {
      const set = out.get(c.file) ?? new Set<number>();
      set.add(c.line);
      out.set(c.file, set);
    }
  }
  return sortedLines(out);
}

function sortedLines(sets: ReadonlyMap<string, ReadonlySet<number>>): Map<string, number[]> {
  return new Map([...sets].map(([file, lines]) => [file, [...lines].sort((a, b) => a - b)]));
}

/** Anchor lines of a file (AC-23): finding lines of the latest review plus blast caller lines. */
export function mergeAnchors(
  ...sources: ReadonlyArray<ReadonlyMap<string, readonly number[]>>
): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  for (const source of sources) {
    for (const [file, lines] of source) {
      const set = out.get(file) ?? new Set<number>();
      for (const line of lines) set.add(line);
      out.set(file, set);
    }
  }
  return out;
}

// ---- the check of the model's answer ----------------------------------------

/** The answer as far as the check reads it (the prompt's `BriefOutput` fits). */
export interface RawBrief {
  summary: string;
  risks: readonly Risk[];
  review_focus: readonly ReviewFocusItem[];
}

export interface CheckContext {
  /** Every changed file of the PR with its new-side ranges (possibly none). */
  files: ReadonlyMap<string, readonly LineRange[]>;
  /** Changed-symbol files and caller files of the blast radius. */
  blastFiles: ReadonlySet<string>;
  /** Lines that may stay as they are, per file, besides the changed ranges. */
  anchors: ReadonlyMap<string, ReadonlySet<number>>;
}

export interface CheckedBrief {
  summary: string;
  risks: Risk[];
  review_focus: ReviewFocusItem[];
  dropped: Dropped;
}

/** Edge distance from `line` to a range: 0 inside it. */
function distance(line: number, r: LineRange): number {
  if (line < r.start) return r.start - line;
  if (line > r.end) return line - r.end;
  return 0;
}

/**
 * AC-23 / AC-24: a line inside a changed range or equal to an anchor stays; else the first
 * line of the nearest range (edge distance, the earlier one on a tie); a file without a
 * range gives 0, the whole file.
 */
export function fixFocusLine(
  line: number,
  ranges: readonly LineRange[],
  anchors: ReadonlySet<number> | undefined,
): number {
  if (anchors?.has(line)) return line;
  let nearest: LineRange | undefined;
  let best = Infinity;
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const d = distance(line, r);
    if (d === 0) return line;
    if (d < best) {
      best = d;
      nearest = r;
    }
  }
  return nearest ? nearest.start : 0;
}

/** Cut to `max` characters without leaving half of a surrogate pair (jsonb rejects it). */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = /[\uD800-\uDBFF]/.test(text.charAt(max - 1)) ? max - 1 : max;
  return text.slice(0, end);
}

/**
 * What code keeps of the model's answer (AC-21 … AC-26, U-6). The summary comes in
 * trimmed and non-empty. `dropped` counts the risks and focus items removed for their
 * paths, not those cut by the caps.
 */
export function checkOutput(raw: RawBrief, ctx: CheckContext): CheckedBrief {
  const risks: Risk[] = [];
  let droppedRisks = 0;
  for (const risk of raw.risks) {
    const refs = risk.file_refs.filter((p) => ctx.files.has(p) || ctx.blastFiles.has(p));
    if (refs.length === 0) droppedRisks += 1;
    else risks.push({ ...risk, file_refs: refs });
  }

  const focus: ReviewFocusItem[] = [];
  let droppedFocus = 0;
  for (const item of raw.review_focus) {
    const ranges = ctx.files.get(item.file);
    if (!ranges) {
      droppedFocus += 1;
      continue;
    }
    focus.push({ ...item, line: fixFocusLine(item.line, ranges, ctx.anchors.get(item.file)) });
  }

  return {
    summary: cut(raw.summary, MAX_SUMMARY_CHARS),
    risks: risks.slice(0, MAX_RISKS),
    review_focus: focus.slice(0, MAX_REVIEW_FOCUS),
    dropped: { risks: droppedRisks, review_focus: droppedFocus },
  };
}

// ---- missing inputs -----------------------------------------------------------

/** Why the linked issue was not read (AC-18, AC-29). */
export type IssueMissingReason = Extract<
  MissingInput['reason'],
  'not_referenced' | 'github_unavailable' | 'not_found'
>;

export interface MissingFacts {
  /** The stored intent's head SHA; `null` when no intent is stored for the PR. */
  intent: { headSha: string | null } | null;
  /** The head SHA DevDigest holds for the PR now. */
  prHeadSha: string | null | undefined;
  /** The blast radius as it came back; `null` when its computation failed. */
  blast: { degraded: boolean; reason: BlastDegradedReason | null } | null;
  /** Number of changed files DevDigest knows. */
  fileCount: number;
  body: string | null | undefined;
  /** Why the linked issue was not read; `null` or omitted when it was read. */
  issueReason?: IssueMissingReason | null;
  /** `true` when no document is attached to any enabled agent or active skill; omitted: not asked. */
  noSpecs?: boolean;
}

/** AC-18: one entry per absent, outdated or degraded input, in the order of the AC. */
export function missingInputs(f: MissingFacts): MissingInput[] {
  const out: MissingInput[] = [];
  if (!f.intent) {
    out.push({ input: 'intent', reason: 'not_computed' });
  } else if (f.intent.headSha && f.prHeadSha && f.intent.headSha !== f.prHeadSha) {
    out.push({ input: 'intent', reason: 'stale' });
  }
  if (!f.blast) out.push({ input: 'blast', reason: 'failed' });
  else if (f.blast.degraded) out.push({ input: 'blast', reason: f.blast.reason ?? 'no_data' });
  if (f.fileCount === 0) out.push({ input: 'diff', reason: 'not_loaded' });
  if (!(f.body ?? '').trim()) out.push({ input: 'pr_description', reason: 'empty' });
  if (f.issueReason) out.push({ input: 'linked_issue', reason: f.issueReason });
  if (f.noSpecs) out.push({ input: 'specs', reason: 'none_attached' });
  return out;
}

// ---- linked issue and spec documents (plan 012) ---------------------------------

/**
 * AC-13: the first `#N` of the PR description. The rule of `GET /pulls/:id`
 * (the GitHub adapter's `resolveLinkedIssue`): `N` follows the first `#`, with or
 * without a closing keyword; any later `#M` is ignored.
 */
export function linkedIssueNumber(body: string | null | undefined): number | null {
  const m = (body ?? '').match(/(?:closes|fixes|resolves)?\s*#(\d+)/i);
  return m?.[1] ? Number(m[1]) : null;
}

/** AC-29: GitHub answered 404 -> `not_found`; any other failure (network, rate limit, 5xx) -> `github_unavailable`. */
export function issueErrorReason(err: unknown): IssueMissingReason {
  const status = (err as { status?: unknown } | null)?.status;
  return status === 404 ? 'not_found' : 'github_unavailable';
}

/** AC-14: agents by name, ties by agent id (the order of `used_by` in Project Context). */
export function byAgent(a: { id: string; name: string }, b: { id: string; name: string }): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/** AC-14: each path once, the first occurrence wins; the order of the lists is kept. */
export function uniquePaths(lists: readonly (readonly string[])[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const path of list) {
      if (seen.has(path)) continue;
      seen.add(path);
      out.push(path);
    }
  }
  return out;
}
