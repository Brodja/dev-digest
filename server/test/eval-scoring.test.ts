// Covers:
// - AC-1: a finding matches a range only on an exact (case-sensitive) file and overlapping lines, ends included
// - AC-2: findings are labelled must_find / must_not_flag / none
// - AC-3: recall = matched ranges / total ranges, one finding can match two ranges
// - AC-4: precision = TP / (TP + FP) over completed cases
// - AC-5: grounding_pass_rate = kept / (kept + dropped), invalid_citations = dropped
// - AC-6: a zero denominator gives null
// - AC-7, AC-8: case status and expected_count / got_count
// - AC-9: errored cases are left out of metrics and pass/fail counts
// - AC-10: scoring makes no model call (scoring.ts has no value import; throwing provider methods are never called)
// - AC-13: draft name slug, prefix, -2/-3 suffixes, 80-character cap
// - AC-16: patch limit counts UTF-8 bytes of the patch
// - AC-18: name trimmed, 1-80 code points
// - AC-20: range rules, messages, order start/end/file/hunks, absent end_line
// - NFR-2: server and client copies of the eval contract are byte-identical
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { UnifiedDiff } from '@devdigest/shared';
import { matches, scoreCase, scoreRun, type CaseOutcome } from '../src/modules/eval/scoring.js';
import { caseDiff, checkName, checkRanges, draftName, patchTooLarge } from '../src/modules/eval/helpers.js';
import { parseUnifiedDiff } from '../src/adapters/git/diff-parser.js';
import { MockLLMProvider } from '../src/adapters/mocks.js';

const R = { file: 'src/a.ts', start_line: 10, end_line: 12 };
const f = (file: string, s: number, e: number) => ({ file, start_line: s, end_line: e });

describe('AC-1 matches', () => {
  it('matches overlapping spans, both ends included, same file only', () => {
    expect(matches(f('src/a.ts', 12, 15), R)).toBe(true);
    expect(matches(f('src/a.ts', 11, 11), R)).toBe(true);
    expect(matches(f('src/a.ts', 8, 10), R)).toBe(true);
    expect(matches(f('src/a.ts', 13, 20), R)).toBe(false);
    expect(matches(f('src/A.ts', 10, 12), R)).toBe(false);
  });
  it('a whole-file finding matches (L-4)', () => {
    expect(matches(f('src/a.ts', 1, 9999), R)).toBe(true);
  });
});

describe('AC-2 labels / AC-7 / AC-8', () => {
  it('labels one finding per situation', () => {
    const mf = scoreCase({ kind: 'must_find', ranges: [R], kept: [f('src/a.ts', 11, 11), f('src/a.ts', 50, 51)], dropped: 0 });
    expect(mf.labels).toEqual(['must_find', 'none']);
    const mnf = scoreCase({ kind: 'must_not_flag', ranges: [R], kept: [f('src/a.ts', 11, 11), f('src/a.ts', 50, 51)], dropped: 0 });
    expect(mnf.labels).toEqual(['must_not_flag', 'none']);
  });
  it('must_find with 2 ranges, 1 matched -> fail, 2 / 1', () => {
    const s = scoreCase({ kind: 'must_find', ranges: [R, f('src/a.ts', 30, 31)], kept: [f('src/a.ts', 10, 10)], dropped: 0 });
    expect(s.status).toBe('fail');
    expect([s.expected_count, s.got_count]).toEqual([2, 1]);
  });
  it('missed must_find -> 1 / 0; all matched -> pass', () => {
    const miss = scoreCase({ kind: 'must_find', ranges: [R], kept: [], dropped: 0 });
    expect([miss.status, miss.expected_count, miss.got_count]).toEqual(['fail', 1, 0]);
    const hit = scoreCase({ kind: 'must_find', ranges: [R], kept: [f('src/a.ts', 12, 12)], dropped: 0 });
    expect(hit.status).toBe('pass');
  });
  it('must_not_flag: finding outside -> pass 0/0; inside -> fail 0/1', () => {
    const ok = scoreCase({ kind: 'must_not_flag', ranges: [R], kept: [f('src/a.ts', 50, 50)], dropped: 0 });
    expect([ok.status, ok.expected_count, ok.got_count]).toEqual(['pass', 0, 0]);
    const bad = scoreCase({ kind: 'must_not_flag', ranges: [R], kept: [f('src/a.ts', 10, 10)], dropped: 0 });
    expect([bad.status, bad.expected_count, bad.got_count]).toEqual(['fail', 0, 1]);
  });
});

