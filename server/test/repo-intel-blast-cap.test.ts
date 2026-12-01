import { describe, it, expect } from 'vitest';
import { RepoIntelService } from '../src/modules/repo-intel/service.js';
import { MAX_CALLERS_PER_SYMBOL } from '../src/modules/repo-intel/constants.js';

/**
 * Plan 005 R12 / Q1 — callers are capped per changed symbol (viaSymbol), not per PR,
 * in rank order, on both the persistent and the ripgrep-fallback path.
 */
const CAP = MAX_CALLERS_PER_SYMBOL;

function persistentService(callerRows: Array<{ fromPath: string; toSymbol: string; line: number; rank: number }>) {
  const container = { config: { repoIntelEnabled: true }, db: {} as never } as never;
  const svc = new RepoIntelService(container);
  (svc as unknown as { repo: Record<string, unknown> }).repo = {
    tryGetIndexState: async () => ({ status: 'full' }),
    getSymbolRows: async (_r: string, paths: string[]) =>
      paths.includes('src/core.ts')
        ? [
            { path: 'src/core.ts', name: 'hot', kind: 'function', line: 1 },
            { path: 'src/core.ts', name: 'cold', kind: 'function', line: 10 },
          ]
        : [],
    getResolvedCallers: async () => callerRows,
    getFileFacts: async () => [],
  };
  return svc;
}

describe('getBlastRadius caller cap', () => {
  it('persistent path: caps each symbol at MAX_CALLERS_PER_SYMBOL, keeps rank order, one hot symbol does not crowd out another', async () => {
    const rows = [
      // hot: CAP + 5 callers, rank descending
      ...Array.from({ length: CAP + 5 }, (_, i) => ({
        fromPath: `src/h${i}.ts`,
        toSymbol: 'hot',
        line: 1,
        rank: 1000 - i,
      })),
      // cold: 3 callers, ranked below all hot callers
      ...[0, 1, 2].map((i) => ({ fromPath: `src/c${i}.ts`, toSymbol: 'cold', line: 2, rank: 1 + i })),
    ].sort((a, b) => b.rank - a.rank);

    const res = await persistentService(rows).getBlastRadius('r1', ['src/core.ts']);
    const hot = res.callers.filter((c) => c.viaSymbol === 'hot');
    const cold = res.callers.filter((c) => c.viaSymbol === 'cold');

    expect(hot).toHaveLength(CAP);
    expect(hot.map((c) => c.file)).toEqual(
      Array.from({ length: CAP }, (_, i) => `src/h${i}.ts`), // the top-ranked ones survive
    );
    expect(cold).toHaveLength(3); // a global slice(0, CAP) would have dropped all of these
    expect(res.callers.length).toBe(CAP + 3);
    expect(res.degraded).toBe(false);
  });

  it('ripgrep fallback path: same per-symbol cap', async () => {
    const container = {
      config: { repoIntelEnabled: false },
      codeIndex: {
        symbols: async () => [
          { name: 'hot', path: 'src/core.ts', kind: 'function', line: 1 },
          { name: 'cold', path: 'src/core.ts', kind: 'function', line: 10 },
        ],
        references: async (_ref: unknown, name: string) =>
          name === 'hot'
            ? Array.from({ length: CAP + 4 }, (_, i) => ({ fromPath: `src/h${i}.ts`, line: 3 }))
            : [{ fromPath: 'src/c0.ts', line: 3 }],
      },
    } as never;
    const svc = new RepoIntelService(container);
    (svc as unknown as { repo: Record<string, unknown> }).repo = {
      getRepoBasics: async () => ({ id: 'r1', owner: 'a', name: 'b', clonePath: '/nonexistent-clone' }),
      tryGetIndexState: async () => null,
    };
    const res = await svc.getBlastRadius('r1', ['src/core.ts']);
    expect(res.degraded).toBe(true);
    expect(res.callers.filter((c) => c.viaSymbol === 'hot')).toHaveLength(CAP);
    expect(res.callers.filter((c) => c.viaSymbol === 'cold')).toHaveLength(1);
  });
});
