import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROJECT_CONTEXT_RULE, renderProjectContextBlock } from '@devdigest/reviewer-core';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { intentMocks } from './setup/intent-mocks.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { TiktokenTokenizer } from '../src/adapters/tokenizer/index.js';
import type {
  ChatMessage,
  ContextListing,
  Review,
  RunTrace,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

/**
 * Project Context in a review run (specs/2026-12-03-project-context.md, Plan 008):
 * AC-22, AC-29, AC-36…AC-40, AC-44…AC-46, AC-49, NFR-1, NFR-4, C-9…C-11, U-4, U-6.
 * A stub LLM captures the messages; the clone is a real temp dir; the DB is a real Postgres.
 */

// Two files, so a map-reduce run makes two model calls. api/handler.ts adds a direct db/ import
// on new-side line 1 (the AC-49 fixture).
const DIFF = [
  'diff --git a/api/handler.ts b/api/handler.ts',
  '--- a/api/handler.ts',
  '+++ b/api/handler.ts',
  '@@ -1,2 +1,3 @@',
  "+import { db } from '../db/client';",
  ' import { json } from "./json";',
  ' export const handler = () => json({});',
  'diff --git a/src/server.ts b/src/server.ts',
  '--- a/src/server.ts',
  '+++ b/src/server.ts',
  '@@ -1,2 +1,3 @@',
  ' import x from "x";',
  '+console.log(1);',
  ' export default x;',
].join('\n');

const CLEAN: Review = { verdict: 'approve', summary: 'ok', score: 100, findings: [] };

const tok = new TiktokenTokenizer();
const blockOf = (p: string, text: string) => renderProjectContextBlock({ path: p, text });
const MiB = 1024 * 1024;

/** A review model that holds every call until `open()` — to save a list while a run is in flight. */
class GatedLLM extends MockLLMProvider {
  private release!: () => void;
  private enter!: () => void;
  private gate: Promise<void>;
  /** Resolves when the first call reaches the model. */
  readonly entered: Promise<void>;

  constructor(structured: unknown) {
    super('openai', { structured });
    this.gate = new Promise<void>((r) => (this.release = r));
    this.entered = new Promise<void>((r) => (this.enter = r));
  }
  open() {
    this.release();
  }
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.enter();
    await this.gate;
    return super.completeStructured(req);
  }
}

