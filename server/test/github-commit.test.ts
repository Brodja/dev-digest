// Covers:
// - AC-10 (real OctokitGitHubClient over an in-memory octokit): the commit parent with and without an open PR,
//   after the default branch moved on; the branch is created, fast-forwarded (force false) or rebuilt (force true)
// - AC-10: same tree -> no commit, no ref call, committed false
// - AC-9/AC-10: no ref WRITE ever names the default branch; the base is only read; branch === base throws before a request
// - AC-10: a 403 of getRef is an error, not "no branch" (no createRef); a missing branch for from=branch is an error
// - AC-13: a 404 of the base branch keeps GitHub's status -> github_permission_missing, nothing written
// - AC-12: an empty file goes through createBlob, a non-empty file is sent inline
// - getDefaultBranch returns what GitHub reports
import { describe, it, expect } from 'vitest';
import { OctokitGitHubClient } from '../src/adapters/github/octokit.js';
import { toExportError } from '../src/modules/ci/errors.js';

const REPO = { owner: 'acme', name: 'widgets' };

/** A tiny git object store: refs -> commit sha, commit -> tree sha, tree -> files. */
function fakeOctokit(opts: { refs: Record<string, string>; defaultBranch?: string; getRefStatus?: number }) {
  const refs = { ...opts.refs };
  const trees = new Map<string, Record<string, string>>();
  const commits = new Map<string, { tree: string; parents: string[] }>();
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  let n = 0;
  const log = <T>(fn: string, args: Record<string, unknown>, out: T): T => {
    calls.push({ fn, args });
    return out;
  };
  const treeSha = (files: Record<string, string>) => `tree:${JSON.stringify(Object.entries(files).sort())}`;
  const addCommit = (sha: string, files: Record<string, string>, parents: string[] = []) => {
    const t = treeSha(files);
    trees.set(t, files);
    commits.set(sha, { tree: t, parents });
  };

  const octokit = {
    rest: {
      repos: {
        get: async (a: Record<string, unknown>) =>
          log('repos.get', a, { data: { default_branch: opts.defaultBranch ?? 'main' } }),
      },
      git: {
        getRef: async (a: { ref: string }) => {
          calls.push({ fn: 'getRef', args: a });
          if (opts.getRefStatus) throw Object.assign(new Error('refused'), { status: opts.getRefStatus });
          const sha = refs[a.ref];
          if (!sha) throw Object.assign(new Error('Not Found'), { status: 404 });
          return { data: { object: { sha } } };
        },
        getCommit: async (a: { commit_sha: string }) => {
          calls.push({ fn: 'getCommit', args: a });
          return { data: { tree: { sha: commits.get(a.commit_sha)!.tree } } };
        },
        createBlob: async (a: { content: string }) => {
          calls.push({ fn: 'createBlob', args: a });
          return { data: { sha: `blob:${a.content}` } };
        },
        createTree: async (a: { base_tree: string; tree: Array<{ path: string; content?: string; sha?: string }> }) => {
          calls.push({ fn: 'createTree', args: a });
          const files = { ...trees.get(a.base_tree)! };
          for (const e of a.tree) files[e.path] = e.content ?? (e.sha ?? '').replace('blob:', '');
          const sha = treeSha(files);
          trees.set(sha, files);
          return { data: { sha } };
        },
        createCommit: async (a: { tree: string; parents: string[] }) => {
          calls.push({ fn: 'createCommit', args: a });
          const sha = `commit-${++n}`;
          commits.set(sha, { tree: a.tree, parents: a.parents });
          return { data: { sha } };
        },
        updateRef: async (a: { ref: string; sha: string }) => {
          calls.push({ fn: 'updateRef', args: a });
          refs[a.ref] = a.sha;
          return { data: {} };
        },
        createRef: async (a: { ref: string; sha: string }) => {
          calls.push({ fn: 'createRef', args: a });
          refs[a.ref.replace(/^refs\//, '')] = a.sha;
          return { data: {} };
        },
      },
    },
  };
  const client = new OctokitGitHubClient('unused-token') as unknown as { octokit: unknown };
  client.octokit = octokit;
  return {
    client: client as unknown as OctokitGitHubClient,
    calls,
    refs,
    commits,
    addCommit,
    names: (fn: string) => calls.filter((c) => c.fn === fn),
  };
}

const payload = (from: 'branch' | 'base', files = [{ path: 'a.txt', contents: 'new' }]) => ({
  branch: 'devdigest/ci',
  base: 'main',
  from,
  message: 'Add DevDigest CI review',
  files,
});

describe('OctokitGitHubClient.commitFiles', () => {
  it('no branch yet: one commit on top of the CURRENT default branch commit, then createRef', async () => {
    const g = fakeOctokit({ refs: { 'heads/main': 'main-2' } });
    g.addCommit('main-2', { 'a.txt': 'old' }, ['main-1']);
    const res = await g.client.commitFiles(REPO, payload('base'));

    expect(res).toEqual({ branch: 'devdigest/ci', committed: true });
    expect(g.names('createCommit')[0]!.args.parents).toEqual(['main-2']);
    expect(g.names('createRef')).toHaveLength(1);
    expect(g.names('createRef')[0]!.args.ref).toBe('refs/heads/devdigest/ci');
    expect(g.names('updateRef')).toHaveLength(0);
  });

  it('no open PR but the branch exists, the default branch moved on: rebuilt from the current default commit with force', async () => {
    const g = fakeOctokit({ refs: { 'heads/main': 'main-5', 'heads/devdigest/ci': 'old-branch-commit' } });
    g.addCommit('main-5', { 'a.txt': 'old' });
    g.addCommit('old-branch-commit', { 'a.txt': 'from the old PR' }, ['main-1']);
    const res = await g.client.commitFiles(REPO, payload('base'));

    expect(res.committed).toBe(true);
    expect(g.names('createCommit')[0]!.args.parents).toEqual(['main-5']);
    expect(g.names('updateRef')).toHaveLength(1);
    expect(g.names('updateRef')[0]!.args).toMatchObject({ ref: 'heads/devdigest/ci', force: true });
    expect(g.names('createRef')).toHaveLength(0);
  });

  it('with an open PR: one commit on top of the branch head, fast-forward without force', async () => {
    const g = fakeOctokit({ refs: { 'heads/main': 'main-5', 'heads/devdigest/ci': 'branch-3' } });
    g.addCommit('main-5', { 'a.txt': 'old' });
    g.addCommit('branch-3', { 'a.txt': 'branch' }, ['main-1']);
    await g.client.commitFiles(REPO, payload('branch'));

    expect(g.names('createCommit')[0]!.args.parents).toEqual(['branch-3']);
    expect(g.names('updateRef')[0]!.args).toMatchObject({ ref: 'heads/devdigest/ci', force: false });
    expect(g.names('createRef')).toHaveLength(0);
  });

  it('the new tree equals the parent tree: no commit, no ref call, committed false', async () => {
    const g = fakeOctokit({ refs: { 'heads/main': 'main-1', 'heads/devdigest/ci': 'branch-1' } });
    g.addCommit('main-1', { 'a.txt': 'same' });
    g.addCommit('branch-1', { 'a.txt': 'same' }, ['main-1']);
    for (const from of ['branch', 'base'] as const) {
      const res = await g.client.commitFiles(REPO, payload(from, [{ path: 'a.txt', contents: 'same' }]));
      expect(res).toEqual({ branch: 'devdigest/ci', committed: false });
    }
    expect(g.names('createCommit')).toHaveLength(0);
    expect(g.names('updateRef')).toHaveLength(0);
    expect(g.names('createRef')).toHaveLength(0);
  });

  it('no ref write ever names the default branch', async () => {
    for (const from of ['branch', 'base'] as const) {
      const g = fakeOctokit({ refs: { 'heads/main': 'm', 'heads/devdigest/ci': 'b' } });
      g.addCommit('m', { 'a.txt': 'x' });
      g.addCommit('b', { 'a.txt': 'y' }, ['m']);
      await g.client.commitFiles(REPO, payload(from));
      const writes = [...g.names('updateRef'), ...g.names('createRef')].map((c) => String(c.args.ref));
      expect(writes.length).toBeGreaterThan(0);
      for (const ref of writes) expect(ref).not.toMatch(/(^|\/)heads\/main$/);
    }
  });

  it('the target branch equal to the base branch throws before any request', async () => {
    const g = fakeOctokit({ refs: { 'heads/main': 'm' } });
    await expect(
      g.client.commitFiles(REPO, { ...payload('base'), branch: 'main' }),
    ).rejects.toThrow();
    expect(g.calls).toHaveLength(0);
  });

  it('a 403 of getRef is an error, not "no branch": nothing is created', async () => {
    const g = fakeOctokit({ refs: {}, getRefStatus: 403 });
    await expect(g.client.commitFiles(REPO, payload('base'))).rejects.toMatchObject({ status: 403 });
    expect(g.names('createRef')).toHaveLength(0);
    expect(g.names('createCommit')).toHaveLength(0);
  });

  it("AC-13: a 404 of the base branch is GitHub's own error, so the export answers github_permission_missing", async () => {
    // With and without an existing devdigest/ci: only the 404 of that branch means "no branch".
    for (const refs of [{}, { 'heads/devdigest/ci': 'b' }] as Array<Record<string, string>>) {
      const g = fakeOctokit({ refs });
      const err: unknown = await g.client.commitFiles(REPO, payload('base')).catch((e: unknown) => e);

      // The status survives: without it toExportError would say "network error".
      expect(err).toMatchObject({ status: 404 });
      expect(toExportError('commit', err)).toMatchObject({ code: 'github_permission_missing', statusCode: 403 });
      // Nothing is written.
      for (const fn of ['createTree', 'createCommit', 'createRef', 'updateRef']) {
        expect(g.names(fn)).toHaveLength(0);
      }
    }
  });

  it('from=branch without that branch is an error', async () => {
    const g = fakeOctokit({ refs: { 'heads/main': 'm' } });
    g.addCommit('m', {});
    await expect(g.client.commitFiles(REPO, payload('branch'))).rejects.toThrow();
    expect(g.names('createCommit')).toHaveLength(0);
  });

  it('an empty file goes in through createBlob; a non-empty file is sent inline', async () => {
    const g = fakeOctokit({ refs: { 'heads/main': 'm' } });
    g.addCommit('m', {});
    await g.client.commitFiles(
      REPO,
      payload('base', [
        { path: '.devdigest/memory.jsonl', contents: '' },
        { path: 'b.txt', contents: 'text' },
      ]),
    );

    expect(g.names('createBlob')).toHaveLength(1);
    const entries = g.names('createTree')[0]!.args.tree as Array<Record<string, unknown>>;
    expect(entries.find((e) => e.path === '.devdigest/memory.jsonl')).toMatchObject({ sha: 'blob:' });
    expect(entries.find((e) => e.path === '.devdigest/memory.jsonl')).not.toHaveProperty('content');
    expect(entries.find((e) => e.path === 'b.txt')).toMatchObject({ content: 'text' });
  });
});

describe('OctokitGitHubClient.getDefaultBranch', () => {
  it('returns the branch GitHub reports', async () => {
    const g = fakeOctokit({ refs: {}, defaultBranch: 'develop' });
    expect(await g.client.getDefaultBranch(REPO)).toBe('develop');
  });
});
