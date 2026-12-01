import { describe, it, expect } from 'vitest';
import { BlastRadiusResponse } from '@devdigest/shared';
import { mapBlast, type BlastInput, type BlastMeta } from '../src/modules/blast/helpers.js';

/** Plan 005 §6.2 — each mapping rule of the pure mapBlast, plus the response contract. */
const META: BlastMeta = {
  indexStatus: 'full',
  lastIndexedSha: 'abc123',
  defaultBranch: 'main',
  maxCallers: 3,
};

const caller = (file: string, symbol: string, viaSymbol: string, line: number, rank: number) => ({
  file,
  symbol,
  viaSymbol,
  line,
  rank,
});

function input(over: Partial<BlastInput> = {}): BlastInput {
  return {
    changedSymbols: [
      { file: 'src/a.ts', name: 'alpha', kind: 'function' },
      { file: 'src/b.ts', name: 'beta', kind: 'function' },
    ],
    callers: [],
    ...over,
  };
}

describe('mapBlast (§6.2)', () => {
  it('rule 1: groups by viaSymbol and drops callers from the symbol\'s own declaring file', () => {
    const res = mapBlast(
      input({
        callers: [
          caller('src/a.ts', 'selfCall', 'alpha', 5, 9), // self-file → dropped
          caller('src/x.ts', 'useA', 'alpha', 1, 5),
          caller('src/a.ts', 'callsBeta', 'beta', 2, 4), // a.ts declares alpha, not beta → kept
        ],
      }),
      META,
    );
    expect(res.downstream.map((d) => d.symbol)).toEqual(['alpha', 'beta']);
    expect(res.downstream[0]!.callers).toEqual([{ name: 'useA', file: 'src/x.ts', line: 1 }]);
    expect(res.downstream[1]!.callers).toEqual([{ name: 'callsBeta', file: 'src/a.ts', line: 2 }]);
  });

  it('rule 1: a group whose callers are all self-file disappears; no callers → downstream [] and not degraded', () => {
    const onlySelf = mapBlast(input({ callers: [caller('src/a.ts', 'm', 'alpha', 3, 1)] }), META);
    expect(onlySelf.downstream).toEqual([]);
    expect(onlySelf.counts.callers).toBe(0);
    const none = mapBlast(input(), META);
    expect(none.downstream).toEqual([]);
    expect(none.degraded).toBe(false);
    expect(none.reason).toBeNull();
  });

  it('rule 2: callers sorted by rank desc, file, line; groups by max rank desc, callers desc, symbol', () => {
    const res = mapBlast(
      input({
        changedSymbols: [
          { file: 'src/a.ts', name: 'alpha', kind: 'function' },
          { file: 'src/b.ts', name: 'beta', kind: 'function' },
          { file: 'src/c.ts', name: 'gamma', kind: 'function' },
          { file: 'src/d.ts', name: 'delta', kind: 'function' },
        ],
        callers: [
          caller('src/z.ts', 'z', 'alpha', 9, 1),
          caller('src/m.ts', 'm2', 'alpha', 20, 5),
          caller('src/m.ts', 'm1', 'alpha', 10, 5),
          caller('src/k.ts', 'k', 'alpha', 1, 5),
          // beta: max rank 5, 1 caller; gamma: max rank 5, 2 callers; delta: max rank 5, 1 caller
          caller('src/q.ts', 'q', 'beta', 1, 5),
          caller('src/r.ts', 'r1', 'gamma', 1, 5),
          caller('src/r.ts', 'r2', 'gamma', 2, 2),
          caller('src/s.ts', 's', 'delta', 1, 5),
        ],
      }),
      META,
    );
    expect(res.downstream[0]!.symbol).toBe('alpha'); // 4 callers beats gamma's 2 at equal max rank
    expect(res.downstream[0]!.callers.map((c) => `${c.file}:${c.line}`)).toEqual([
      'src/k.ts:1',
      'src/m.ts:10',
      'src/m.ts:20',
      'src/z.ts:9',
    ]);
    expect(res.downstream.map((d) => d.symbol)).toEqual(['alpha', 'gamma', 'beta', 'delta']);
  });

  it('rule 3: endpoints/crons are the deduped union over the group\'s caller files; no factsByFile → []', () => {
    const callers = [
      caller('src/r1.ts', 'h1', 'alpha', 1, 3),
      caller('src/r2.ts', 'h2', 'alpha', 1, 2),
      caller('src/r3.ts', 'h3', 'beta', 1, 1),
    ];
    const withFacts = mapBlast(
      input({
        callers,
        factsByFile: {
          'src/r1.ts': { endpoints: ['GET /a'], crons: ['0 * * * *'] },
          'src/r2.ts': { endpoints: ['GET /a', 'POST /b'], crons: [] },
          'src/unrelated.ts': { endpoints: ['GET /nope'], crons: ['* * * * *'] },
        },
      }),
      META,
    );
    const alpha = withFacts.downstream.find((d) => d.symbol === 'alpha')!;
    expect(alpha.endpoints_affected).toEqual(['GET /a', 'POST /b']);
    expect(alpha.crons_affected).toEqual(['0 * * * *']);
    const beta = withFacts.downstream.find((d) => d.symbol === 'beta')!;
    expect(beta.endpoints_affected).toEqual([]);
    expect(beta.crons_affected).toEqual([]);

    const noFacts = mapBlast(input({ callers }), META);
    for (const d of noFacts.downstream) {
      expect(d.endpoints_affected).toEqual([]);
      expect(d.crons_affected).toEqual([]);
    }
  });

  it('rule 4: counts (unique endpoints/crons across groups) and summary text', () => {
    const res = mapBlast(
      input({
        callers: [caller('src/r1.ts', 'h1', 'alpha', 1, 3), caller('src/r2.ts', 'h2', 'beta', 1, 2), caller('src/r3.ts', 'h3', 'beta', 2, 1)],
        factsByFile: {
          'src/r1.ts': { endpoints: ['GET /a'], crons: ['c1'] },
          'src/r2.ts': { endpoints: ['GET /a'], crons: [] },
          'src/r3.ts': { endpoints: ['GET /b'], crons: ['c1'] },
        },
      }),
      META,
    );
    expect(res.counts).toEqual({ symbols: 2, callers: 3, endpoints: 2, crons: 1 });
    expect(res.summary).toBe('2 changed symbol(s), 3 caller(s), 2 endpoint(s), 1 cron(s)');
  });

  it('rule 4/5/6: degraded → fallback reason in summary, reason kept verbatim, blob_ref = default branch, never truncated', () => {
    const res = mapBlast(
      input({
        degraded: true,
        reason: 'index_partial',
        callers: [1, 2, 3].map((i) => caller(`src/f${i}.ts`, 'f', 'alpha', i, 1)),
      }),
      { ...META, indexStatus: 'partial' },
    );
    expect(res.degraded).toBe(true);
    expect(res.reason).toBe('index_partial');
    expect(res.summary.endsWith('; index degraded: index_partial')).toBe(true);
    expect(res.index_status).toBe('partial');
    expect(res.blob_ref).toBe('main');
    expect(res.callers_truncated).toBe(false); // group has max_callers callers but source is fallback
  });

  it('degraded without a reason → no_data', () => {
    expect(mapBlast(input({ degraded: true }), META).reason).toBe('no_data');
  });

  it('rule 5/6: index path → blob_ref = indexed sha, callers_truncated when a group reaches max_callers; empty sha → default branch', () => {
    const callers = [1, 2, 3].map((i) => caller(`src/f${i}.ts`, 'f', 'alpha', i, 1));
    const full = mapBlast(input({ callers }), META);
    expect(full.blob_ref).toBe('abc123');
    expect(full.callers_truncated).toBe(true);
    expect(full.max_callers).toBe(3);
    expect(mapBlast(input({ callers: callers.slice(0, 2) }), META).callers_truncated).toBe(false);
    expect(mapBlast(input(), { ...META, lastIndexedSha: '' }).blob_ref).toBe('main');
  });

  it('the result satisfies BlastRadiusResponse for index, fallback and empty inputs', () => {
    const a = mapBlast(input({ callers: [caller('src/x.ts', 'x', 'alpha', 1, 1)] }), META);
    const b = mapBlast(input({ degraded: true, reason: 'flag_off' }), { ...META, indexStatus: 'degraded', lastIndexedSha: '' });
    const c = mapBlast({ changedSymbols: [], callers: [] }, META);
    for (const r of [a, b, c]) expect(() => BlastRadiusResponse.parse(r)).not.toThrow();
  });
});
