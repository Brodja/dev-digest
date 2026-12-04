import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { renderProjectContextBlock } from '@devdigest/reviewer-core';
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
 * Skill document lists and inheritance (specs/2026-12-03-project-context.md, Plan 009):
 * AC-32, AC-35, AC-37, AC-45, AC-46, AC-53…AC-58, NFR-1, C-3, C-5…C-8. Real Postgres,
 * stub LLM, real temp clone.
 */

const DIFF = [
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
const NIL = '00000000-0000-4000-8000-000000000000';

class GatedLLM extends MockLLMProvider {
  private release!: () => void;
  private enter!: () => void;
  private gate: Promise<void>;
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

d('skill context lists (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let tmpRoot: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-ctx-it-'));
  });
  afterAll(async () => {
    await pg?.stop();
    if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  function appWith(llm: MockLLMProvider = new MockLLMProvider('openai', { structured: CLEAN }), env: Record<string, string> = {}) {
    const intent = intentMocks();
    return buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test', ...env } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        github: intent.github,
        web: intent.web,
        llm: { openrouter: intent.openrouter, openai: llm },
      },
    });
  }
  type App = Awaited<ReturnType<typeof appWith>>;

  function makeClone(files: Record<string, string>): string {
    const root = fs.mkdtempSync(path.join(tmpRoot, 'clone-'));
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(root, ...rel.split('/'));
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
    return root;
  }

  async function newRepo(clonePath: string | null) {
    const name = `skill-ctx-${seq++}`;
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
        number: 500 + prSeq++,
        title: 'Add x',
        author: 'dev',
        branch: 'feat/x',
        base: 'main',
        headSha: 'abc123',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
      })
      .returning();
    return pr!;
  }

  async function newAgent(app: App) {
    const res = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: { name: `Skill Ctx Agent ${seq++}`, provider: 'openai', model: 'gpt-4.1', system_prompt: 'You review.', repo_intel: false },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; name: string };
  }

  async function newSkill(app: App, label = 'sk') {
    const res = await app.inject({
      method: 'POST',
      url: '/skills',
      payload: { name: `${label}-${seq++}`, description: 'Do X.', type: 'custom', body: 'rules' },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; name: string; version: number };
  }

  const putSkillCtx = (app: App, id: string, paths: unknown) =>
    app.inject({ method: 'PUT', url: `/skills/${id}/context`, payload: { paths } });
  const getSkillCtx = (app: App, id: string) => app.inject({ method: 'GET', url: `/skills/${id}/context` });
  const putAgentCtx = async (app: App, id: string, paths: string[]) => {
    const r = await app.inject({ method: 'PUT', url: `/agents/${id}/context`, payload: { paths } });
    expect(r.statusCode, r.body).toBe(200);
    return r.json();
  };
  const getAgentCtx = async (app: App, id: string) =>
    (await app.inject({ method: 'GET', url: `/agents/${id}/context` })).json() as {
      agent_id: string;
      paths: string[];
      inherited: { path: string; skill_id: string; skill_name: string }[];
      budget_tokens: number;
    };
  /** links: [skillId, enabled] in order. */
  async function link(app: App, agentId: string, links: [string, boolean][]) {
    const r = await app.inject({
      method: 'PUT',
      url: `/agents/${agentId}/skills`,
      payload: { links: links.map(([skill_id, enabled]) => ({ skill_id, enabled })) },
    });
    expect(r.statusCode, r.body).toBe(200);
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
  const contextLines = (trace: RunTrace) => trace.log.filter((l) => l.msg.startsWith('Project context:'));
  const readOf = (trace: RunTrace) => trace.specs_read.map((r) => [r.path, r.via]);

  it('H3 / H18 AC-53 / C-7: GET and PUT return skill_id, paths, budget_tokens; saved order kept; version and history unchanged after 3 saves; unknown skill 404', async () => {
    const app = await appWith();
    const s = await newSkill(app);
    const budget = loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv).contextBudgetTokens;

    const empty = await getSkillCtx(app, s.id);
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ skill_id: s.id, paths: [], budget_tokens: budget });

    const before = (await app.inject({ method: 'GET', url: `/skills/${s.id}` })).json();
    const versionsBefore = (await app.inject({ method: 'GET', url: `/skills/${s.id}/versions` })).json();
    const r1 = await putSkillCtx(app, s.id, ['specs/a.md']);
    expect(r1.statusCode).toBe(200);
    expect(Object.keys(r1.json()).sort()).toEqual(['budget_tokens', 'paths', 'skill_id']);
    expect(r1.json()).toEqual({ skill_id: s.id, paths: ['specs/a.md'], budget_tokens: budget });
    await putSkillCtx(app, s.id, ['specs/a.md', 'docs/b.md']);
    const r3 = await putSkillCtx(app, s.id, ['docs/b.md', 'specs/a.md']);
    expect(r3.json().paths).toEqual(['docs/b.md', 'specs/a.md']);
    expect((await getSkillCtx(app, s.id)).json().paths).toEqual(['docs/b.md', 'specs/a.md']);

    const after = (await app.inject({ method: 'GET', url: `/skills/${s.id}` })).json();
    expect(after.version).toBe(before.version);
    expect((await app.inject({ method: 'GET', url: `/skills/${s.id}/versions` })).json()).toEqual(versionsBefore);

    expect((await getSkillCtx(app, NIL)).statusCode).toBe(404);
    expect((await putSkillCtx(app, NIL, ['a.md'])).statusCode).toBe(404);
    await app.close();
  });

  it('H19 C-8 / AC-32 (U-5): 0 and 100 paths OK; every invalid case → 422 envelope, stored list unchanged', async () => {
    const app = await appWith();
    const s = await newSkill(app);
    const hundred = Array.from({ length: 100 }, (_, i) => `docs/d${i}.md`);
    expect((await putSkillCtx(app, s.id, hundred)).json().paths).toEqual(hundred);
    expect((await putSkillCtx(app, s.id, [])).json().paths).toEqual([]);

    const stored = ['specs/keep.md', 'docs/keep2.md'];
    await putSkillCtx(app, s.id, stored);
    const cases: Record<string, unknown> = {
      absolute: ['/etc/x.md'],
      dotdot: ['docs/../x.md'],
      backslash: ['docs\\x.md'],
      nul: ['docs/x\0.md'],
      'not md': ['docs/x.txt'],
      'too long (501)': [`${'a'.repeat(498)}.md`],
      duplicate: ['docs/x.md', 'docs/x.md'],
      '101 paths': Array.from({ length: 101 }, (_, i) => `docs/d${i}.md`),
    };
    for (const [name, paths] of Object.entries(cases)) {
      const res = await putSkillCtx(app, s.id, paths);
      expect(res.statusCode, name).toBe(422);
      expect(res.headers['content-type'], name).toContain('application/json');
      expect(res.json().error, name).toBeTruthy();
      expect((await getSkillCtx(app, s.id)).json().paths, name).toEqual(stored);
    }
    expect((await putSkillCtx(app, s.id, [`${'a'.repeat(497)}.md`])).statusCode).toBe(200);
    await app.close();
  });

  it('H8 AC-58: deleting a skill removes its list rows; agents lose the inherited documents', async () => {
    const app = await appWith();
    const agent = await newAgent(app);
    const s = await newSkill(app);
    await putSkillCtx(app, s.id, ['specs/a.md', 'docs/b.md']);
    await link(app, agent.id, [[s.id, true]]);
    expect((await getAgentCtx(app, agent.id)).inherited.map((i) => i.path)).toEqual(['specs/a.md', 'docs/b.md']);
    expect(await pg.handle.db.select().from(t.skillContextDocs).where(eq(t.skillContextDocs.skillId, s.id))).toHaveLength(2);

    expect((await app.inject({ method: 'DELETE', url: `/skills/${s.id}` })).statusCode).toBe(200);
    expect(await pg.handle.db.select().from(t.skillContextDocs).where(eq(t.skillContextDocs.skillId, s.id))).toHaveLength(0);
    expect((await getAgentCtx(app, agent.id)).inherited).toEqual([]);
    await app.close();
  });

  it('H20 AC-35: removing a repo leaves the skill list unchanged', async () => {
    const app = await appWith();
    const s = await newSkill(app);
    const repo = await newRepo(makeClone({ 'specs/a.md': 'x' }));
    await putSkillCtx(app, s.id, ['specs/a.md', 'docs/gone.md']);
    const before = (await getSkillCtx(app, s.id)).json();
    expect((await app.inject({ method: 'DELETE', url: `/repos/${repo.id}` })).statusCode).toBe(200);
    expect((await getSkillCtx(app, s.id)).json()).toEqual(before);
    await app.close();
  });

  it('H4 / H5 / H17 AC-54 / AC-55 / C-6: agent [a], S1 [b, a], S2 [c] → a agent, b skill:S1, c skill:S2; link off then skill off drop their documents', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const repo = await newRepo(makeClone({ 'specs/a.md': 'AAA', 'docs/b.md': 'BBB', 'docs/c.md': 'CCC' }));
    const agent = await newAgent(app);
    const s1 = await newSkill(app, 's1');
    const s2 = await newSkill(app, 's2');
    await putAgentCtx(app, agent.id, ['specs/a.md']);
    await putSkillCtx(app, s1.id, ['docs/b.md', 'specs/a.md']);
    await putSkillCtx(app, s2.id, ['docs/c.md']);
    await link(app, agent.id, [[s1.id, true], [s2.id, true]]);

    // C-6 field by field: run order, no own path, no repeat
    const ctx = await getAgentCtx(app, agent.id);
    expect(ctx.paths).toEqual(['specs/a.md']);
    expect(ctx.inherited).toEqual([
      { path: 'docs/b.md', skill_id: s1.id, skill_name: s1.name },
      { path: 'docs/c.md', skill_id: s2.id, skill_name: s2.name },
    ]);
    for (const i of ctx.inherited) expect(Object.keys(i).sort()).toEqual(['path', 'skill_id', 'skill_name']);

    const run1 = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(readOf(run1.trace)).toEqual([
      ['specs/a.md', 'agent'],
      ['docs/b.md', `skill:${s1.name}`],
      ['docs/c.md', `skill:${s2.name}`],
    ]);
    const user = userOf(run1.calls[0]!);
    expect(user.indexOf('project-context:specs/a.md')).toBeLessThan(user.indexOf('project-context:docs/b.md'));
    expect(user.indexOf('project-context:docs/b.md')).toBeLessThan(user.indexOf('project-context:docs/c.md'));
    expect(user.split('project-context:specs/a.md').length - 1).toBe(1); // sent once

    // AC-55: link of S1 off → b leaves
    await link(app, agent.id, [[s1.id, false], [s2.id, true]]);
    expect((await getAgentCtx(app, agent.id)).inherited.map((i) => i.path)).toEqual(['docs/c.md']);
    const run2 = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(readOf(run2.trace)).toEqual([
      ['specs/a.md', 'agent'],
      ['docs/c.md', `skill:${s2.name}`],
    ]);

    // skill S2 off → c leaves
    expect((await app.inject({ method: 'PUT', url: `/skills/${s2.id}`, payload: { enabled: false } })).statusCode).toBe(200);
    expect((await getAgentCtx(app, agent.id)).inherited).toEqual([]);
    const run3 = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(readOf(run3.trace)).toEqual([['specs/a.md', 'agent']]);
    await app.close();
  });

  it('H9 / H7 / H16 AC-29 / AC-57 / C-3: shared path counted once; listing tokens = specs_read tokens; used_by counts each agent once with agent winning', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const texts = { 'specs/p.md': '# P\nshared text', 'docs/only-skill.md': 'skill only' };
    const repo = await newRepo(makeClone(texts));
    const A = await newAgent(app);
    const B = await newAgent(app);
    const s = await newSkill(app, 'used');
    await putAgentCtx(app, A.id, ['specs/p.md']);
    await putSkillCtx(app, s.id, ['specs/p.md', 'docs/only-skill.md']);
    await link(app, A.id, [[s.id, true]]);
    await link(app, B.id, [[s.id, true]]);

    const listing = (await app.inject({ method: 'GET', url: `/repos/${repo.id}/context` })).json() as ContextListing;
    const p = listing.documents.find((x) => x.path === 'specs/p.md')!;
    expect(p.used_by).toHaveLength(2);
    for (const u of p.used_by) expect(Object.keys(u).sort()).toEqual(['agent_id', 'agent_name', 'via']);
    expect(p.used_by).toEqual(
      expect.arrayContaining([
        { agent_id: A.id, agent_name: A.name, via: 'agent' },
        { agent_id: B.id, agent_name: B.name, via: `skill:${s.name}` },
      ]),
    );
    const only = listing.documents.find((x) => x.path === 'docs/only-skill.md')!;
    expect(only.used_by).toHaveLength(2);
    expect(only.used_by.every((u) => u.via === `skill:${s.name}`)).toBe(true);

    const { trace } = await review(app, llm, A.id, (await newPr(repo.id)).id);
    expect(readOf(trace)).toEqual([
      ['specs/p.md', 'agent'],
      ['docs/only-skill.md', `skill:${s.name}`],
    ]);
    for (const r of trace.specs_read) {
      const doc = listing.documents.find((x) => x.path === r.path)!;
      expect(doc.tokens, r.path).toBe(r.tokens);
      expect(r.tokens).toBe(tok.count(blockOf(r.path, texts[r.path as keyof typeof texts])));
    }
    await app.close();
  });

  it('H10 AC-45: empty own list + S1 [b] → one line "1 document(s), N tokens, 0 skipped"; the lists are read once', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const repo = await newRepo(makeClone({ 'docs/b.md': 'BBB text' }));
    const agent = await newAgent(app);
    const s = await newSkill(app);
    await putSkillCtx(app, s.id, ['docs/b.md']);
    await link(app, agent.id, [[s.id, true]]);

    const ownSpy = vi.spyOn(app.container.agentsRepo, 'contextPaths');
    const skillSpy = vi.spyOn(app.container.skillsRepo, 'activeContextDocs');
    const { trace } = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(ownSpy).toHaveBeenCalledTimes(1);
    expect(skillSpy).toHaveBeenCalledTimes(1);
    ownSpy.mockRestore();
    skillSpy.mockRestore();
    const tokens = trace.specs_read.reduce((n, r) => n + r.tokens, 0);
    expect(trace.specs_read).toHaveLength(1);
    expect(contextLines(trace).map((l) => l.msg)).toEqual([`Project context: 1 document(s), ${tokens} tokens, 0 skipped`]);
    await app.close();
  });

  it('T2: no own list and no inherited documents → no file read, no log line, no section', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const repo = await newRepo(makeClone({ 'docs/b.md': 'x' }));
    const agent = await newAgent(app);
    const s = await newSkill(app); // linked, but its list is empty
    await link(app, agent.id, [[s.id, true]]);
    const forRun = vi.spyOn(app.container.context, 'forRun');
    const { trace, calls } = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(forRun).not.toHaveBeenCalled();
    forRun.mockRestore();
    expect(contextLines(trace)).toEqual([]);
    expect(trace.specs_read).toEqual([]);
    expect(userOf(calls[0]!)).not.toContain('## Project context');
    await app.close();
  });

  it('H11 AC-46: skillsRepo.activeContextDocs rejects → run failed, error in the log, no model call', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const repo = await newRepo(makeClone({ 'docs/a.md': 'x' }));
    const agent = await newAgent(app);
    const s = await newSkill(app);
    await putSkillCtx(app, s.id, ['docs/a.md']);
    await link(app, agent.id, [[s.id, true]]);
    const spy = vi
      .spyOn(app.container.skillsRepo, 'activeContextDocs')
      .mockRejectedValue(new Error('skill docs read failed: connection lost'));
    const { run, trace, calls } = await review(app, llm, agent.id, (await newPr(repo.id)).id, 'failed');
    spy.mockRestore();
    expect(run.error).toContain('skill docs read failed: connection lost');
    expect(trace.log.some((l) => l.kind === 'error' && l.msg.includes('skill docs read failed: connection lost'))).toBe(true);
    expect(calls).toHaveLength(0);
    await app.close();
  });

  it('H12 NFR-1: budget fits a but not a + b (b inherited) → b over_budget, sum within budget, same number of calls', async () => {
    const a = `Alpha ${'rule '.repeat(30)}`;
    const b = `Beta ${'rule '.repeat(30)}`;
    const budget = tok.count(blockOf('docs/a.md', a)) + 5;
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm, { CONTEXT_BUDGET_TOKENS: String(budget) });
    const repo = await newRepo(makeClone({ 'docs/a.md': a, 'docs/b.md': b }));
    const plain = await newAgent(app);
    const agent = await newAgent(app);
    const s = await newSkill(app);
    await putAgentCtx(app, agent.id, ['docs/a.md']);
    await putSkillCtx(app, s.id, ['docs/b.md']);
    await link(app, agent.id, [[s.id, true]]);

    const without = await review(app, llm, plain.id, (await newPr(repo.id)).id);
    const withRun = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(withRun.calls).toHaveLength(without.calls.length);
    expect(withRun.trace.specs_read.map((r) => r.path)).toEqual(['docs/a.md']);
    expect(withRun.trace.specs_skipped).toEqual([{ path: 'docs/b.md', reason: 'over_budget' }]);
    expect(withRun.trace.specs_read.reduce((n, r) => n + r.tokens, 0)).toBeLessThanOrEqual(budget);
    expect(userOf(withRun.calls[0]!)).not.toContain('project-context:docs/b.md');
    await app.close();
  });

  it('H22 AC-54 / C-3: equal link order, both skills hold p → skill_id ASC decides specs_read, inherited, used_by via and config.skills', async () => {
    const llm = new MockLLMProvider('openai', { structured: CLEAN });
    const app = await appWith(llm);
    const repo = await newRepo(makeClone({ 'docs/p.md': 'P', 'docs/x.md': 'X', 'docs/y.md': 'Y' }));
    const agent = await newAgent(app);
    const sa = await newSkill(app, 'tie');
    const sb = await newSkill(app, 'tie');
    const [lo, hi] = [sa, sb].sort((m, n) => (m.id < n.id ? -1 : 1));
    // the lower id gets the *later* name/creation order irrelevant: only the id decides
    await putSkillCtx(app, lo!.id, ['docs/p.md', 'docs/x.md']);
    await putSkillCtx(app, hi!.id, ['docs/p.md', 'docs/y.md']);
    await pg.handle.db.insert(t.agentSkills).values([
      { agentId: agent.id, skillId: hi!.id, order: 0, enabled: true },
      { agentId: agent.id, skillId: lo!.id, order: 0, enabled: true },
    ]);

    expect((await getAgentCtx(app, agent.id)).inherited).toEqual([
      { path: 'docs/p.md', skill_id: lo!.id, skill_name: lo!.name },
      { path: 'docs/x.md', skill_id: lo!.id, skill_name: lo!.name },
      { path: 'docs/y.md', skill_id: hi!.id, skill_name: hi!.name },
    ]);
    const listing = (await app.inject({ method: 'GET', url: `/repos/${repo.id}/context` })).json() as ContextListing;
    expect(listing.documents.find((x) => x.path === 'docs/p.md')!.used_by).toEqual([
      { agent_id: agent.id, agent_name: agent.name, via: `skill:${lo!.name}` },
    ]);
    const { trace } = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(readOf(trace)).toEqual([
      ['docs/p.md', `skill:${lo!.name}`],
      ['docs/x.md', `skill:${lo!.name}`],
      ['docs/y.md', `skill:${hi!.name}`],
    ]);
    expect(trace.config.skills!.map((s) => s.id)).toEqual([lo!.id, hi!.id]);
    await app.close();
  });

  it('H21 AC-37: a skill list saved while the model call is blocked leaves that run unchanged; the next run has it', async () => {
    const llm = new GatedLLM(CLEAN);
    const app = await appWith(llm);
    const repo = await newRepo(makeClone({ 'docs/a.md': 'ALPHA-TEXT', 'docs/b.md': 'BETA-TEXT' }));
    const agent = await newAgent(app);
    const s = await newSkill(app);
    await putSkillCtx(app, s.id, ['docs/a.md']);
    await link(app, agent.id, [[s.id, true]]);

    const pr1 = await newPr(repo.id);
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr1.id}/review`, payload: { agentId: agent.id } });
    const runId = res.json().runs[0].run_id as string;
    await Promise.race([llm.entered, new Promise((_, rej) => setTimeout(() => rej(new Error('model never called')), 15_000))]);
    expect((await putSkillCtx(app, s.id, ['docs/b.md'])).statusCode).toBe(200);
    llm.open();
    const [run] = await waitForPrRuns(pg.handle.db, pr1.id, { expected: 1 });
    expect(run!.status, run!.error ?? '').toBe('done');
    const trace = await fetchTrace(app, runId);
    expect(trace.specs_read.map((r) => r.path)).toEqual(['docs/a.md']);
    expect(trace.prompt_assembly.user).toContain('ALPHA-TEXT');
    expect(trace.prompt_assembly.user).not.toContain('BETA-TEXT');

    const second = await review(app, llm, agent.id, (await newPr(repo.id)).id);
    expect(second.trace.specs_read.map((r) => r.path)).toEqual(['docs/b.md']);
    expect(userOf(second.calls[0]!)).toContain('BETA-TEXT');
    await app.close();
  });
});
