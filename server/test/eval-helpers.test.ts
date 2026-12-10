// Covers:
// - AC-13: draft name slug (must-find- / no- prefix, file name, lines), -2/-3 suffix when taken
// - AC-13: 120-character file name is cut from its end, whole name <= 80, starts must-find-, ends -12-14 / -12-14-2
// - AC-18: checkName trims, accepts 1-80 code points, rejects empty / blank / 81 as 400 eval_case_invalid
// - AC-20 (U-3, U-4): checkRanges count 1-10, start_line >= 1, end_line >= start_line, file in diff, hunk overlap
// - AC-20: first failing range is reported with its index; check order start, end, file, hunks
// - AC-20: absent end_line becomes start_line; deleted-file hunk (no new-side lines) is outside the hunks
import { describe, it, expect } from 'vitest';
import type { UnifiedDiff } from '@devdigest/shared';
import { draftName, checkName, checkRanges } from '../src/modules/eval/helpers.js';
import { AppError } from '../src/platform/errors.js';

const none = new Set<string>();

function thrown(fn: () => unknown): AppError {
  try {
    fn();
  } catch (e) {
    return e as AppError;
  }
  throw new Error('expected a throw');
}

describe('draftName (AC-13)', () => {
  it('builds the spec examples', () => {
    expect(draftName('must_find', 'src/config.ts', 12, 12, none)).toBe('must-find-config-ts-12');
    expect(draftName('must_not_flag', 'src/middleware/ratelimit.ts', 52, 54, none)).toBe('no-ratelimit-ts-52-54');
  });

  it('adds -2, -3 while the name is taken', () => {
    expect(draftName('must_find', 'src/config.ts', 12, 12, new Set(['must-find-config-ts-12']))).toBe(
      'must-find-config-ts-12-2',
    );
    expect(
      draftName('must_find', 'src/config.ts', 12, 12, new Set(['must-find-config-ts-12', 'must-find-config-ts-12-2'])),
    ).toBe('must-find-config-ts-12-3');
  });

  it('cuts a 120-character file name from its end, keeping prefix, lines and suffix within 80', () => {
    const file = `src/components/${'a'.repeat(116)}.tsx`;
    const first = draftName('must_find', file, 12, 14, none);
    expect(first.length).toBeLessThanOrEqual(80);
    expect(first.startsWith('must-find-')).toBe(true);
    expect(first.endsWith('-12-14')).toBe(true);
    const second = draftName('must_find', file, 12, 14, new Set([first]));
    expect(second.length).toBeLessThanOrEqual(80);
    expect(second).not.toBe(first);
    expect(second.endsWith('-12-14-2')).toBe(true);
    // both are accepted as case names by create (AC-18)
    expect(checkName(first)).toBe(first);
    expect(checkName(second)).toBe(second);
  });
});

describe('checkName (AC-18)', () => {
  it('trims and keeps 1-80 characters', () => {
    expect(checkName(' a ')).toBe('a');
    expect(checkName('x'.repeat(80))).toHaveLength(80);
  });

  it.each([['empty', ''], ['blank', '  '], ['81 characters', 'x'.repeat(81)]])('rejects %s', (_l, name) => {
    const e = thrown(() => checkName(name));
    expect(e.code).toBe('eval_case_invalid');
    expect(e.statusCode).toBe(400);
  });

  it('counts code points, not UTF-16 units', () => {
    expect(checkName('😀'.repeat(80))).toBe('😀'.repeat(80));
    expect(() => checkName('😀'.repeat(81))).toThrow();
  });
});

function diffOf(files: Array<{ path: string; hunks: Array<[number, number, number[]]> }>): UnifiedDiff {
  return {
    raw: '',
    files: files.map((f) => ({
      path: f.path,
      additions: 0,
      deletions: 0,
      hunks: f.hunks.map(([newStart, newLines, nums]) => ({
        file: f.path,
        oldStart: 1,
        oldLines: 1,
        newStart,
        newLines,
        newLineNumbers: nums,
      })),
    })),
  };
}

const diff = diffOf([
  { path: 'src/a.ts', hunks: [[10, 3, [10, 11, 12]]] },
  { path: 'src/gone.ts', hunks: [[0, 0, []]] },
]);