d('project context in a review run (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let tmpRoot: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-run-it-'));
  });
  afterAll(async () => {
    await pg?.stop();
    if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  function appWith(llm: MockLLMProvider, opts: { env?: Record<string, string>; gitFiles?: Record<string, string> } = {}) {
    const intent = intentMocks();
    return buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test', ...opts.env } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF, ...(opts.gitFiles ? { files: opts.gitFiles } : {}) }),
        github: intent.github,
        web: intent.web,
        llm: { openrouter: intent.openrouter, openai: llm },
      },
    });
  }
  type App = Awaited<ReturnType<typeof appWith>>;

  /** A clone folder holding `files` (repo-relative path → text or bytes). */
  function makeClone(files: Record<string, string | Buffer>): string {
    const root = fs.mkdtempSync(path.join(tmpRoot, 'clone-'));
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(root, ...rel.split('/'));
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
    return root;
  }

  async function newRepo(clonePath: string | null) {
    const name = `ctx-run-${seq++}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}`, ...(clonePath ? { clonePath } : {}) })
      .returning();
    return repo!;
  }

  let prSeq = 0;
  async function newPr(repoId: string) {
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: 100 + prSeq++,
        title: 'Add handler',
        author: 'dev',
        branch: 'feat/x',
        base: 'main',
        headSha: 'abc123',
        additions: 2,
        deletions: 0,
        filesCount: 2,
        status: 'needs_review',
      })
      .returning();
    return pr!;
  }

  async function newAgent(app: App, strategy: 'single-pass' | 'map-reduce' = 'single-pass') {
    const res = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: {
        name: `Ctx Run Agent ${seq++}`,
        provider: 'openai',
        model: 'gpt-4.1',
        system_prompt: 'You review.',
        strategy,
        repo_intel: false,
      },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; name: string };
  }

  async function attach(app: App, agentId: string, paths: string[]) {
    const res = await app.inject({ method: 'PUT', url: `/agents/${agentId}/context`, payload: { paths } });
    expect(res.statusCode, res.body).toBe(200);
  }

  async function fetchTrace(app: App, runId: string): Promise<RunTrace> {
    let res = await app.inject({ method: 'GET', url: `/runs/${runId}/trace` });
    for (let i = 0; res.statusCode === 404 && i < 200; i++) {
      await new Promise((r) => setTimeout(r, 25));
      res = await app.inject({ method: 'GET', url: `/runs/${runId}/trace` });
    }
    expect(res.statusCode).toBe(200);
    return res.json() as RunTrace;
  }

  /** Start one review, wait for its end, and return the run row, its trace and the new model calls. */
  async function review(app: App, llm: MockLLMProvider, agentId: string, prId: string, expectStatus = 'done') {
    const before = llm.calls.length;
    const res = await app.inject({ method: 'POST', url: `/pulls/${prId}/review`, payload: { agentId } });
    expect(res.statusCode).toBe(200);
    const runId = res.json().runs[0].run_id as string;
    const [run] = await waitForPrRuns(pg.handle.db, prId, { expected: 1 });
    expect(run!.status, run!.error ?? '').toBe(expectStatus);
    const trace = await fetchTrace(app, runId);
    const calls = llm.calls
      .slice(before)
      .filter((c) => c.method === 'completeStructured')
      .map((c) => (c.req as { messages: ChatMessage[] }).messages);
    return { run: run!, runId, trace, calls };
  }

  const userOf = (m: ChatMessage[]) => m[1]!.content;
  const systemOf = (m: ChatMessage[]) => m[0]!.content;
  const contextLines = (trace: RunTrace) => trace.log.filter((l) => l.msg.startsWith('Project context:'));

  it('H1 AC-36 / AC-22: list [b, a] → two blocks in that order with the clone text; a 0-byte file is an empty block; the saved order is the prompt order', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm, { gitFiles: { 'docs/b.md': 'FROM-PR-HEAD-VIA-GIT', 'specs/a.md': 'FROM-PR-HEAD-VIA-GIT' } });
    const clone = makeClone({
      'specs/a.md': '# A\nalpha text from the clone',
      'docs/b.md': '# B\nbeta text from the clone',
      'docs/empty.md': '',
    });
    const agent = await newAgent(app);
    const repo = await newRepo(clone);

    await attach(app, agent.id, ['docs/b.md', 'specs/a.md', 'docs/empty.md']);
    const first = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    const user = userOf(first.calls[0]!);
    const section = user.slice(user.indexOf('## Project context'), user.indexOf('## Diff to review'));

    const bBlock = blockOf('docs/b.md', '# B\nbeta text from the clone');
    const aBlock = blockOf('specs/a.md', '# A\nalpha text from the clone');
    const emptyBlock = '<untrusted source="project-context:docs/empty.md">\n\n</untrusted>';
    expect(section).toBe(`## Project context\n${bBlock}\n\n${aBlock}\n\n${emptyBlock}\n\n`);
    // the clone as last synced is read, never the PR head (EC-23)
    expect(user).not.toContain('FROM-PR-HEAD-VIA-GIT');
    expect(first.trace.specs_read.map((r) => r.path)).toEqual(['docs/b.md', 'specs/a.md', 'docs/empty.md']);

    // AC-22: saving the swapped order changes the order of the blocks in the next run
    await attach(app, agent.id, ['specs/a.md', 'docs/empty.md', 'docs/b.md']);
    const second = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    const user2 = userOf(second.calls[0]!);
    expect(user2.indexOf('project-context:specs/a.md')).toBeLessThan(user2.indexOf('project-context:docs/empty.md'));
    expect(user2.indexOf('project-context:docs/empty.md')).toBeLessThan(user2.indexOf('project-context:docs/b.md'));
    expect(second.trace.specs_read.map((r) => r.path)).toEqual(['specs/a.md', 'docs/empty.md', 'docs/b.md']);
    await app.close();
  });

  it('H2 AC-37 / EC-12: a list saved while the model call is blocked leaves that run unchanged; the next run has it', async () => {
    const llm = new GatedLLM(CLEAN);
    const app = await appWith(llm);
    const clone = makeClone({ 'specs/a.md': 'ALPHA-TEXT', 'docs/b.md': 'BETA-TEXT' });
    const agent = await newAgent(app);
    const repo = await newRepo(clone);
    await attach(app, agent.id, ['specs/a.md']);

    const pr1 = await newPr(repo.id);
    const spy = vi.spyOn(app.container.agentsRepo, 'contextPaths');
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr1.id}/review`, payload: { agentId: agent.id } });
    const runId = res.json().runs[0].run_id as string;
    await Promise.race([llm.entered, new Promise((_, rej) => setTimeout(() => rej(new Error('model never called')), 15_000))]);

    // the run is now blocked inside the model call: save the new list
    await attach(app, agent.id, ['docs/b.md']);
    llm.open();
    const [run] = await waitForPrRuns(pg.handle.db, pr1.id, { expected: 1 });
    expect(run!.status, run!.error ?? '').toBe('done');
    const trace = await fetchTrace(app, runId);
    expect(trace.specs_read.map((r) => r.path)).toEqual(['specs/a.md']);
    expect(trace.prompt_assembly.user).toContain('ALPHA-TEXT');
    expect(trace.prompt_assembly.user).not.toContain('BETA-TEXT');
    expect(spy).toHaveBeenCalledTimes(1); // read once, before the engine
    spy.mockRestore();

    const second = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(second.trace.specs_read.map((r) => r.path)).toEqual(['docs/b.md']);
    expect(userOf(second.calls[0]!)).toContain('BETA-TEXT');
    expect(userOf(second.calls[0]!)).not.toContain('ALPHA-TEXT');
    await app.close();
  });

  it('H3 AC-38 / EC-1: one existing + one missing path → done run, one specs_read, one specs_skipped `missing`', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const agent = await newAgent(app);
    const repo = await newRepo(makeClone({ 'docs/ok.md': 'present' }));
    await attach(app, agent.id, ['docs/gone.md', 'docs/ok.md']);

    const { trace, calls } = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(trace.specs_read).toHaveLength(1);
    expect(trace.specs_read[0]!.path).toBe('docs/ok.md');
    expect(trace.specs_skipped).toEqual([{ path: 'docs/gone.md', reason: 'missing' }]);
    expect(userOf(calls[0]!)).toContain('project-context:docs/ok.md');
    expect(userOf(calls[0]!)).not.toContain('project-context:docs/gone.md');
    await app.close();
  });

  it('H3 AC-38 / EC-2: a repo without a clone, or whose clone folder is gone → done run, every path `missing`, no section and no rule', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const agent = await newAgent(app);
    await attach(app, agent.id, ['docs/a.md', 'specs/b.md']);

    for (const clone of [null, path.join(tmpRoot, 'no-such-clone')]) {
      const repo = await newRepo(clone);
      const { trace, calls } = await review(app, llm, agent.id, (await newPr(repo.id)).id);
      expect(trace.specs_read).toEqual([]);
      expect(trace.specs_skipped).toEqual([
        { path: 'docs/a.md', reason: 'missing' },
        { path: 'specs/b.md', reason: 'missing' },
      ]);
      expect(trace.prompt_assembly.specs ?? null).toBeNull();
      expect(trace.prompt_assembly.specs_tokens ?? null).toBeNull();
      expect(userOf(calls[0]!)).not.toContain('## Project context');
      expect(systemOf(calls[0]!)).not.toContain('PROJECT CONTEXT RULE');
      // AC-45: the list is not empty, so the line is there — 0 sent, 2 skipped
      expect(contextLines(trace).map((l) => l.msg)).toEqual(['Project context: 0 document(s), 0 tokens, 2 skipped']);
    }
    await app.close();
  });

  it('H4 AC-39 / U-4 / EC-7 / EC-8: outside link, non-UTF-8, folder → `unreadable`; 3 MiB → `too_large`; none of their text reaches the model', async () => {
    const outside = fs.mkdtempSync(path.join(tmpRoot, 'outside-'));
    fs.writeFileSync(path.join(outside, 'secret.md'), 'OUTSIDE-SECRET-MARKER');
    const clone = makeClone({
      'docs/ok.md': 'fine text',
      'docs/binary.md': Buffer.from([0xff, 0xfe, 0xfd, 0x80, 0x41]),
      'docs/big.md': `BIGTEXT-MARKER${'a'.repeat(3 * MiB)}`,
    });
    fs.mkdirSync(path.join(clone, 'docs', 'folder.md'));
    // a file link needs symlink rights on Windows (EPERM) — fall back to a directory junction
    let linked: string | null = null;
    try {
      fs.symlinkSync(path.join(outside, 'secret.md'), path.join(clone, 'docs', 'link.md'));
      linked = 'docs/link.md';
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
      try {
        fs.symlinkSync(outside, path.join(clone, 'docs', 'out'), 'junction');
        linked = 'docs/out/secret.md';
      } catch (e2) {
        if ((e2 as NodeJS.ErrnoException).code !== 'EPERM') throw e2;
      }
    }

    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const agent = await newAgent(app);
    const repo = await newRepo(clone);
    const list = ['docs/binary.md', 'docs/big.md', 'docs/folder.md', ...(linked ? [linked] : []), 'docs/ok.md'];
    await attach(app, agent.id, list);

    const { trace, calls } = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(trace.specs_skipped).toEqual([
      { path: 'docs/binary.md', reason: 'unreadable' },
      { path: 'docs/big.md', reason: 'too_large' },
      { path: 'docs/folder.md', reason: 'unreadable' },
      ...(linked ? [{ path: linked, reason: 'unreadable' as const }] : []),
    ]);
    expect(trace.specs_read.map((r) => r.path)).toEqual(['docs/ok.md']);
    // neither text reaches the model, the trace or the log (U-4)
    const everything = JSON.stringify([calls, trace]);
    expect(everything).not.toContain('BIGTEXT-MARKER');
    expect(everything).not.toContain('OUTSIDE-SECRET-MARKER');
    expect(userOf(calls[0]!)).toContain('fine text');
    await app.close();
  });

  it('H9 / H22 / H24 AC-44 / C-9 / C-11: 2 sent + 1 skipped → specs_read, specs_skipped and specs_tokens field by field', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const docs = {
      'specs/a.md': '# A\nalpha invariant',
      'pkg/INSIGHTS.md': '# Insights\nbeta note',
      'adr/0001-extra.md': '# ADR\ngamma decision', // outside the discovery roots: still read, type `other` (no root filter at run time)
    };
    const repo = await newRepo(makeClone(docs));
    const agent = await newAgent(app);
    await attach(app, agent.id, ['specs/a.md', 'pkg/INSIGHTS.md', 'docs/gone.md', 'adr/0001-extra.md']);

    const { trace, calls } = await review(app, llm, agent.id, (await newPr(repo.id)).id);

    // C-9: one entry per sent document in prompt order: path, type, tokens of its block, via — nothing else
    expect(trace.specs_read).toEqual([
      { path: 'specs/a.md', type: 'specs', tokens: tok.count(blockOf('specs/a.md', docs['specs/a.md'])), via: 'agent' },
      { path: 'pkg/INSIGHTS.md', type: 'insights', tokens: tok.count(blockOf('pkg/INSIGHTS.md', docs['pkg/INSIGHTS.md'])), via: 'agent' },
      { path: 'adr/0001-extra.md', type: 'other', tokens: tok.count(blockOf('adr/0001-extra.md', docs['adr/0001-extra.md'])), via: 'agent' },
    ]);
    for (const r of trace.specs_read) {
      expect(Object.keys(r).sort()).toEqual(['path', 'tokens', 'type', 'via']);
      expect(Number.isInteger(r.tokens)).toBe(true);
      expect(r.tokens).toBeGreaterThan(0);
    }
    // C-10: one entry per skipped document: path, reason — nothing else
    expect(trace.specs_skipped).toEqual([{ path: 'docs/gone.md', reason: 'missing' }]);
    for (const s of trace.specs_skipped!) expect(Object.keys(s).sort()).toEqual(['path', 'reason']);

    // C-11: tokens of the whole block as sent = the tokenizer's count of `assembly.specs`
    const blocks = ['specs/a.md', 'pkg/INSIGHTS.md', 'adr/0001-extra.md']
      .map((p) => blockOf(p, docs[p as keyof typeof docs]))
      .join('\n\n');
    expect(trace.prompt_assembly.specs).toBe(blocks);
    expect(trace.prompt_assembly.specs_tokens).toBe(tok.count(blocks));
    expect(userOf(calls[0]!)).toContain(`## Project context\n${blocks}`);
    await app.close();
  });

  it('H23 C-10 / AC-38 / AC-39 / AC-40: the four reasons, in list order, with the budget gate', async () => {
    const small = 'Small doc.';
    const big = 'word '.repeat(700);
    const budget = tok.count(blockOf('docs/small.md', small)) + 20; // small fits, big does not
    expect(tok.count(blockOf('docs/big.md', big))).toBeGreaterThan(budget);
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm, { env: { CONTEXT_BUDGET_TOKENS: String(budget) } });
    const repo = await newRepo(
      makeClone({
        'docs/small.md': small,
        'docs/big.md': big,
        'docs/binary.md': Buffer.from([0xff, 0xfe, 0x80]),
        'docs/huge.md': Buffer.alloc(3 * MiB, 'a'),
      }),
    );
    const agent = await newAgent(app);
    await attach(app, agent.id, ['docs/missing.md', 'docs/big.md', 'docs/small.md', 'docs/binary.md', 'docs/huge.md']);

    const { trace, calls } = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(trace.specs_skipped).toEqual([
      { path: 'docs/missing.md', reason: 'missing' },
      { path: 'docs/big.md', reason: 'over_budget' },
      { path: 'docs/binary.md', reason: 'unreadable' },
      { path: 'docs/huge.md', reason: 'too_large' },
    ]);
    expect(trace.specs_read.map((r) => r.path)).toEqual(['docs/small.md']);
    expect(userOf(calls[0]!)).not.toContain('word word word');
    await app.close();
  });

  it('H24 C-11 / AC-42: an agent without documents → specs_read [], specs_skipped [], specs_tokens null, no section, no rule, no log line', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const repo = await newRepo(makeClone({ 'docs/a.md': 'x' }));
    const agent = await newAgent(app);

    const { trace, calls } = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(trace.specs_read).toEqual([]);
    expect(trace.specs_skipped).toEqual([]);
    expect(trace.prompt_assembly.specs_tokens).toBeNull();
    expect(trace.prompt_assembly.specs ?? null).toBeNull();
    expect(userOf(calls[0]!)).not.toContain('## Project context');
    expect(systemOf(calls[0]!)).not.toContain('PROJECT CONTEXT RULE');
    expect(contextLines(trace)).toEqual([]);
    await app.close();
  });

  it('H10 AC-45 / NFR-4: exactly one Live-log line with the right numbers; counts only, no document text', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const texts = { 'specs/a.md': 'LOGMARKER-ONE text', 'docs/b.md': 'LOGMARKER-TWO text' };
    const repo = await newRepo(makeClone(texts));
    const agent = await newAgent(app);
    await attach(app, agent.id, ['specs/a.md', 'docs/gone.md', 'docs/b.md']);

    const { trace } = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    const sum = trace.specs_read.reduce((n, r) => n + r.tokens, 0);
    expect(trace.specs_read).toHaveLength(2);
    expect(contextLines(trace).map((l) => [l.kind, l.msg])).toEqual([
      ['info', `Project context: 2 document(s), ${sum} tokens, 1 skipped`],
    ]);
    expect(JSON.stringify(trace.log)).not.toContain('LOGMARKER');
    await app.close();
  });

  it('H11 AC-46 / EC-24: a failing list read → run `failed`, the error in the Live log and the trace, no model call', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const repo = await newRepo(makeClone({ 'docs/a.md': 'x' }));
    const agent = await newAgent(app);
    await attach(app, agent.id, ['docs/a.md']);
    const spy = vi
      .spyOn(app.container.agentsRepo, 'contextPaths')
      .mockRejectedValueOnce(new Error('context list read failed: connection lost'));

    const { run, trace, calls } = await review(app, llm, agent.id, (await newPr(repo.id)).id, 'failed');
    spy.mockRestore();
    expect(run.error).toContain('context list read failed: connection lost');
    const errors = trace.log.filter((l) => l.kind === 'error');
    expect(errors.some((l) => l.msg.includes('context list read failed: connection lost'))).toBe(true);
    expect(calls).toHaveLength(0);
    // a run that failed before the engine records no documents (shown as "none")
    expect(trace.specs_read).toEqual([]);
    await app.close();
  });

  it('H14 AC-49 / U-6: the invariant fixture — the prompt has the document block and the AC-41 rule; a finding that cites the path is kept', async () => {
    const invariant = '# Architecture\nModule api/ does not import db/ directly.';
    const finding: Review = {
      verdict: 'request_changes',
      summary: 'api imports db directly',
      score: 50,
      findings: [
        {
          id: 'f-1',
          severity: 'WARNING',
          category: 'bug',
          title: 'api/ imports db/ directly',
          file: 'api/handler.ts',
          start_line: 1,
          end_line: 1,
          rationale: 'Breaks the invariant in docs/architecture.md: module api/ does not import db/ directly.',
          confidence: 0.9,
          kind: 'finding',
        },
        {
          id: 'f-halluc',
          severity: 'WARNING',
          category: 'bug',
          title: 'not in the diff',
          file: 'api/handler.ts',
          start_line: 999,
          end_line: 999,
          rationale: 'Also cites docs/architecture.md but the line is not in the diff.',
          confidence: 0.9,
          kind: 'finding',
        },
      ],
    };
    const llm = new MockLLMProvider('openai', { structured: finding });
    const app = await appWith(llm);
    const repo = await newRepo(makeClone({ 'docs/architecture.md': invariant }));
    const agent = await newAgent(app);
    await attach(app, agent.id, ['docs/architecture.md']);
    const pr = await newPr(repo.id);

    const { trace, calls } = await review(app, llm, agent.id, pr.id);
    const user = userOf(calls[0]!);
    expect(user).toContain(
      `## Project context\n<untrusted source="project-context:docs/architecture.md">\n${invariant}\n</untrusted>`,
    );
    expect(systemOf(calls[0]!).endsWith(PROJECT_CONTEXT_RULE)).toBe(true);
    expect(systemOf(calls[0]!)).toMatch(/name that document's\s+path in the finding's rationale/);

    // U-6: the finding is rendered as today and the grounding gate is unchanged (line 999 is dropped)
    expect(trace.stats.grounding).toBe('1/2 passed');
    const reviews = (await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` })).json() as {
      findings: { file: string; start_line: number; rationale: string }[];
    }[];
    expect(reviews[0]!.findings).toHaveLength(1);
    expect(reviews[0]!.findings[0]).toMatchObject({ file: 'api/handler.ts', start_line: 1 });
    expect(reviews[0]!.findings[0]!.rationale).toContain('docs/architecture.md');
    await app.close();
  });

  it('H15 AC-29: per path, the listing tokens equal the specs_read tokens of a run on the same clone', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const repo = await newRepo(
      makeClone({
        'specs/a.md': '# A\nalpha <b>bold</b> ünï',
        'docs/b.md': 'beta '.repeat(40),
        'pkg/INSIGHTS.md': '# I',
        'docs/empty.md': '',
      }),
    );
    const agent = await newAgent(app);
    const paths = ['specs/a.md', 'docs/b.md', 'pkg/INSIGHTS.md', 'docs/empty.md'];
    await attach(app, agent.id, paths);

    const listing = (await app.inject({ method: 'GET', url: `/repos/${repo.id}/context` })).json() as ContextListing;
    const { trace } = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(trace.specs_read.map((r) => r.path)).toEqual(paths);
    for (const r of trace.specs_read) {
      const doc = listing.documents.find((x) => x.path === r.path);
      expect(doc, r.path).toBeDefined();
      expect(doc!.tokens, r.path).toBe(r.tokens);
      expect(doc!.type, r.path).toBe(r.type);
    }
    await app.close();
  });

  it.each(['single-pass', 'map-reduce'] as const)(
    'H16 NFR-1 / EC-11 (%s): the same number of model calls with and without documents; every call carries the block; the sum stays within the budget',
    async (strategy) => {
      const a = `Alpha ${'rule '.repeat(30)}`;
      const b = `Beta ${'rule '.repeat(30)}`;
      const c = `Gamma ${'rule '.repeat(300)}`;
      const budget = tok.count(blockOf('docs/a.md', a)) + tok.count(blockOf('docs/b.md', b)); // a + b fit exactly, c does not
      const llm = new MockLLMProvider('openai', { structured: CLEAN });
      const app = await appWith(llm, { env: { CONTEXT_BUDGET_TOKENS: String(budget) } });
      const repo = await newRepo(makeClone({ 'docs/a.md': a, 'docs/b.md': b, 'docs/c.md': c }));
      const plain = await newAgent(app, strategy);
      const withDocs = await newAgent(app, strategy);
      await attach(app, withDocs.id, ['docs/a.md', 'docs/b.md', 'docs/c.md']);

      const without = await review(app, llm, plain.id, (await newPr(repo.id)).id);
      const spy = vi.spyOn(app.container.agentsRepo, 'contextPaths');
      const withRun = await review(app, llm, withDocs.id, (await newPr(repo.id)).id);
      expect(spy).toHaveBeenCalledTimes(1); // the list is read once, however many model calls follow
      spy.mockRestore();

      const expectedCalls = strategy === 'map-reduce' ? 2 : 1;
      expect(without.calls).toHaveLength(expectedCalls);
      expect(withRun.calls).toHaveLength(expectedCalls);
      expect(withRun.trace.tool_calls).toHaveLength(without.trace.tool_calls.length);
      for (const m of withRun.calls) {
        expect(userOf(m)).toContain('project-context:docs/a.md');
        expect(userOf(m)).toContain('project-context:docs/b.md');
        expect(userOf(m)).not.toContain('project-context:docs/c.md');
        expect(systemOf(m).endsWith(PROJECT_CONTEXT_RULE)).toBe(true);
      }
      for (const m of without.calls) expect(userOf(m)).not.toContain('## Project context');

      const configured = loadConfig({ ...process.env, NODE_ENV: 'test', CONTEXT_BUDGET_TOKENS: String(budget) } as NodeJS.ProcessEnv)
        .contextBudgetTokens;
      const sum = withRun.trace.specs_read.reduce((n, r) => n + r.tokens, 0);
      expect(sum).toBeLessThanOrEqual(configured);
      expect(withRun.trace.specs_skipped).toEqual([{ path: 'docs/c.md', reason: 'over_budget' }]);
      await app.close();
    },
  );
});
