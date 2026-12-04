import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderProjectContextBlock } from '@devdigest/reviewer-core';
import { TraceSpecRead, TraceSpecSkipped } from '@devdigest/shared';
import { FsCloneFiles } from '../src/adapters/clone-files/index.js';
import { fitBudget } from '../src/modules/context/helpers.js';
import { ContextService } from '../src/modules/context/service.js';

/**
 * Plan 008 H5, H25 (+ AC-36, AC-38, AC-39, AC-40, U-4 at unit level): the budget gate and the
 * run's document read over a real temp-dir clone. No DB, no Docker, no GitHub, no git.
 * Spec: specs/2026-12-03-project-context.md.
 *
 * The repository lookup is the only mocked boundary (the listing needs it; `forRun` does not).
 */
const REPO_ID = '11111111-1111-4111-8111-111111111111';
const repoState: { clonePath: string | null } = { clonePath: null };
vi.mock('../src/modules/context/repository.js', () => ({
  ContextRepository: class {
    async getRepoClone(_w: string, id: string) {
      return { id, clonePath: repoState.clonePath };
    }
  },
}));

// `TOKn` in a block's text = n tokens; otherwise one token per character of the block
const stubTokenizer = {
  count: (s: string) => {
    const m = /TOK(\d+)/.exec(s);
    return m ? Number(m[1]) : s.length;
  },
};

/** Tokens of the block a run sends for a document: AC-7, under the stub tokenizer. */
const blockTokens = (p: string, text: string) => stubTokenizer.count(renderProjectContextBlock({ path: p, text }));

describe('H5 AC-40 — fitBudget', () => {
  const doc = (id: string, tokens: number) => ({ id, tokens });

  it('budget 100 vs 60 / 50 / 30 → first and third sent, second over budget', () => {
    const [a, b, c] = [doc('a', 60), doc('b', 50), doc('c', 30)];
    const { kept, overBudget } = fitBudget([a, b, c], 100);
    expect(kept).toEqual([a, c]);
    expect(overBudget).toEqual([b]);
  });

  it('a document is added only while the sum so far plus its own stays at or below the budget', () => {
    const exact = fitBudget([doc('a', 60), doc('b', 40)], 100);
    expect(exact.kept.map((d) => d.id)).toEqual(['a', 'b']); // 100 ≤ 100
    const over = fitBudget([doc('a', 60), doc('b', 41)], 100);
    expect(over.kept.map((d) => d.id)).toEqual(['a']); // 101 > 100
    expect(over.overBudget.map((d) => d.id)).toEqual(['b']);
  });

  it('EC-6: one document larger than the whole budget is skipped whole and the next is tried', () => {
    const { kept, overBudget } = fitBudget([doc('huge', 500), doc('small', 10)], 100);
    expect(overBudget.map((d) => d.id)).toEqual(['huge']);
    expect(kept.map((d) => d.id)).toEqual(['small']);
  });

  it('EC-5: tokens of skipped documents are not charged to the budget', () => {
    // b is skipped (60 + 50 > 100); d still fits after a and c (60 + 30 + 10 = 100)
    const { kept, overBudget } = fitBudget([doc('a', 60), doc('b', 50), doc('c', 30), doc('d', 10)], 100);
    expect(kept.map((d) => d.id)).toEqual(['a', 'c', 'd']);
    expect(overBudget.map((d) => d.id)).toEqual(['b']);
  });

  it('H25 EC-15: an empty document is charged the tokens of its wrapper block — sent at an exact fit, `over_budget` one token below', () => {
    const e = blockTokens('docs/empty.md', '');
    expect(e).toBeGreaterThan(0);
    const fits = fitBudget([doc('a', 100), doc('empty', e)], 100 + e);
    expect(fits.kept.map((d) => d.id)).toEqual(['a', 'empty']);
    expect(fits.overBudget).toEqual([]);
    const below = fitBudget([doc('a', 100), doc('empty', e)], 100 + e - 1);
    expect(below.kept.map((d) => d.id)).toEqual(['a']);
    expect(below.overBudget.map((d) => d.id)).toEqual(['empty']);
  });

  it('keeps input order in both lists and returns the same objects', () => {
    const items = [doc('1', 5), doc('2', 90), doc('3', 20), doc('4', 3), doc('5', 50)];
    const { kept, overBudget } = fitBudget(items, 30);
    expect(kept).toEqual([items[0], items[2], items[3]]);
    expect(kept[0]).toBe(items[0]);
    expect(overBudget).toEqual([items[1], items[4]]);
    expect(overBudget[0]).toBe(items[1]);
  });

  it('no documents → nothing kept, nothing dropped', () => {
    expect(fitBudget([], 100)).toEqual({ kept: [], overBudget: [] });
  });
});