function outcome(input: Parameters<typeof scoreCase>[0]): CaseOutcome {
  const { labels: _l, ...rest } = scoreCase(input);
  return rest;
}

describe('AC-3..AC-6, AC-9 run metrics', () => {
  it('recall: 3 ranges in two cases, 2 matched -> 2/3; one finding on two ranges marks both', () => {
    const a = outcome({ kind: 'must_find', ranges: [R, f('src/a.ts', 14, 15)], kept: [f('src/a.ts', 12, 14)], dropped: 0 });
    const b = outcome({ kind: 'must_find', ranges: [f('src/b.ts', 1, 2)], kept: [], dropped: 0 });
    const s = scoreRun([a, b]);
    expect([s.must_find_total, s.must_find_matched]).toEqual([3, 2]);
    expect(s.recall).toBeCloseTo(2 / 3);
  });
  it('precision: TP 1, FP 3 -> 0.25', () => {
    const a = outcome({ kind: 'must_find', ranges: [R], kept: [f('src/a.ts', 10, 10), f('src/a.ts', 90, 91)], dropped: 0 });
    const b = outcome({ kind: 'must_not_flag', ranges: [R], kept: [f('src/a.ts', 11, 11), f('src/a.ts', 90, 91)], dropped: 0 });
    const s = scoreRun([a, b]);
    expect([s.true_positives, s.false_positives, s.precision]).toEqual([1, 3, 0.25]);
  });
  it('grounding: 3 kept/1 dropped and 1 kept/1 dropped -> 4/6, invalid 2', () => {
    const a = outcome({ kind: 'must_find', ranges: [R], kept: [f('x', 1, 1), f('x', 2, 2), f('x', 3, 3)], dropped: 1 });
    const b = outcome({ kind: 'must_find', ranges: [R], kept: [f('x', 1, 1)], dropped: 1 });
    const s = scoreRun([a, b]);
    expect(s.grounding_pass_rate).toBeCloseTo(4 / 6);
    expect(s.invalid_citations).toBe(2);
    expect(s.candidate_findings).toBe(6);
  });
  it('zero denominators give null', () => {
    const s = scoreRun([outcome({ kind: 'must_not_flag', ranges: [R], kept: [], dropped: 0 })]);
    expect(s.recall).toBeNull();
    expect(s.precision).toBeNull();
    expect(s.grounding_pass_rate).toBeNull();
    expect(scoreRun([]).recall).toBeNull();
  });
  it('an errored case changes no metric and no pass/fail count', () => {
    const a = outcome({ kind: 'must_find', ranges: [R], kept: [f('src/a.ts', 10, 10)], dropped: 1 });
    const base = scoreRun([a]);
    const withErr = scoreRun([a, { status: 'error' }]);
    expect({ ...withErr, cases_errored: 0 }).toEqual(base);
    expect(withErr.cases_errored).toBe(1);
  });
});

