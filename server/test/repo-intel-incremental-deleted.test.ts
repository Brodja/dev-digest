/**
 * Plan 005 T2·0b — runIncremental: a changed file that is gone from the clone is a
 * deletion (skipped, rows cleared, status stays 'full'); a file that exists but
 * cannot be read stays a parse degradation ('partial').
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runIncremental } from '../src/modules/repo-intel/pipeline/incremental.js';
import type { RepoIntelRepository } from '../src/modules/repo-intel/repository.js';
import { INDEXER_VERSION } from '../src/modules/repo-intel/constants.js';
import type { IndexState } from '../src/modules/repo-intel/types.js';
import type { Container } from '../src/platform/container.js';

function setup(root: string) {
  const deleted: string[][] = [];
  const symbols: Array<{ path: string; name: string }> = [];
  let state: IndexState = {
    repoId: 'r1',
    status: 'full',
    filesIndexed: 5,
    filesSkipped: 0,
    durationMs: 1,
    lastIndexedSha: 'sha-old',
    indexerVersion: INDEXER_VERSION,
    updatedAt: new Date(0),
  };
  const repo = {
    getRepoBasics: async () => ({ id: 'r1', owner: 'acme', name: 'app', clonePath: root }),
    tryGetIndexState: async () => state,
    deleteForFiles: async (_id: string, paths: string[]) => {
      deleted.push(paths);
    },
    insertSymbols: async (rows: Array<{ path: string; name: string }>) => {
      symbols.push(...rows);
    },
    insertReferences: async () => {},
    patchFileFacts: async () => {},
    replaceEdges: async () => {},
    resolveReferences: async () => {},
    replaceFileRank: async () => {},
    getRepoMapCandidates: async () => [],
    deleteRepoMapCache: async () => {},
    putRepoMapCache: async () => {},
    upsertIndexState: async (s: {
      status: IndexState['status'];
      filesIndexed: number;
      filesSkipped: number;
      lastIndexedSha: string;
    }) => {
      state = { ...state, ...s };
    },
  } as unknown as RepoIntelRepository;
  const container = {
    git: { currentHead: async () => 'sha-new', diffNameOnly: async () => [] as string[] },
    depgraph: { buildEdges: async () => [] },
    tokenizer: { count: (t: string) => Math.ceil(t.length / 4) },
  };
  return { repo, container, deleted, symbols, getState: () => state };
}

describe('runIncremental — deleted vs unreadable files', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'repo-intel-del-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('a file deleted at HEAD is skipped, its rows are cleared and a full index stays full', async () => {
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'src/kept.ts'), 'export function kept() { return 1; }\n');
    const s = setup(root);
    s.container.git.diffNameOnly = async () => ['src/gone.ts', 'src/kept.ts']; // gone.ts absent

    const result = await runIncremental(s.container as unknown as Container, s.repo, { repoId: 'r1' });

    expect(result.status).toBe('full');
    expect(result.filesIndexed).toBe(1);
    expect(result.filesSkipped).toBe(1);
    expect(s.deleted[0]).toContain('src/gone.ts'); // stale rows are still cleared
    expect(s.symbols.map((x) => x.name)).toContain('kept');
    expect(s.getState().status).toBe('full');
  });

  it('a path whose parent is now a regular file (ENOTDIR) is also a deletion', async () => {
    await writeFile(join(root, 'src'), 'now a file, not a dir');
    const s = setup(root);
    s.container.git.diffNameOnly = async () => ['src/gone.ts'];

    const result = await runIncremental(s.container as unknown as Container, s.repo, { repoId: 'r1' });
    expect(result.status).toBe('full');
  });

  it('a file that exists but cannot be read stays a parse degradation → partial', async () => {
    // a directory named like a source file: lstat succeeds, readContainedFile refuses (not a file)
    await mkdir(join(dirname(join(root, 'src/odd.ts')), 'odd.ts'), { recursive: true });
    const s = setup(root);
    s.container.git.diffNameOnly = async () => ['src/odd.ts'];

    const result = await runIncremental(s.container as unknown as Container, s.repo, { repoId: 'r1' });

    expect(result.status).toBe('partial');
    expect(result.filesSkipped).toBe(1);
    expect(s.getState().status).toBe('partial');
  });
});