describe('checkRanges (AC-20, U-3, U-4)', () => {
  it('accepts a valid range and fills end_line from start_line', () => {
    const out = checkRanges([{ file: 'src/a.ts', start_line: 11 }], diff);
    expect(out).toEqual([{ file: 'src/a.ts', start_line: 11, end_line: 11 }]);
  });

  it('accepts a range that overlaps a hunk partly', () => {
    expect(checkRanges([{ file: 'src/a.ts', start_line: 12, end_line: 40 }], diff)[0]!.end_line).toBe(40);
  });

  it.each([0, 11])('rejects %i ranges with the count message', (n) => {
    const ranges = Array.from({ length: n }, () => ({ file: 'src/a.ts', start_line: 10 }));
    const e = thrown(() => checkRanges(ranges, diff));
    expect(e.code).toBe('eval_case_invalid');
    expect(e.message).toBe('expected_output: 1 to 10 ranges');
  });

  it('accepts exactly 10 ranges', () => {
    const ranges = Array.from({ length: 10 }, () => ({ file: 'src/a.ts', start_line: 10 }));
    expect(checkRanges(ranges, diff)).toHaveLength(10);
  });

  it('end_line before start_line', () => {
    const e = thrown(() => checkRanges([{ file: 'src/a.ts', start_line: 12, end_line: 10 }], diff));
    expect(e.message).toBe('expected_output[0]: end_line is before start_line');
  });

  it('unknown file', () => {
    const e = thrown(() => checkRanges([{ file: 'src/nope.ts', start_line: 10 }], diff));
    expect(e.message).toBe('expected_output[0]: file is not in the case diff');
  });

  it('range outside the hunks', () => {
    const e = thrown(() => checkRanges([{ file: 'src/a.ts', start_line: 20, end_line: 25 }], diff));
    expect(e.message).toBe('expected_output[0]: lines 20-25 are outside the diff hunks of src/a.ts');
  });

  it('range in a deleted file (no new-side lines) is outside the hunks', () => {
    const e = thrown(() => checkRanges([{ file: 'src/gone.ts', start_line: 1 }], diff));
    expect(e.message).toBe('expected_output[0]: lines 1-1 are outside the diff hunks of src/gone.ts');
  });

  // U-4: the overlap check walks the file's new-side lines, so huge numbers cost nothing. A walk from
  // start_line to end_line never ends for 1e300 (n++ cannot change it) and takes seconds for 2e9.
  it('start_line 1e300 gets the hunks message at once', { timeout: 200 }, () => {
    const t0 = performance.now();
    const e = thrown(() => checkRanges([{ file: 'src/a.ts', start_line: 1e300 }], diff));
    const took = performance.now() - t0;
    // Expected: the usual AC-20 hunks message — 1e300 is an integer, so Zod lets it through to here.
    expect(e.message).toBe('expected_output[0]: lines 1e+300-1e+300 are outside the diff hunks of src/a.ts');
    // Expected: answered in milliseconds, not by stepping through the range.
    expect(took).toBeLessThan(50);
  });

  it('end_line 2e9 gets the hunks message at once', { timeout: 200 }, () => {
    const t0 = performance.now();
    const e = thrown(() => checkRanges([{ file: 'src/a.ts', start_line: 1_000_000, end_line: 2e9 }], diff));
    const took = performance.now() - t0;
    // Expected: the usual AC-20 hunks message for a range that starts after every hunk line.
    expect(e.message).toBe('expected_output[0]: lines 1000000-2000000000 are outside the diff hunks of src/a.ts');
    // Expected: answered in milliseconds; the old walk took seconds here.
    expect(took).toBeLessThan(50);
  });

  it('a huge range that covers a hunk is still accepted', () => {
    // Expected: 1..2e9 overlaps the hunk lines, so the range is valid and keeps its end_line.
    expect(checkRanges([{ file: 'src/a.ts', start_line: 1, end_line: 2e9 }], diff)[0]!.end_line).toBe(2e9);
  });

  it('start_line below 1', () => {
    const e = thrown(() => checkRanges([{ file: 'src/a.ts', start_line: 0 }], diff));
    expect(e.message).toBe('expected_output[0]: start_line must be 1 or more');
  });

  it('reports the first failing range by its index', () => {
    const e = thrown(() =>
      checkRanges(
        [
          { file: 'src/a.ts', start_line: 10 },
          { file: 'src/nope.ts', start_line: 10 },
          { file: 'src/a.ts', start_line: 0 },
        ],
        diff,
      ),
    );
    expect(e.message).toBe('expected_output[1]: file is not in the case diff');
  });

  it('checks start, then end, then file, then hunks within one range', () => {
    // start and file both bad -> start wins
    expect(thrown(() => checkRanges([{ file: 'src/nope.ts', start_line: 0 }], diff)).message).toContain('start_line');
    // end and file both bad -> end wins
    expect(
      thrown(() => checkRanges([{ file: 'src/nope.ts', start_line: 5, end_line: 4 }], diff)).message,
    ).toContain('end_line is before');
    // file and hunks both bad -> file wins
    expect(thrown(() => checkRanges([{ file: 'src/nope.ts', start_line: 99 }], diff)).message).toContain(
      'file is not in the case diff',
    );
  });
});
