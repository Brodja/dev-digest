import { describe, it, expect, vi } from 'vitest';
import { BlastService, type BlastDeps } from '../src/modules/blast/service.js';
import { NotFoundError } from '../src/platform/errors.js';

/** Plan 005 §6.3 — BlastService with fake deps (no DB, no index). */
function makeDeps(over: { pull?: unknown; repo?: unknown } = {}) {
  const getBlastRadius = vi.fn(async (_repoId: string, _files: string[]) => ({
    changedSymbols: [{ file: 'src/a.ts', name: 'alpha', kind: 'function' }],
    callers: [
      { file: 'src/x.ts', symbol: 'useA', viaSymbol: 'alpha', line: 7, rank: 2 },
      { file: 'src/y.ts', symbol: 'useA2', viaSymbol: 'alpha', line: 8, rank: 1 },
    ],
    factsByFile: { 'src/x.ts': { endpoints: ['GET /x'], crons: [] } },
    degraded: false,
  }));
  const deps = {
    reviewRepo: {
      getPull: vi.fn(async () => ('pull' in over ? over.pull : { id: 'pr1', repoId: 'repo1' })),
      getRepo: vi.fn(async () => ('repo' in over ? over.repo : { defaultBranch: 'main' })),
      getPrFiles: vi.fn(async () => [{ path: 'src/a.ts' }, { path: 'src/b.ts' }]),
    },
    repoIntel: {
      getBlastRadius,
      getIndexState: vi.fn(async () => ({ status: 'full' as const, lastIndexedSha: 'sha1' })),
    },
    blastLimits: { maxCallers: 20 },
  };
  return { deps: deps as unknown as BlastDeps, raw: deps, getBlastRadius };
}

describe('BlastService.get', () => {
  it('throws NotFoundError for an unknown PR and never touches the index', async () => {
    const { deps, getBlastRadius } = makeDeps({ pull: undefined });
    await expect(new BlastService(deps).get('ws', 'missing')).rejects.toBeInstanceOf(NotFoundError);
    expect(getBlastRadius).not.toHaveBeenCalled();
  });

  it('throws NotFoundError when the repository row is gone', async () => {
    const { deps, getBlastRadius } = makeDeps({ repo: undefined });
    await expect(new BlastService(deps).get('ws', 'pr1')).rejects.toBeInstanceOf(NotFoundError);
    expect(getBlastRadius).not.toHaveBeenCalled();
  });

  it('calls getBlastRadius exactly once with the repo id and the pr_files paths, and maps the result', async () => {
    const { deps, raw, getBlastRadius } = makeDeps();
    const res = await new BlastService(deps).get('ws', 'pr1');

    expect(raw.reviewRepo.getPull).toHaveBeenCalledWith('ws', 'pr1');
    expect(getBlastRadius).toHaveBeenCalledTimes(1);
    expect(getBlastRadius).toHaveBeenCalledWith('repo1', ['src/a.ts', 'src/b.ts']);
    expect(res.counts).toEqual({ symbols: 1, callers: 2, endpoints: 1, crons: 0 });
    expect(res.blob_ref).toBe('sha1');
    expect(res.max_callers).toBe(20);
    expect(res.index_status).toBe('full');
  });

  it('logs blast.computed with the §6.3 fields', async () => {
    const { deps } = makeDeps();
    const info = vi.fn();
    await new BlastService(deps).get('ws', 'pr1', { info });

    expect(info).toHaveBeenCalledTimes(1);
    const [obj, msg] = info.mock.calls[0]!;
    expect(msg).toBe('blast.computed');
    expect(obj).toMatchObject({
      prId: 'pr1',
      changedFiles: 2,
      symbols: 1,
      callers: 2,
      source: 'index',
      degraded: false,
      reason: null,
    });
    expect(typeof obj.durationMs).toBe('number');
  });
});
