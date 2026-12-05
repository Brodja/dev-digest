import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderProjectContextBlock } from '@devdigest/reviewer-core';
import {
  ContextDocument,
  ContextDocumentContent,
  ContextListing,
  ContextUsedBy,
} from '@devdigest/shared';
import { FsCloneFiles, toPosixRelative } from '../src/adapters/clone-files/index.js';
import { NotFoundError } from '../src/platform/errors.js';
import { loadConfig } from '../src/platform/config.js';
import { compileGlob, docTypeOf, resolveRoots } from '../src/modules/context/helpers.js';
import { DEFAULT_ROOTS } from '../src/modules/context/constants.js';

/**
 * Project Context service over a real temp-dir clone (no DB, no Docker): the repository
 * lookup is the only mocked boundary. Spec: specs/2026-12-03-project-context.md.
 */
const REPO_ID = '11111111-1111-4111-8111-111111111111';
const state: { clonePath: string | null; missing: boolean } = { clonePath: null, missing: false };
vi.mock('../src/modules/context/repository.js', () => ({
  ContextRepository: class {
    async getRepoClone(_w: string, id: string) {
      return state.missing ? undefined : { id, clonePath: state.clonePath };
    }
  },
}));

import { ContextService } from '../src/modules/context/service.js';

let tmp: string;
let calls: { github: number; git: number; read: number };

