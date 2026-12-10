import type { UnifiedDiff } from '@devdigest/shared';
import { AppError } from '../../platform/errors.js';
import { EVAL_ERROR, MAX_NAME_LENGTH, MAX_PATCH_BYTES, MAX_RANGES } from './constants.js';

/** The case diff: the three header lines of `diff-loader.ts`, then the stored patch. */
export function caseDiff(path: string, patch: string): string {
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, patch].join('\n');
}

/** AC-16: the limit applies to the UTF-8 size of the patch, not the header. */
export function patchTooLarge(patch: string): boolean {
  return Buffer.byteLength(patch, 'utf8') > MAX_PATCH_BYTES;
}

/** AC-13: `must-find-<file>-<start>[-<end>]`, `-2`, `-3`, ... while taken, <= 80 characters. */
export function draftName(
  kind: 'must_find' | 'must_not_flag',
  file: string,
  startLine: number,
  endLine: number,
  taken: ReadonlySet<string>,
): string {
  const prefix = kind === 'must_find' ? 'must-find-' : 'no-';
  const base = (file.split('/').pop() ?? file)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  const lines = endLine > startLine ? `-${startLine}-${endLine}` : `-${startLine}`;
  const build = (suffix: string): string => {
    const room = MAX_NAME_LENGTH - prefix.length - lines.length - suffix.length;
    return `${prefix}${base.slice(0, Math.max(room, 0))}${lines}${suffix}`;
  };
  let name = build('');
  for (let n = 2; taken.has(name); n += 1) name = build(`-${n}`);
  return name;
}

function invalid(message: string): AppError {
  return new AppError(EVAL_ERROR.invalid.code, message, EVAL_ERROR.invalid.status);
}

/** AC-18: trim, then 1-80 code points. */
export function checkName(name: string): string {
  const trimmed = name.trim();
  const length = [...trimmed].length;
  if (length < 1 || length > MAX_NAME_LENGTH) throw invalid(`name: 1 to ${MAX_NAME_LENGTH} characters`);
  return trimmed;
}

export interface RangeInput {
  file: string;
  start_line: number;
  end_line?: number | undefined;
  severity?: 'CRITICAL' | 'WARNING' | 'SUGGESTION' | undefined;
  category?: string | undefined;
  title?: string | undefined;
}

/** New-side line set per file, as in `grounding.ts` `buildLineIndex`. */
function newSideLines(diff: UnifiedDiff): Map<string, Set<number>> {
  const idx = new Map<string, Set<number>>();
  for (const f of diff.files) {
    const set = new Set<number>();
    for (const h of f.hunks) {
      if (h.newLineNumbers && h.newLineNumbers.length > 0) {
        for (const n of h.newLineNumbers) set.add(n);
      } else {
        for (let n = h.newStart; n < h.newStart + Math.max(h.newLines, 1); n++) set.add(n);
      }
    }
    idx.set(f.path, set);
  }
  return idx;
}

/** AC-20: validate ranges against the case diff; a missing `end_line` becomes `start_line`. */
export function checkRanges<R extends RangeInput>(
  ranges: R[],
  diff: UnifiedDiff,
): Array<R & { end_line: number }> {
  if (ranges.length < 1 || ranges.length > MAX_RANGES) {
    throw invalid(`expected_output: 1 to ${MAX_RANGES} ranges`);
  }
  const lines = newSideLines(diff);
  return ranges.map((r, i) => {
    const at = `expected_output[${i}]`;
    const end = r.end_line ?? r.start_line;
    if (r.start_line < 1) throw invalid(`${at}: start_line must be 1 or more`);
    if (end < r.start_line) throw invalid(`${at}: end_line is before start_line`);
    const fileLines = lines.get(r.file);
    if (!fileLines) throw invalid(`${at}: file is not in the case diff`);
    let overlaps = false;
    for (let n = r.start_line; n <= end && !overlaps; n++) overlaps = fileLines.has(n);
    if (!overlaps) throw invalid(`${at}: lines ${r.start_line}-${end} are outside the diff hunks of ${r.file}`);
    return { ...r, end_line: end };
  });
}