describe('AC-10 no model call', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // scoreCase / scoreRun take no provider, so the only way they could reach a model is a value
  // import (an adapter, the container, reviewer-core, an SDK). The module may import types only.
  it('scoring.ts has no value import, so it cannot reach a provider', () => {
    const src = readFileSync(resolve(__dirname, '../src/modules/eval/scoring.ts'), 'utf8');
    const imports = [...src.matchAll(/^\s*import\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    const bare = [...src.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    const dynamic = [...src.matchAll(/\bimport\s*\(/g)].length + [...src.matchAll(/\brequire\s*\(/g)].length;
    // Expected: no runtime import, side-effect import, dynamic import or require in the scorer.
    expect({ imports, bare, dynamic }).toEqual({ imports: [], bare: [], dynamic: 0 });
  });

  it('scoring a run calls no method of a provider that throws on every call', () => {
    const spies = (['complete', 'completeStructured', 'embed', 'listModels'] as const).map((m) =>
      vi.spyOn(MockLLMProvider.prototype, m).mockImplementation(() => {
        throw new Error('model call');
      }),
    );
    const a = outcome({ kind: 'must_find', ranges: [R], kept: [f('src/a.ts', 10, 10)], dropped: 0 });
    // Expected: scoring finishes without hitting the throwing methods.
    expect(() => scoreRun([a])).not.toThrow();
    // Expected: none of the provider methods was called, on any instance.
    expect(spies.map((s) => s.mock.calls.length)).toEqual([0, 0, 0, 0]);
  });
});

describe('helpers', () => {
  it('AC-13 draft names', () => {
    expect(draftName('must_find', 'src/config.ts', 12, 12, new Set())).toBe('must-find-config-ts-12');
    expect(draftName('must_not_flag', 'src/RateLimit.ts', 52, 54, new Set())).toBe('no-ratelimit-ts-52-54');
    expect(draftName('must_find', 'src/config.ts', 12, 12, new Set(['must-find-config-ts-12']))).toBe('must-find-config-ts-12-2');
    const taken = new Set(['must-find-config-ts-12', 'must-find-config-ts-12-2']);
    expect(draftName('must_find', 'src/config.ts', 12, 12, taken)).toBe('must-find-config-ts-12-3');
    const long = draftName('must_find', `${'x'.repeat(200)}.ts`, 1, 1, new Set());
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith('-1')).toBe(true);
    const longTaken = draftName('must_find', `${'x'.repeat(200)}.ts`, 1, 1, new Set([long]));
    expect(longTaken.length).toBeLessThanOrEqual(80);
    expect(longTaken.endsWith('-1-2')).toBe(true);
  });

  it('AC-16 patch size is UTF-8 bytes of the patch', () => {
    expect(patchTooLarge('a'.repeat(65_536))).toBe(false);
    expect(patchTooLarge('a'.repeat(65_537))).toBe(true);
    expect(patchTooLarge('é'.repeat(32_769))).toBe(true);
    expect(caseDiff('a.ts', 'P')).toBe('diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\nP');
  });

  it('AC-18 names: trimmed, 1-80 code points', () => {
    expect(checkName(' a ')).toBe('a');
    expect(checkName('😀'.repeat(80))).toBe('😀'.repeat(80));
    expect(() => checkName('  ')).toThrow(expect.objectContaining({ code: 'eval_case_invalid', statusCode: 400 }));
    expect(() => checkName('a'.repeat(81))).toThrow(expect.objectContaining({ code: 'eval_case_invalid' }));
  });

  const diff: UnifiedDiff = parseUnifiedDiff(
    caseDiff('src/a.ts', '@@ -8,3 +8,5 @@\n ctx\n+a\n+b\n ctx\n ctx') +
      '\n' +
      caseDiff('src/gone.ts', '@@ -1,2 +0,0 @@\n-x\n-y'),
  );
  const msg = (r: object[]) => {
    try {
      checkRanges(r as never, diff);
    } catch (e) {
      return (e as Error).message;
    }
    return 'ok';
  };
  it('AC-20 range rules and messages', () => {
    expect(msg([])).toBe('expected_output: 1 to 10 ranges');
    expect(msg(Array.from({ length: 11 }, () => ({ file: 'src/a.ts', start_line: 9 })))).toBe('expected_output: 1 to 10 ranges');
    expect(msg([{ file: 'src/a.ts', start_line: 0, end_line: 9 }])).toBe('expected_output[0]: start_line must be 1 or more');
    expect(msg([{ file: 'src/a.ts', start_line: 10, end_line: 9 }])).toBe('expected_output[0]: end_line is before start_line');
    expect(msg([{ file: 'src/a.ts', start_line: 9 }, { file: 'nope.ts', start_line: 1 }])).toBe(
      'expected_output[1]: file is not in the case diff',
    );
    expect(msg([{ file: 'src/a.ts', start_line: 40, end_line: 41 }])).toBe(
      'expected_output[0]: lines 40-41 are outside the diff hunks of src/a.ts',
    );
    expect(msg([{ file: 'src/gone.ts', start_line: 1 }])).toBe(
      'expected_output[0]: lines 1-1 are outside the diff hunks of src/gone.ts',
    );
    // order: start, end, file, hunks
    expect(msg([{ file: 'nope.ts', start_line: 0 }])).toBe('expected_output[0]: start_line must be 1 or more');
    expect(msg([{ file: 'nope.ts', start_line: 5, end_line: 4 }])).toBe('expected_output[0]: end_line is before start_line');
  });
  it('AC-20 absent end_line becomes start_line; partial overlap is accepted', () => {
    const out = checkRanges([{ file: 'src/a.ts', start_line: 9 }, { file: 'src/a.ts', start_line: 12, end_line: 99 }], diff);
    expect(out[0]!.end_line).toBe(9);
    expect(out[1]!.end_line).toBe(99);
  });
});

describe('NFR-2 contract copies', () => {
  it('server and client eval.ts are byte-identical', () => {
    const root = resolve(__dirname, '..', '..');
    const a = readFileSync(resolve(root, 'server/src/vendor/shared/contracts/eval.ts'));
    const b = readFileSync(resolve(root, 'client/src/vendor/shared/contracts/eval.ts'));
    expect(a.equals(b)).toBe(true);
  });
});