describe('forRun — what a run reads from the clone (AC-36, AC-38, AC-39, AC-40, U-4)', () => {
  const MAX = Number.MAX_SAFE_INTEGER;
  let tmp: string;
  let outside: string;
  let counts: { read: number; github: number; git: number };

  /** A text whose block counts exactly `n` tokens under the stub tokenizer below. */
  const tok = (n: number) => `TOK${n} body`;

  function put(rel: string, content: string | Buffer) {
    const full = path.join(tmp, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }

  function makeService(budget: number = MAX) {
    const real = new FsCloneFiles();
    const deps = {
      db: {},
      config: { contextRoots: [], contextBudgetTokens: budget },
      cloneFiles: {
        list: real.list.bind(real),
        stat: real.stat.bind(real),
        readText: (...a: Parameters<FsCloneFiles['readText']>) => {
          counts.read++;
          return real.readText(...a);
        },
      },
      tokenizer: stubTokenizer,
      agentsRepo: { contextDocUsage: async () => [], enabledSkillLinksInWorkspace: async () => [] },
      skillsRepo: { activeContextDocs: async () => [] },
      repoIntel: { getIndexState: async () => ({ updatedAt: new Date() }) },
      get github(): never {
        counts.github++;
        throw new Error('github touched');
      },
      get git(): never {
        counts.git++;
        throw new Error('git touched');
      },
    };
    return new ContextService(deps as never);
  }

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-run-'));
    outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-run-out-'));
    counts = { read: 0, github: 0, git: 0 };
    repoState.clonePath = tmp;
  });
  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it('AC-36: documents come back in LIST order (not path order) with the clone text, one entry each in read', async () => {
    put('specs/a.md', '# A\nalpha');
    put('docs/b.md', '# B\nbeta');
    put('pkg/INSIGHTS.md', '# I');
    put('adr/0001-x.md', '# X');
    const list = ['docs/b.md', 'specs/a.md', 'pkg/INSIGHTS.md', 'adr/0001-x.md'];
    const run = await makeService().forRun(tmp, list);

    expect(run.docs).toEqual([
      { path: 'docs/b.md', text: '# B\nbeta' },
      { path: 'specs/a.md', text: '# A\nalpha' },
      { path: 'pkg/INSIGHTS.md', text: '# I' },
      { path: 'adr/0001-x.md', text: '# X' },
    ]);
    // C-9: path, type (AC-6), tokens of the block as sent, via — and nothing else
    expect(run.read.map((r) => r.path)).toEqual(list);
    expect(run.read.map((r) => r.type)).toEqual(['docs', 'specs', 'insights', 'other']);
    for (const r of run.read) {
      expect(Object.keys(r).sort()).toEqual(['path', 'tokens', 'type', 'via']);
      expect(r.via).toBe('agent');
      expect(() => TraceSpecRead.parse(r)).not.toThrow();
    }
    for (const [i, r] of run.read.entries()) {
      const d = run.docs[i]!;
      expect(r.tokens).toBe(renderProjectContextBlock(d).length); // stub: 1 token per char of the block
    }
    expect(run.skipped).toEqual([]);
  });

  it('AC-36 / U-4: only the clone is read — no git, no GitHub, one read per path', async () => {
    put('docs/a.md', 'a');
    put('docs/b.md', 'b');
    await makeService().forRun(tmp, ['docs/a.md', 'docs/b.md']);
    expect(counts).toEqual({ read: 2, github: 0, git: 0 });
  });

  it('AC-38: a path that is not in the clone is skipped as `missing`, the others go on', async () => {
    put('docs/ok.md', 'ok');
    const run = await makeService().forRun(tmp, ['docs/gone.md', 'docs/ok.md']);
    expect(run.docs.map((d) => d.path)).toEqual(['docs/ok.md']);
    expect(run.read.map((r) => r.path)).toEqual(['docs/ok.md']);
    expect(run.skipped).toEqual([{ path: 'docs/gone.md', reason: 'missing' }]);
  });

  it('AC-38 / EC-2: no clone path → every path is `missing`, in list order, nothing read', async () => {
    const run = await makeService().forRun(null, ['docs/b.md', 'specs/a.md']);
    expect(run.docs).toEqual([]);
    expect(run.read).toEqual([]);
    expect(run.skipped).toEqual([
      { path: 'docs/b.md', reason: 'missing' },
      { path: 'specs/a.md', reason: 'missing' },
    ]);
    expect(counts.read).toBe(0);
  });

  it('AC-38 / EC-2: a clone folder that is gone from the disk → `missing`', async () => {
    const run = await makeService().forRun(path.join(tmp, 'nope'), ['docs/a.md']);
    expect(run.skipped).toEqual([{ path: 'docs/a.md', reason: 'missing' }]);
    expect(run.docs).toEqual([]);
  });

  it('AC-39 / EC-7: non-UTF-8 and a non-regular file → `unreadable`; over 2 MiB → `too_large`; none of their text is sent', async () => {
    put('docs/ok.md', 'fine');
    put('docs/binary.md', Buffer.from([0xff, 0xfe, 0xfd, 0x80, 0x41, 0x42]));
    put('docs/big.md', `BIGTEXT-MARKER${'a'.repeat(3 * 1024 * 1024)}`);
    fs.mkdirSync(path.join(tmp, 'docs', 'folder.md'), { recursive: true });

    const run = await makeService().forRun(tmp, ['docs/binary.md', 'docs/big.md', 'docs/folder.md', 'docs/ok.md']);
    expect(run.skipped).toEqual([
      { path: 'docs/binary.md', reason: 'unreadable' },
      { path: 'docs/big.md', reason: 'too_large' },
      { path: 'docs/folder.md', reason: 'unreadable' },
    ]);
    expect(run.docs).toEqual([{ path: 'docs/ok.md', text: 'fine' }]);
    expect(JSON.stringify(run)).not.toContain('BIGTEXT-MARKER');
    for (const s of run.skipped) expect(() => TraceSpecSkipped.parse(s)).not.toThrow();
  });

  it('AC-39: exactly 2 MiB is read, 2 MiB + 1 byte is `too_large`', async () => {
    put('docs/edge.md', 'a'.repeat(2 * 1024 * 1024));
    put('docs/over.md', 'a'.repeat(2 * 1024 * 1024 + 1));
    const run = await makeService().forRun(tmp, ['docs/edge.md', 'docs/over.md']);
    expect(run.docs.map((d) => d.path)).toEqual(['docs/edge.md']);
    expect(run.skipped).toEqual([{ path: 'docs/over.md', reason: 'too_large' }]);
  });

  it('AC-39 / EC-8 / U-4: a link that leaves the clone → `unreadable`, the outside text is not sent', async () => {
    fs.writeFileSync(path.join(outside, 'secret.md'), 'OUTSIDE-SECRET-MARKER');
    fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
    // a file link needs symlink rights on Windows; a directory junction does not
    let attached: string | null = null;
    try {
      fs.symlinkSync(path.join(outside, 'secret.md'), path.join(tmp, 'docs', 'link.md'));
      attached = 'docs/link.md';
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
      try {
        fs.symlinkSync(outside, path.join(tmp, 'docs', 'out'), 'junction');
        attached = 'docs/out/secret.md';
      } catch (e2) {
        if ((e2 as NodeJS.ErrnoException).code !== 'EPERM') throw e2;
      }
    }
    if (attached === null) return; // no link of any kind on this machine
    const run = await makeService().forRun(tmp, [attached]);
    expect(run.skipped).toEqual([{ path: attached, reason: 'unreadable' }]);
    expect(run.docs).toEqual([]);
    expect(JSON.stringify(run)).not.toContain('OUTSIDE-SECRET-MARKER');
  });

  it('AC-40: budget 100, documents of 60 / 50 / 30 tokens → first and third sent, second `over_budget`', async () => {
    put('docs/a.md', tok(60));
    put('docs/b.md', tok(50));
    put('docs/c.md', tok(30));
    const run = await makeService(100).forRun(tmp, ['docs/a.md', 'docs/b.md', 'docs/c.md']);
    expect(run.read.map((r) => [r.path, r.tokens])).toEqual([
      ['docs/a.md', 60],
      ['docs/c.md', 30],
    ]);
    expect(run.docs.map((d) => d.path)).toEqual(['docs/a.md', 'docs/c.md']);
    expect(run.skipped).toEqual([{ path: 'docs/b.md', reason: 'over_budget' }]);
    // NFR-1: the sum of what is sent stays within the budget
    expect(run.read.reduce((n, r) => n + r.tokens, 0)).toBeLessThanOrEqual(100);
  });

  it('AC-40 / EC-6: a document larger than the whole budget is skipped whole; the next one is tried', async () => {
    put('docs/huge.md', tok(500));
    put('docs/small.md', tok(10));
    const run = await makeService(100).forRun(tmp, ['docs/huge.md', 'docs/small.md']);
    expect(run.skipped).toEqual([{ path: 'docs/huge.md', reason: 'over_budget' }]);
    expect(run.docs.map((d) => d.path)).toEqual(['docs/small.md']);
  });

  it('skipped entries keep LIST order across reasons; a read failure does not use up the budget', async () => {
    put('docs/a.md', tok(60));
    put('docs/b.md', tok(50));
    put('docs/c.md', tok(40));
    put('docs/bin.md', Buffer.from([0xff, 0xfe]));
    const run = await makeService(100).forRun(tmp, ['docs/a.md', 'docs/gone.md', 'docs/b.md', 'docs/bin.md', 'docs/c.md']);
    expect(run.skipped).toEqual([
      { path: 'docs/gone.md', reason: 'missing' },
      { path: 'docs/b.md', reason: 'over_budget' },
      { path: 'docs/bin.md', reason: 'unreadable' },
    ]);
    expect(run.docs.map((d) => d.path)).toEqual(['docs/a.md', 'docs/c.md']); // 60 + 40 = 100 ≤ 100
  });

  it('H25 AC-7 / AC-36 / EC-15: a 0-byte document counts the tokens of its empty wrapper block (> 0) — the same number in the listing, its total and the run read', async () => {
    put('docs/empty.md', '');
    const e = blockTokens('docs/empty.md', '');
    expect(e).toBeGreaterThan(0); // no special case: the wrapper alone has tokens

    const listing = await makeService().listing('w', REPO_ID);
    expect(listing.documents.map((d) => [d.path, d.size_bytes, d.tokens])).toEqual([['docs/empty.md', 0, e]]);
    expect(listing.total_tokens).toBe(e);

    const run = await makeService().forRun(tmp, ['docs/empty.md']);
    expect(run.docs).toEqual([{ path: 'docs/empty.md', text: '' }]); // still sent, as an empty block
    expect(run.read).toEqual([{ path: 'docs/empty.md', type: 'docs', tokens: e, via: 'agent' }]);
    expect(run.skipped).toEqual([]);
  });

  it('H25 EC-15: with a budget that holds it the empty document is sent after a full one; fitBudget, forRun and the listing agree', async () => {
    put('docs/full.md', tok(100));
    put('docs/empty.md', '');
    const e = blockTokens('docs/empty.md', '');
    const budget = 100 + e; // exact fit

    const run = await makeService(budget).forRun(tmp, ['docs/full.md', 'docs/empty.md']);
    expect(run.docs).toEqual([
      { path: 'docs/full.md', text: tok(100) },
      { path: 'docs/empty.md', text: '' },
    ]);
    expect(run.read.map((r) => [r.path, r.tokens])).toEqual([
      ['docs/full.md', 100],
      ['docs/empty.md', e],
    ]);
    expect(run.skipped).toEqual([]);
    expect(run.read.reduce((n, r) => n + r.tokens, 0)).toBeLessThanOrEqual(budget); // NFR-1

    // the listing's per-document tokens are the ones forRun reads, and fitBudget gives the same split
    const listing = await makeService().listing('w', REPO_ID);
    const tokensByPath = new Map(listing.documents.map((d) => [d.path, d.tokens]));
    expect(run.read.map((r) => [r.path, tokensByPath.get(r.path)])).toEqual(run.read.map((r) => [r.path, r.tokens]));
    const items = run.read.map((r) => ({ id: r.path, tokens: tokensByPath.get(r.path)! }));
    expect(fitBudget(items, budget).overBudget).toEqual([]);
  });

  it('H25 EC-15 / AC-40: a budget one token below the empty block\'s tokens → the empty document is skipped `over_budget`', async () => {
    put('docs/full.md', tok(100));
    put('docs/empty.md', '');
    const e = blockTokens('docs/empty.md', '');

    // alone: e - 1 skips it, e sends it
    const below = await makeService(e - 1).forRun(tmp, ['docs/empty.md']);
    expect(below).toEqual({ docs: [], read: [], skipped: [{ path: 'docs/empty.md', reason: 'over_budget' }] });
    const exact = await makeService(e).forRun(tmp, ['docs/empty.md']);
    expect(exact.docs).toEqual([{ path: 'docs/empty.md', text: '' }]);
    expect(exact.skipped).toEqual([]);

    // after a document that fills the budget: it is no longer free (it was before EC-15 was fixed)
    const full = await makeService(100).forRun(tmp, ['docs/full.md', 'docs/empty.md']);
    expect(full.docs).toEqual([{ path: 'docs/full.md', text: tok(100) }]);
    expect(full.read.map((r) => [r.path, r.tokens])).toEqual([['docs/full.md', 100]]);
    expect(full.skipped).toEqual([{ path: 'docs/empty.md', reason: 'over_budget' }]);
  });

  it('an empty list → nothing read, nothing recorded', async () => {
    const run = await makeService().forRun(tmp, []);
    expect(run).toEqual({ docs: [], read: [], skipped: [] });
    expect(counts.read).toBe(0);
  });
});
