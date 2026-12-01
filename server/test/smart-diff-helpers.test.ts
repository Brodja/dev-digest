import { describe, expect, it } from 'vitest';
import { SmartDiff } from '@devdigest/shared';
import { buildSmartDiff, countedReviews, type CountableReview } from '../src/modules/smart-diff/helpers.js';

/**
 * Plan 003 §6.1 / §10 — fixture F (rows arrive NEWEST FIRST, like reviewsForPull):
 *  - agent A, new review: a.ts 30, 10, 30 (dup), 5 (dismissed)
 *  - agent null review:   a.ts 20, README.md 3
 *  - summary (agent A) WITH findings: ignored.ts 99  -> must be ignored
 *  - agent A, old review: a.ts 77, old.ts 1          -> superseded
 * The client twin is client/src/lib/counted-findings.test.ts (same expectations).
 */
type Row = CountableReview & { id: string };
const f = (file: string, startLine: number, dismissed = false) => ({ file, startLine, dismissed });

const F: Row[] = [
  {
    id: 'a-new',
    review: { agentId: 'A', kind: 'review' },
    findings: [f('src/a.ts', 30), f('src/a.ts', 10), f('src/a.ts', 30), f('src/a.ts', 5, true)],
  },
  { id: 'null', review: { agentId: null, kind: 'review' }, findings: [f('src/a.ts', 20), f('README.md', 3)] },
  { id: 'summary', review: { agentId: 'A', kind: 'summary' }, findings: [f('src/ignored.ts', 99)] },
  { id: 'a-old', review: { agentId: 'A', kind: 'review' }, findings: [f('src/a.ts', 77), f('src/old.ts', 1)] },
];

const FILES = [
  { path: 'src/old.ts', additions: 1, deletions: 0 },
  { path: 'pnpm-lock.yaml', additions: 100, deletions: 50 },
  { path: 'src/a.ts', additions: 10, deletions: 2 },
  { path: 'README.md', additions: 3, deletions: 1 },
  { path: 'server/test/x.test.ts', additions: 4, deletions: 0 },
  { path: 'src/ignored.ts', additions: 2, deletions: 2 },
];

describe('countedReviews (fixture F)', () => {
  it('keeps the newest review per agent key, drops summaries and superseded rows', () => {
    expect(countedReviews(F).map((r) => r.id)).toEqual(['a-new', 'null']);
  });

  it('on a tie the first row wins', () => {
    const rows: Row[] = [
      { id: 'first', review: { agentId: 'A', kind: 'review' }, findings: [] },
      { id: 'second', review: { agentId: 'A', kind: 'review' }, findings: [] },
    ];
    expect(countedReviews(rows).map((r) => r.id)).toEqual(['first']);
  });
});

describe('buildSmartDiff (fixture F)', () => {
  const out = buildSmartDiff(FILES, F);
  const group = (role: string) => out.groups.find((g) => g.role === role)!;
  const lines = (role: string, path: string) => group(role).files.find((x) => x.path === path)?.finding_lines;

  it('returns 5 groups in display order and passes the SmartDiff contract', () => {
    expect(out.groups.map((g) => g.role)).toEqual(['core', 'tests', 'wiring', 'docs', 'boilerplate']);
    expect(SmartDiff.safeParse(out).success).toBe(true);
  });

  it('empty groups have files: []', () => {
    expect(group('wiring').files).toEqual([]);
    const empty = buildSmartDiff([], []);
    expect(empty.groups).toHaveLength(5);
    expect(empty.groups.every((g) => g.files.length === 0)).toBe(true);
  });

  it('finding_lines are sorted, unique, include dismissed, ignore summary and old reviews', () => {
    expect(lines('core', 'src/a.ts')).toEqual([5, 10, 20, 30]);
    expect(lines('docs', 'README.md')).toEqual([3]);
    expect(lines('core', 'src/ignored.ts')).toEqual([]);
    expect(lines('core', 'src/old.ts')).toEqual([]);
  });

  it('files are sorted by path inside a group and carry their stats', () => {
    expect(group('core').files.map((x) => x.path)).toEqual(['src/a.ts', 'src/ignored.ts', 'src/old.ts']);
    expect(group('core').files[0]).toMatchObject({ additions: 10, deletions: 2, pseudocode_summary: null });
    expect(group('boilerplate').files.map((x) => x.path)).toEqual(['pnpm-lock.yaml']);
    expect(group('tests').files.map((x) => x.path)).toEqual(['server/test/x.test.ts']);
  });

  it('split_suggestion is {false, sum(add+del), []}', () => {
    expect(out.split_suggestion).toEqual({ too_big: false, total_lines: 175, proposed_splits: [] });
  });
});