function put(rel: string, content: string | Buffer = '# x\n') {
  const full = path.join(tmp, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function makeService(contextRoots: string[] = []) {
  const real = new FsCloneFiles();
  const cloneFiles = {
    list: real.list.bind(real),
    stat: real.stat.bind(real),
    readText: (...a: Parameters<FsCloneFiles['readText']>) => {
      calls.read++;
      return real.readText(...a);
    },
  };
  const container = {
    db: {},
    agentsRepo: { contextDocUsage: async () => [], enabledSkillLinksInWorkspace: async () => [] },
    skillsRepo: { activeContextDocs: async () => [] },
    config: { contextRoots },
    cloneFiles,
    tokenizer: { count: (s: string) => s.length },
    repoIntel: { getIndexState: async () => ({ updatedAt: new Date('2026-12-01T10:00:00Z') }) },
    get github(): never {
      calls.github++;
      throw new Error('github touched');
    },
    get git(): never {
      calls.git++;
      throw new Error('git touched');
    },
  };
  return new ContextService(container as never);
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-'));
  state.clonePath = tmp;
  state.missing = false;
  calls = { github: 0, git: 0, read: 0 };
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const paths = (l: { documents: { path: string }[] }) => l.documents.map((d) => d.path);

describe('AC-1 / C-1 / C-2 listing', () => {
  beforeEach(() => {
    for (const p of ['specs/a.md', 'docs/guide/b.md', 'x/insights/c.md', 'pkg/INSIGHTS.md', 'README.md', 'specs/notes.txt']) put(p);
  });

  it('lists exactly the files under a discovery root', async () => {
    const l = await makeService().listing('w', REPO_ID);
    expect(paths(l)).toEqual(['docs/guide/b.md', 'pkg/INSIGHTS.md', 'specs/a.md', 'x/insights/c.md']);
  });

  it('C-1: top-level fields match the table, field by field', async () => {
    const l = await makeService().listing('w', REPO_ID);
    expect(Object.keys(l).sort()).toEqual(
      ['clone_available', 'documents', 'repo_id', 'roots', 'synced_at', 'total_files', 'total_tokens', 'truncated'],
    );
    expect(() => ContextListing.parse(l)).not.toThrow();
    expect(l.repo_id).toBe(REPO_ID);
    expect(l.clone_available).toBe(true);
    expect(l.synced_at).toBe('2026-12-01T10:00:00.000Z');
    expect(l.total_files).toBe(4);
    expect(l.truncated).toBe(false);
    expect(l.total_tokens).toBe(l.documents.reduce((n, d) => n + d.tokens, 0));
  });

  it('C-2: a document has path/type/tokens/size_bytes/used_by (empty in P1)', async () => {
    const l = await makeService().listing('w', REPO_ID);
    const d = l.documents.find((x) => x.path === 'specs/a.md')!;
    expect(Object.keys(d).sort()).toEqual(['path', 'size_bytes', 'tokens', 'type', 'used_by']);
    expect(() => ContextDocument.parse(d)).not.toThrow();
    expect(d.type).toBe('specs');
    expect(d.size_bytes).toBe(4);
    expect(d.used_by).toEqual([]);
    expect(Number.isInteger(d.tokens)).toBe(true);
  });
});

describe('AC-2 discovery roots', () => {
  it('unset → the two default globs, echoed', async () => {
    put('adr/0001-x.md');
    const l = await makeService([]).listing('w', REPO_ID);
    expect(l.roots).toEqual(['**/{specs,docs,insights}/**/*.md', '**/INSIGHTS.md']);
    expect(resolveRoots([])).toEqual([...DEFAULT_ROOTS]);
    expect(l.documents).toEqual([]);
  });

  it('set to adr/**/*.md → only that glob, echoed; type other (AC-6, EC-22)', async () => {
    put('adr/0001-x.md');
    put('specs/a.md');
    const l = await makeService(['adr/**/*.md']).listing('w', REPO_ID);
    expect(l.roots).toEqual(['adr/**/*.md']);
    expect(l.documents.map((d) => [d.path, d.type])).toEqual([['adr/0001-x.md', 'other']]);
  });

  it('CONTEXT_DISCOVERY_ROOTS env is split on ";" by loadConfig', () => {
    const cfg = loadConfig({ NODE_ENV: 'test', CONTEXT_DISCOVERY_ROOTS: 'adr/**/*.md; notes/*.md ' } as NodeJS.ProcessEnv);
    expect(cfg.contextRoots).toEqual(['adr/**/*.md', 'notes/*.md']);
    expect(loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv).contextRoots).toEqual([]);
  });
});

describe('H26 compileGlob', () => {
  const m = (g: string, p: string) => compileGlob(g).test(p);
  it('deep ** and optional leading segments', () => {
    expect(m('**/{specs,docs}/**/*.md', 'a/b/c/docs/d/e/f.md')).toBe(true);
    expect(m('**/{specs,docs}/**/*.md', 'specs/f.md')).toBe(true);
    expect(m('**/{specs,docs}/**/*.md', 'other/f.md')).toBe(false);
    expect(m('**/INSIGHTS.md', 'INSIGHTS.md')).toBe(true);
    expect(m('**/INSIGHTS.md', 'a/b/INSIGHTS.md')).toBe(true);
    expect(m('**/INSIGHTS.md', 'a/XINSIGHTS.md')).toBe(false);
  });
  it('single * stays within a segment; ? is one non-slash char', () => {
    expect(m('adr/*.md', 'adr/x.md')).toBe(true);
    expect(m('adr/*.md', 'adr/sub/x.md')).toBe(false);
    expect(m('a?.md', 'ab.md')).toBe(true);
    expect(m('a?.md', 'a/.md')).toBe(false);
    expect(m('a?.md', 'abc.md')).toBe(false);
  });
  it('dots are literal, dot folders match', () => {
    expect(m('**/docs/*.md', '.devdigest/docs/x.md')).toBe(true);
    expect(m('a.md', 'aXmd')).toBe(false);
  });
  it('backslash paths do not match (paths are normalised before matching)', () => {
    expect(m('**/docs/**/*.md', 'a\\docs\\x.md')).toBe(false);
  });
});

describe('AC-3 skipped folders', () => {
  it('drops node_modules and .git segments at any depth, keeps other dot-folders', async () => {
    put('node_modules/x/docs/a.md');
    put('a/.git/docs/b.md');
    put('.devdigest/specs/c.md');
    const l = await makeService().listing('w', REPO_ID);
    expect(paths(l)).toEqual(['.devdigest/specs/c.md']);
  });
});

describe('AC-4 unreadable files', () => {
  it('leaves out non-UTF-8, over 2 MiB, symlink escaping the clone; keeps the neighbour', async () => {
    put('docs/ok.md', 'fine');
    put('docs/binary.md', Buffer.from([0xff, 0xfe, 0xfd, 0x80]));
    put('docs/big.md', Buffer.alloc(3 * 1024 * 1024, 'a'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-out-'));
    fs.writeFileSync(path.join(outside, 'secret.md'), 'secret');
    let linked = true;
    try {
      fs.symlinkSync(path.join(outside, 'secret.md'), path.join(tmp, 'docs', 'link.md'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
      linked = false; // Windows without symlink privilege: the other cases still run
    }
    try {
      const l = await makeService().listing('w', REPO_ID);
      expect(paths(l)).toEqual(['docs/ok.md']);
      if (linked) expect(paths(l)).not.toContain('docs/link.md');
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('AC-4 total_files (C-1: matching files found)', () => {
  it('does not count a non-UTF-8 file that the listing leaves out', async () => {
    put('docs/ok.md', 'fine');
    put('docs/binary.md', Buffer.from([0xff, 0xfe, 0xfd, 0x80]));
    const l = await makeService().listing('w', REPO_ID);
    expect(l.documents).toHaveLength(1);
    expect(l.total_files).toBe(1);
  });
});

describe('AC-5 posix paths', () => {
  it('converts Windows separators to /', () => {
    expect(toPosixRelative('C:\\repo', 'C:\\repo\\docs\\guide\\b.md', path.win32)).toBe('docs/guide/b.md');
  });
});

describe('AC-6 document type', () => {
  it.each([
    ['docs/specs/x.md', 'specs'],
    ['specs/docs/y.md', 'docs'],
    ['server/INSIGHTS.md', 'insights'],
    ['adr/0001-x.md', 'other'],
    ['a/insights/z.md', 'insights'],
  ])('%s → %s', (p, type) => {
    expect(docTypeOf(p)).toBe(type);
  });
});

describe('AC-7 tokens', () => {
  it('equal the tokenizer count of the rendered review block', async () => {
    const text = '# Title\n\nSome <b>body</b> text ünï\n';
    put('docs/t.md', text);
    const l = await makeService().listing('w', REPO_ID);
    const expected = renderProjectContextBlock({ path: 'docs/t.md', text }).length;
    expect(l.documents[0]!.tokens).toBe(expected);
    expect(expected).toBeGreaterThan(text.length);
    const d = await makeService().document('w', REPO_ID, 'docs/t.md');
    expect(d.tokens).toBe(expected);
  });

  it('H25 EC-15: a 0-byte document counts the tokens of its empty block (> 0), in the listing, its total and the document read', async () => {
    put('docs/empty.md', '');
    const expected = renderProjectContextBlock({ path: 'docs/empty.md', text: '' }).length; // stub: 1 token per char
    expect(expected).toBeGreaterThan(0);
    const l = await makeService().listing('w', REPO_ID);
    expect(l.documents.map((d) => [d.path, d.size_bytes, d.tokens])).toEqual([['docs/empty.md', 0, expected]]);
    expect(l.total_tokens).toBe(expected);
    const d = await makeService().document('w', REPO_ID, 'docs/empty.md');
    expect(d.tokens).toBe(expected);
    expect(d.content).toBe('');
  });
});

describe('AC-8 / EC-14 cap at 500', () => {
  it('501 files → first 500 by path, truncated, total_files 501, only 500 read', async () => {
    for (let i = 0; i <= 500; i++) put(`specs/f${String(i).padStart(3, '0')}.md`, 'x');
    const l = await makeService().listing('w', REPO_ID);
    expect(l.documents).toHaveLength(500);
    expect(l.truncated).toBe(true);
    expect(l.total_files).toBe(501);
    expect(paths(l)[0]).toBe('specs/f000.md');
    expect(paths(l)).not.toContain('specs/f500.md');
    expect(calls.read).toBe(500);
  });
});

describe('AC-12 refresh reads the clone again, no GitHub/git', () => {
  it('a file added after the first listing shows in the second', async () => {
    put('docs/a.md');
    const svc = makeService();
    expect(paths(await svc.listing('w', REPO_ID))).toEqual(['docs/a.md']);
    put('docs/new.md');
    expect(paths(await svc.listing('w', REPO_ID))).toEqual(['docs/a.md', 'docs/new.md']);
    expect(calls.github).toBe(0);
    expect(calls.git).toBe(0);
  });
});

describe('AC-13 / EC-2 / EC-17 no clone', () => {
  it('null clone path → clone_available false, empty list', async () => {
    state.clonePath = null;
    const l = await makeService().listing('w', REPO_ID);
    expect(l.clone_available).toBe(false);
    expect(l.documents).toEqual([]);
    expect(l.total_files).toBe(0);
  });
  it('clone folder gone → clone_available false', async () => {
    state.clonePath = path.join(tmp, 'nope');
    expect((await makeService().listing('w', REPO_ID)).clone_available).toBe(false);
  });
  it('unknown repo → NotFoundError (404)', async () => {
    state.missing = true;
    await expect(makeService().listing('w', REPO_ID)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('AC-17 / EC-20 / C-4 document content', () => {
  it('C-4 fields match, field by field', async () => {
    put('specs/a.md', '# Hello\n');
    const d = await makeService().document('w', REPO_ID, 'specs/a.md');
    expect(Object.keys(d).sort()).toEqual(['content', 'path', 'tokens', 'type']);
    expect(() => ContextDocumentContent.parse(d)).not.toThrow();
    expect(d).toMatchObject({ path: 'specs/a.md', type: 'specs', content: '# Hello\n' });
  });
  it('deleted file → 404 NotFoundError', async () => {
    put('specs/a.md');
    const svc = makeService();
    fs.rmSync(path.join(tmp, 'specs', 'a.md'));
    const err = await svc.document('w', REPO_ID, 'specs/a.md').catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundError);
    expect((err as NotFoundError).statusCode).toBe(404);
  });
  it('a path outside the roots or in node_modules → 404', async () => {
    put('README.md');
    put('node_modules/p/docs/a.md');
    await expect(makeService().document('w', REPO_ID, 'README.md')).rejects.toBeInstanceOf(NotFoundError);
    await expect(makeService().document('w', REPO_ID, 'node_modules/p/docs/a.md')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('C-3 UsedBy schema', () => {
  const ok = { agent_id: '22222222-2222-4222-8222-222222222222', agent_name: 'Sec', via: 'skill:x' };
  it('accepts the table shape', () => {
    expect(ContextUsedBy.parse(ok)).toEqual(ok);
  });
  it.each(['agent_id', 'agent_name', 'via'])('requires %s', (k) => {
    const { [k]: _omit, ...rest } = ok as Record<string, string>;
    expect(ContextUsedBy.safeParse(rest).success).toBe(false);
  });
  it('agent_id must be a uuid', () => {
    expect(ContextUsedBy.safeParse({ ...ok, agent_id: 'nope' }).success).toBe(false);
  });
});

describe('NFR-5 performance', () => {
  it('500 documents of 4 KB list within 3 s', async () => {
    const body = 'a'.repeat(4096);
    for (let i = 0; i < 500; i++) put(`docs/d${String(i).padStart(3, '0')}.md`, body);
    const t0 = Date.now();
    const l = await makeService().listing('w', REPO_ID);
    const ms = Date.now() - t0;
    expect(l.documents).toHaveLength(500);
    expect(ms).toBeLessThan(3000);
  });
});

describe('AC-14 pathsOfEnabledAgents: agents by name then id, each path once', () => {
  /** A service whose agent repository lists `agents` and gives each its own paths (no skills, no clone). */
  function pathsService(agents: { id: string; name: string }[], own: Record<string, string[]>) {
    return new ContextService({
      db: {},
      config: { contextRoots: [] },
      cloneFiles: {},
      tokenizer: { count: (s: string) => s.length },
      agentsRepo: {
        contextDocUsage: async () => [],
        enabledSkillLinksInWorkspace: async () => [],
        listEnabled: async () => agents,
        contextPaths: async (id: string) => own[id] ?? [],
      },
      skillsRepo: { activeContextDocs: async () => [] },
      repoIntel: { getIndexState: async () => ({ updatedAt: new Date('2026-12-01T10:00:00Z') }) },
    } as never);
  }

  it('agents are taken by name, ties by agent id', async () => {
    const agents = [
      { id: 'b-2', name: 'Same' },
      { id: 'a-1', name: 'Zed' },
      { id: 'a-9', name: 'Alpha' },
      { id: 'b-1', name: 'Same' },
    ];
    const own = Object.fromEntries(agents.map((a) => [a.id, [`${a.id}.md`]]));
    expect(await pathsService(agents, own).pathsOfEnabledAgents('w')).toEqual([
      'a-9.md',
      'b-1.md',
      'b-2.md',
      'a-1.md',
    ]);
  });

  it('each path once: the first occurrence wins and the order of the lists is kept', async () => {
    const agents = ['A', 'B', 'C', 'D'].map((name) => ({ id: name.toLowerCase(), name }));
    const own = { a: ['a.md', 'shared.md'], b: ['shared.md', 'b.md'], c: [], d: ['a.md', 'c.md'] };
    expect(await pathsService(agents, own).pathsOfEnabledAgents('w')).toEqual([
      'a.md',
      'shared.md',
      'b.md',
      'c.md',
    ]);
  });

  it('no enabled agent: an empty list', async () => {
    expect(await pathsService([], {}).pathsOfEnabledAgents('w')).toEqual([]);
  });
});
