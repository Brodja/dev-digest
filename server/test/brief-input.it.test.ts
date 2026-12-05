import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { renderProjectContextBlock } from '@devdigest/reviewer-core';
import type {
  ChatMessage,
  CompletionResult,
  GitHubClient,
  IssueMeta,
  LLMProvider,
  ModelInfo,
  RepoRef,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed, DEFAULT_WORKSPACE_NAME } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import {
  MockEmbedder,
  MockGitClient,
  MockGitHubClient,
  MockSecretsProvider,
  MockWebFetchClient,
} from '../src/adapters/mocks.js';
import { TiktokenTokenizer } from '../src/adapters/tokenizer/index.js';

/**
 * Plan 012 (real Postgres, a real clone folder, the real tokenizer, a stubbed LLM and GitHub):
 * H1 AC-10, H2 AC-13, H3 AC-14, H4 AC-15 (the real `forRun` on a real clone: missing / too_large /
 * unreadable / no clone), H7 AC-18 (the 012 reasons), H9 AC-29, H10 NFR-2 (int), H11 NFR-3.
 * The pure code (budget steps, untrusted blocks) is brief-budget.test.ts.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const tok = new TiktokenTokenizer();
const count = (s: string): number => tok.count(s);
const totalTokens = (messages: readonly ChatMessage[]): number => messages.reduce((n, m) => n + count(m.content), 0);
const blockOf = (p: string, text: string): string => renderProjectContextBlock({ path: p, text });
const words = (n: number, tag = 'w'): string => Array.from({ length: n }, (_, i) => `${tag}${i}`).join(' ');
const MiB = 1024 * 1024;

// ---- doubles ------------------------------------------------------------------------------

const GOOD = {
  summary: 'Adds a rate limiter to the public API.',
  risks: [{ kind: 'security', title: 'Limiter bypass', explanation: 'A path skips the limiter.', severity: 'high', file_refs: ['src/a.ts'] }],
  review_focus: [{ file: 'src/a.ts', line: 12, reason: 'the new check' }],
};

/** A `risk_brief` model that records every call (the exact messages it gets) and answers GOOD. */
class StubLLM implements LLMProvider {
  readonly id = 'openai' as const;
  calls: StructuredRequest<unknown>[] = [];
  failWith: Error | null = null;
  gate: Promise<void> | null = null;

  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push(req as StructuredRequest<unknown>);
    if (this.gate) await this.gate;
    if (this.failWith) throw this.failWith;
    return {
      data: req.schema.parse(GOOD),
      model: req.model,
      tokensIn: 100,
      tokensOut: 40,
      costUsd: 0.002,
      raw: JSON.stringify(GOOD),
      attempts: 1,
    };
  }
  async listModels(): Promise<ModelInfo[]> {
    return [];
  }
  async complete(): Promise<CompletionResult> {
    throw new Error('the brief makes no plain completion');
  }
  async embed(): Promise<number[][]> {
    return [];
  }
  messages(call = 0): ChatMessage[] {
    return this.calls[call]!.messages;
  }
  user(call = 0): string {
    return this.messages(call).find((m) => m.role === 'user')!.content;
  }
}

/** GitHub that records which issue it was asked for, and answers from `issues` (an Error is thrown; a missing number is a 404). */
class IssueGitHub extends MockGitHubClient {
  asked: { repo: RepoRef; n: number }[] = [];
  constructor(public issues: Record<number, IssueMeta | Error> = {}) {
    super();
  }
  override async getIssue(repo: RepoRef, n: number): Promise<IssueMeta> {
    this.asked.push({ repo, n });
    const hit = this.issues[n];
    if (hit instanceof Error) throw hit;
    if (hit) return hit;
    throw Object.assign(new Error('Not Found'), { status: 404 });
  }
}
const issue = (n: number, title: string, body: string): IssueMeta => ({ number: n, title, body, state: 'open' });
const notFound = (): Error => Object.assign(new Error('Not Found'), { status: 404 });

/** A fake repo-intel facade: `limit` in src/a.ts with `callers` callers (the first is src/caller.ts:33). */
function fakeIntel(callers = 1) {
  return {
    getBlastRadius: vi.fn(async () => ({
      changedSymbols: [{ file: 'src/a.ts', name: 'limit', kind: 'function' }],
      callers: Array.from({ length: callers }, (_, i) =>
        i === 0
          ? { file: 'src/caller.ts', symbol: 'useLimit', viaSymbol: 'limit', line: 33, rank: 5 }
          : { file: `src/callers/c${i}.ts`, symbol: `useLimit${i}`, viaSymbol: 'limit', line: 10 + i, rank: 5 },
      ),
      factsByFile: {},
      degraded: false,
    })),
    getIndexState: vi.fn(async () => ({ status: 'full', lastIndexedSha: 'deadbeef' })),
  };
}

/** Records of `brief.prompt` / `brief.generated` handed to the logger the service is given. */
function capture() {
  const records: { msg: string; obj: Json }[] = [];
  return {
    log: {
      info: (obj: Record<string, unknown>, msg: string): void => {
        records.push({ msg, obj });
      },
    },
    all: records,
    of: (msg: string) => records.filter((r) => r.msg === msg).map((r) => r.obj),
  };
}

// ---- reading the messages ----------------------------------------------------------------

const BLOCK = /<untrusted source="([^"]*)">\n([\s\S]*?)\n<\/untrusted>/g;
const blocksOf = (text: string) => [...text.matchAll(BLOCK)].map((m) => ({ source: m[1]!, inner: m[2]! }));
const outsideBlocks = (text: string): string => text.replace(BLOCK, '');
/** `## name` up to the next `\n\n## ` (the sections of the user message). */
function sectionOf(user: string, name: string): string {
  const start = user.indexOf(`## ${name}\n`);
  expect(start, `section ${name}`).toBeGreaterThanOrEqual(0);
  const next = user.indexOf('\n\n## ', start + 1);
  return next === -1 ? user.slice(start) : user.slice(start, next);
}
const MISSING = (user: string): string => sectionOf(user, 'missing-inputs');

// ---- fixtures -----------------------------------------------------------------------------

/** `src/a.ts` has the new-side range 10-16; the markers must never reach the model. */
const FILES = [
  { path: 'src/a.ts', additions: 4, deletions: 1, patch: '@@ -10,6 +10,7 @@ HEADTAIL_ZQ function limit() {\n ctx BODYCTX_ZQ\n+added BODYADD_ZQ\n-removed BODYDEL_ZQ' },
  { path: 'src/b.ts', additions: 2, deletions: 0, patch: '@@ -1,3 +1,4 @@\n a\n+b\n+c' },
  { path: 'src/gone.ts', additions: 0, deletions: 20, patch: '@@ -1,20 +0,0 @@\n-x' },
];

d('PR brief input: linked issue, spec documents, budget, logs (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let tmpRoot: string;
  let seq = 0;
  const apps: Array<{ close: () => Promise<undefined | void> }> = [];
  const made = { agents: [] as string[], skills: [] as string[] };

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces).where(eq(t.workspaces.name, DEFAULT_WORKSPACE_NAME));
    workspaceId = ws!.id;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-input-it-'));
  });
  afterAll(async () => {
    await pg?.stop();
    if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const app of apps.splice(0)) await app.close();
    const db = pg.handle.db;
    if (made.agents.length) await db.delete(t.agents).where(inArray(t.agents.id, made.agents));
    if (made.skills.length) await db.delete(t.skills).where(inArray(t.skills.id, made.skills));
    made.agents = [];
    made.skills = [];
  });

  /** `github: null` builds the app with no GitHub token (the container's own client is used and throws). */
  async function appWith(opts: { llm?: StubLLM; github?: GitHubClient | null; intel?: ReturnType<typeof fakeIntel> } = {}) {
    const llm = opts.llm ?? new StubLLM();
    const github = opts.github === undefined ? new IssueGitHub() : opts.github;
    const app = await buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient(),
        web: new MockWebFetchClient(),
        secrets: new MockSecretsProvider({}), // no key and no GitHub token anywhere
        llm: { openai: llm },
        repoIntel: (opts.intel ?? fakeIntel()) as never,
        ...(github ? { github } : {}),
      },
    });
    apps.push(app);
    return { app, llm, github };
  }
  type App = Awaited<ReturnType<typeof appWith>>['app'];

  /** A clone folder; a value of `null` is an empty directory. */
  function makeClone(files: Record<string, string | Buffer | null>): string {
    const root = fs.mkdtempSync(path.join(tmpRoot, 'clone-'));
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(root, ...rel.split('/'));
      if (content === null) fs.mkdirSync(full, { recursive: true });
      else {
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content);
      }
    }
    return root;
  }

  async function newPr(
    opts: {
      title?: string;
      body?: string | null;
      files?: { path: string; additions: number; deletions: number; patch: string | null }[];
      clonePath?: string | null;
      headSha?: string;
    } = {},
  ) {
    const db = pg.handle.db;
    const files = opts.files ?? FILES;
    const name = `brief-input-${seq++}`;
    const [repo] = await db
      .insert(t.repos)
      .values({
        workspaceId,
        owner: 'acme',
        name,
        fullName: `acme/${name}`,
        ...(opts.clonePath ? { clonePath: opts.clonePath } : {}),
      })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 482,
        title: opts.title ?? 'Add rate limiting',
        author: 'dev',
        branch: 'feat/rl',
        base: 'main',
        headSha: opts.headSha ?? 'sha-1',
        additions: files.reduce((n, f) => n + f.additions, 0),
        deletions: files.reduce((n, f) => n + f.deletions, 0),
        filesCount: files.length,
        status: 'needs_review',
        body: opts.body === undefined ? 'Adds a limiter to the public API.' : opts.body,
      })
      .returning();
    for (let i = 0; i < files.length; i += 500) {
      await db.insert(t.prFiles).values(files.slice(i, i + 500).map((f) => ({ prId: pr!.id, ...f })));
    }
    return { pr: pr!, repo: repo! };
  }

  const storeIntent = (prId: string, headSha: string, intent: string, inScope: string[], outOfScope: string[]) =>
    pg.handle.db.insert(t.prIntent).values({
      prId, intent, inScope, outOfScope, confidence: 'high', missingContext: [], sources: [], headSha,
      provider: 'openrouter', model: 'stored-model',
    });

  async function addReview(prId: string, createdAt: string, findings: { file: string; startLine: number }[]) {
    const db = pg.handle.db;
    const [review] = await db
      .insert(t.reviews)
      .values({ workspaceId, prId, kind: 'review', verdict: 'comment', summary: 's', score: 80, model: 'm', createdAt: new Date(createdAt) })
      .returning();
    if (findings.length > 0) {
      await db.insert(t.findings).values(
        findings.map((f) => ({
          reviewId: review!.id, file: f.file, startLine: f.startLine, endLine: f.startLine, severity: 'WARNING',
          category: 'bug', title: 'finding', rationale: 'because', confidence: 0.9,
        })),
      );
    }
  }

  async function addAgent(opts: { name: string; id?: string; paths?: string[]; enabled?: boolean }) {
    const db = pg.handle.db;
    const [row] = await db
      .insert(t.agents)
      .values({
        ...(opts.id ? { id: opts.id } : {}),
        workspaceId,
        name: opts.name,
        provider: 'openai',
        model: 'gpt-4.1',
        systemPrompt: 'You review.',
        enabled: opts.enabled ?? true,
      })
      .returning();
    made.agents.push(row!.id);
    const paths = opts.paths ?? [];
    if (paths.length > 0) await db.insert(t.agentContextDocs).values(paths.map((p, position) => ({ agentId: row!.id, position, path: p })));
    return row!;
  }

  async function addSkill(opts: { paths: string[]; enabled?: boolean }) {
    const db = pg.handle.db;
    const [row] = await db
      .insert(t.skills)
      .values({
        workspaceId,
        name: `brief-skill-${seq++}`,
        description: 'Do X.',
        type: 'custom',
        source: 'manual',
        body: 'rules',
        enabled: opts.enabled ?? true,
      })
      .returning();
    made.skills.push(row!.id);
    if (opts.paths.length > 0) await db.insert(t.skillContextDocs).values(opts.paths.map((p, position) => ({ skillId: row!.id, position, path: p })));
    return row!;
  }

  const link = (agentId: string, skillId: string, order: number, enabled = true) =>
    pg.handle.db.insert(t.agentSkills).values({ agentId, skillId, order, enabled });

  const post = (app: App, id: string) => app.inject({ method: 'POST', url: `/pulls/${id}/brief` });
  const get = (app: App, id: string) => app.inject({ method: 'GET', url: `/pulls/${id}/brief` });
  async function generate(app: App, id: string): Promise<Json> {
    const res = await post(app, id);
    expect(res.statusCode, res.payload).toBe(200);
    return res.json() as Json;
  }

  /** Every entry of the stored list is a line of the list the model got, and each input + reason is once. */
  function expectListed(user: string, missing: { input: string; reason: string }[]): void {
    const section = MISSING(user);
    for (const m of missing) expect(section).toContain(`- ${m.input}: ${m.reason}`);
    if (missing.length === 0) expect(section).toMatch(/none/);
    const keys = missing.map((m) => `${m.input}/${m.reason}`);
    expect(new Set(keys).size).toBe(keys.length);
  }

  // ---------------------------------------------------------------- H1 · AC-10

  it('H1 AC-10: the model gets these facts - and no patch text - inside untrusted blocks', async () => {
    const gh = new IssueGitHub({ 7: issue(7, 'ISSUETITLEMARK rate limit', 'ISSUEBODYMARK the public API is open') });
    const { app, llm } = await appWith({ github: gh });
    const clone = makeClone({ 'docs/spec.md': 'SPECMARK the limiter must keep 100 requests a minute' });
    const { pr } = await newPr({ title: 'TITLEMARK Add rate limiting', body: 'BODYMARK adds a limiter. Fixes #7', clonePath: clone });
    await storeIntent(pr.id, 'sha-1', 'INTENTMARK Add a limiter to the public API.', ['INSCOPEMARK limiter'], ['OUTSCOPEMARK billing']);
    await addReview(pr.id, '2026-12-01T10:00:00Z', [{ file: 'src/a.ts', startLine: 99 }]); // older: not the latest review
    await addReview(pr.id, '2026-12-02T10:00:00Z', [{ file: 'src/a.ts', startLine: 12 }]);
    await addAgent({ name: 'H1 agent', paths: ['docs/spec.md'] });

    const body = await generate(app, pr.id);
    const user = llm.user();
    const smart = (await app.inject({ method: 'GET', url: `/pulls/${pr.id}/smart-diff` })).json() as {
      groups: { role: string; files: { path: string; additions: number; deletions: number }[] }[];
    };

    // the PR title and description
    expect(user).toContain('TITLEMARK Add rate limiting');
    expect(user).toContain('BODYMARK adds a limiter');
    // the stored intent (intent, in scope, out of scope)
    for (const m of ['INTENTMARK Add a limiter', 'INSCOPEMARK limiter', 'OUTSCOPEMARK billing']) expect(user).toContain(m);
    // the blast radius summary, its changed symbols and its callers (file:line and the symbol they reach)
    expect(user).toContain(body.blast.summary);
    expect(user).toMatch(/limit[^\n]*src\/a\.ts|src\/a\.ts[^\n]*limit/);
    expect(user).toMatch(/useLimit[^\n]*src\/caller\.ts:33[^\n]*|src\/caller\.ts:33[^\n]*useLimit/);
    expect(user.split('\n').find((l) => l.includes('src/caller.ts:33'))).toContain('limit');
    // per changed file: path, Smart Diff role, additions and deletions, new-side ranges, finding lines of the latest review
    for (const g of smart.groups) {
      for (const f of g.files) {
        const line = user.split('\n').find((l) => l.startsWith(f.path));
        expect(line, f.path).toBeDefined();
        expect(line).toContain(g.role);
        expect(line).toContain(`+${f.additions}`);
        expect(line).toContain(`-${f.deletions}`);
      }
    }
    expect(user).toMatch(/src\/a\.ts[^\n]*\n[^\n]*\+10,7/);
    expect(user).toMatch(/finding lines?:[^\n]*\b12\b/);
    expect(user).not.toMatch(/finding lines?:[^\n]*\b99\b/);
    // the diff totals: 3 files, +6, -21
    const totals = sectionOf(user, 'totals');
    for (const n of ['3', '6', '21']) expect(totals).toMatch(new RegExp(`\\b${n}\\b`));
    // the linked issue: number, title, body - in one block of its own
    const issueBlock = blocksOf(user).find((b) => b.inner.includes('ISSUETITLEMARK'))!;
    expect(issueBlock.inner).toMatch(/#7\b/);
    expect(issueBlock.inner).toContain('ISSUEBODYMARK');
    expect(issueBlock.inner).not.toContain('BODYMARK adds');
    // the spec documents, and the (empty) missing-input list
    const specBlock = blocksOf(user).find((b) => b.inner.includes('SPECMARK'))!;
    expect(specBlock.source).toContain('docs/spec.md');
    expect(body.missing_inputs).toEqual([]);
    expectListed(user, []);

    // untrusted texts only between delimiters; no line of the patches
    const outside = outsideBlocks(user);
    for (const m of ['TITLEMARK', 'BODYMARK', 'INTENTMARK', 'INSCOPEMARK', 'ISSUETITLEMARK', 'ISSUEBODYMARK', 'SPECMARK']) {
      expect(outside, m).not.toContain(m);
    }
    expect(llm.messages().map((m) => m.content).join('\n')).not.toContain('_ZQ');
    expect(llm.calls).toHaveLength(1);
  });

  // ---------------------------------------------------------------- H2 · AC-13

  it('H2 AC-13: "fixes #7, see #9" asks GitHub for issue 7 only, in the PR\'s repository, and its text is in the messages', async () => {
    const gh = new IssueGitHub({ 7: issue(7, 'SEVENTITLE', 'SEVENBODY'), 9: issue(9, 'NINETITLE', 'NINEBODY') });
    const { app, llm } = await appWith({ github: gh });
    const { pr, repo } = await newPr({ body: 'fixes #7, see #9' });

    const body = await generate(app, pr.id);
    expect(gh.asked).toEqual([{ repo: { owner: 'acme', name: repo.name }, n: 7 }]);
    const user = llm.user();
    expect(user).toContain('SEVENTITLE');
    expect(user).toContain('SEVENBODY');
    expect(user).not.toContain('NINETITLE');
    expect(user).not.toContain('NINEBODY');
    expect(body.missing_inputs).not.toContainEqual(expect.objectContaining({ input: 'linked_issue' }));

    // read during the generation: a new generation asks again
    await generate(app, pr.id);
    expect(gh.asked.map((a) => a.n)).toEqual([7, 7]);
  });

  it('H2 AC-13: the first #N wins, whatever its place; a description with none asks nothing and lists not_referenced', async () => {
    const gh = new IssueGitHub({ 9: issue(9, 'NINETITLE', 'NINEBODY'), 7: issue(7, 'SEVENTITLE', 'SEVENBODY') });
    const { app, llm } = await appWith({ github: gh });
    const first = await newPr({ body: 'see #9 and then fixes #7' });
    await generate(app, first.pr.id);
    expect(gh.asked.map((a) => a.n)).toEqual([9]);
    expect(llm.user()).toContain('NINETITLE');
    expect(llm.user()).not.toContain('SEVENTITLE');

    gh.asked.length = 0;
    const none = await newPr({ body: 'no reference here, only text' });
    const body = await generate(app, none.pr.id);
    expect(gh.asked).toEqual([]);
    expect(body.missing_inputs).toContainEqual({ input: 'linked_issue', reason: 'not_referenced' });
    expectListed(llm.user(1), body.missing_inputs);
  });

  // ---------------------------------------------------------------- H3 · AC-14

  it('H3 AC-14: documents of every enabled agent and its active skills, each path once, in the order of the AC, from the clone', async () => {
    const docs = ['a1', 's6', 's2', 'b1', 'shared', 's1', 'same1', 'same2', 'disabled', 's4', 's5'].map((n) => `docs/${n}.md`);
    const text = (p: string) => `# ${p}\nSPEC-${p} read from the clone`;
    const clone = makeClone(Object.fromEntries(docs.map((p) => [p, text(p)])));
    const gh = new IssueGitHub();
    const { app, llm } = await appWith({ github: gh });
    const { pr } = await newPr({ clonePath: clone });

    // names Alpha < Bravo < Same = Same (ties by id: ...a1 before ...a2; ...a2 is made first) ; Off is disabled
    const [s6, s2, s4off, s5linkoff, s1] = [
      await addSkill({ paths: ['docs/s6.md'] }),
      await addSkill({ paths: ['docs/s2.md'] }),
      await addSkill({ paths: ['docs/s4.md'], enabled: false }), // an inactive skill
      await addSkill({ paths: ['docs/s5.md'] }), // linked, but the link is off
      await addSkill({ paths: ['docs/s1.md', 'docs/shared.md'] }),
    ];
    await addAgent({ name: 'H3 Same', id: '00000000-0000-4000-8000-0000000000a2', paths: ['docs/same2.md'] });
    await addAgent({ name: 'H3 Same', id: '00000000-0000-4000-8000-0000000000a1', paths: ['docs/same1.md'] });
    const bravo = await addAgent({ name: 'H3 Bravo', paths: ['docs/b1.md', 'docs/shared.md'] });
    const alpha = await addAgent({ name: 'H3 Alpha', paths: ['docs/a1.md'] });
    await addAgent({ name: 'H3 Off', paths: ['docs/disabled.md'], enabled: false });
    await link(alpha.id, s2.id, 1); // the order of the links, not the order they were made in
    await link(alpha.id, s6.id, 0);
    await link(alpha.id, s4off.id, 2);
    await link(alpha.id, s5linkoff.id, 3, false);
    await link(bravo.id, s1.id, 0);

    const body = await generate(app, pr.id);
    const expected = ['a1', 's6', 's2', 'b1', 'shared', 's1', 'same1', 'same2'].map((n) => `docs/${n}.md`);
    expect(body.specs_used.map((s: Json) => s.path)).toEqual(expected);
    expect(body.specs_skipped).toEqual([]);
    // C-5: tokens of the block as sent, counted with the server tokenizer
    for (const s of body.specs_used as { path: string; tokens: number }[]) {
      expect(s.tokens).toBe(count(blockOf(s.path, text(s.path))));
    }
    // sent in that order, once each, with the text of the clone
    const user = llm.user();
    const at = expected.map((p) => user.indexOf(`project-context:${p}`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(user.match(/project-context:docs\/shared\.md/g)).toHaveLength(1);
    for (const p of expected) expect(user).toContain(text(p));
    for (const p of ['disabled', 's4', 's5']) expect(user).not.toContain(`docs/${p}.md`);
    expect(body.missing_inputs).not.toContainEqual(expect.objectContaining({ input: 'specs' }));
  });

  // ---------------------------------------------------------------- H4 · AC-15

  it('H4 AC-15: one present, one missing and one 3 MiB document: 1 used; missing and too_large skipped; the model is still called', async () => {
    const clone = makeClone({ 'docs/present.md': '# present\nPRESENT-TEXT', 'docs/huge.md': Buffer.alloc(3 * MiB, 'a') });
    const { app, llm } = await appWith();
    const { pr } = await newPr({ clonePath: clone });
    await addAgent({ name: 'H4 agent', paths: ['docs/present.md', 'docs/missing.md', 'docs/huge.md'] });

    const body = await generate(app, pr.id);
    expect(body.specs_used).toHaveLength(1);
    expect(body.specs_used[0]).toEqual({ path: 'docs/present.md', tokens: count(blockOf('docs/present.md', '# present\nPRESENT-TEXT')) });
    expect(body.specs_skipped).toEqual([
      { path: 'docs/missing.md', reason: 'missing' },
      { path: 'docs/huge.md', reason: 'too_large' },
    ]);
    expect(llm.calls).toHaveLength(1);
    expect(llm.user()).toContain('PRESENT-TEXT');
    expect(llm.user()).not.toContain('aaaaaaaaaaaaaaaa');
    // a document was attached: the specs input is not missing
    expect(body.missing_inputs).not.toContainEqual(expect.objectContaining({ input: 'specs' }));
    expect((await get(app, pr.id)).json()).toEqual(body);
  });

  it('H4 AC-15: a folder, a file that is not text and a path out of the clone are unreadable, and nothing outside the clone is read', async () => {
    const outside = path.join(tmpRoot, 'outside.md');
    fs.writeFileSync(outside, 'OUTSIDEMARK secret');
    const clone = makeClone({ 'docs/dir': null, 'docs/binary.md': Buffer.from([0xff, 0xfe, 0x00, 0xfd]), 'docs/ok.md': 'OKTEXT' });
    const { app, llm } = await appWith();
    const { pr } = await newPr({ clonePath: clone });
    await addAgent({ name: 'H4 odd', paths: ['docs/dir', 'docs/binary.md', '../outside.md', 'docs/ok.md'] });

    const body = await generate(app, pr.id);
    expect(body.specs_used.map((s: Json) => s.path)).toEqual(['docs/ok.md']);
    expect(body.specs_skipped).toEqual([
      { path: 'docs/dir', reason: 'unreadable' },
      { path: 'docs/binary.md', reason: 'unreadable' },
      { path: '../outside.md', reason: 'unreadable' },
    ]);
    expect(llm.messages().map((m) => m.content).join('\n')).not.toContain('OUTSIDEMARK');
  });

  it('H4 AC-15: a repo with no clone, or a clone folder that is gone, leaves every attached document out as missing', async () => {
    const { app, llm } = await appWith();
    const noClone = await newPr({ clonePath: null });
    const gone = await newPr({ clonePath: path.join(tmpRoot, 'no-such-clone') });
    await addAgent({ name: 'H4 none', paths: ['docs/a.md', 'docs/b.md'] });

    for (const [i, { pr }] of [noClone, gone].entries()) {
      const body = await generate(app, pr.id);
      expect(body.specs_used).toEqual([]);
      expect(body.specs_skipped).toEqual([
        { path: 'docs/a.md', reason: 'missing' },
        { path: 'docs/b.md', reason: 'missing' },
      ]);
      expect(llm.calls).toHaveLength(i + 1); // the brief is made without them
      expect(body.missing_inputs).not.toContainEqual(expect.objectContaining({ input: 'specs' }));
    }
  });

  // ---------------------------------------------------------------- H9 · AC-29 (and H7, the reasons)

  it('H9 AC-29: the GitHub mock throws, then returns 404: a brief is returned each time, with the matching reason', async () => {
    const gh = new IssueGitHub({ 7: new Error('ECONNRESET network down') });
    const { app, llm } = await appWith({ github: gh });
    const { pr } = await newPr({ body: 'Fixes #7' });

    const first = await generate(app, pr.id);
    expect(first.missing_inputs).toContainEqual({ input: 'linked_issue', reason: 'github_unavailable' });
    expect(llm.user(0)).not.toContain('Issue #7');
    expectListed(llm.user(0), first.missing_inputs);

    gh.issues[7] = notFound();
    const second = await generate(app, pr.id);
    expect(second.missing_inputs).toContainEqual({ input: 'linked_issue', reason: 'not_found' });
    expect(second.missing_inputs).not.toContainEqual({ input: 'linked_issue', reason: 'github_unavailable' });
    expectListed(llm.user(1), second.missing_inputs);

    expect(llm.calls).toHaveLength(2); // the generation went on without the issue both times
    expect(gh.asked.map((a) => a.n)).toEqual([7, 7]);
    expect((await get(app, pr.id)).json()).toEqual(second);
  });

  it.each([
    ['no GitHub token', null],
    ['a rate limit (403)', new IssueGitHub({ 7: Object.assign(new Error('API rate limit exceeded'), { status: 403 }) })],
    ['a server error (502)', new IssueGitHub({ 7: Object.assign(new Error('Bad Gateway'), { status: 502 }) })],
  ])('H9 AC-29: %s is linked_issue / github_unavailable and the brief is still returned', async (_name, github) => {
    const { app, llm } = await appWith({ github: github as GitHubClient | null });
    const { pr } = await newPr({ body: 'Fixes #7' });
    const body = await generate(app, pr.id);
    expect(body.missing_inputs).toContainEqual({ input: 'linked_issue', reason: 'github_unavailable' });
    expect(llm.calls).toHaveLength(1);
    expectListed(llm.user(), body.missing_inputs);
  });

  it('H9 AC-29: an issue that exists is read; its body may be empty', async () => {
    const gh = new IssueGitHub({ 7: { number: 7, title: 'TITLE-ONLY-ISSUE', body: null, state: 'open' } });
    const { app, llm } = await appWith({ github: gh });
    const { pr } = await newPr({ body: 'Fixes #7' });
    const body = await generate(app, pr.id);
    expect(llm.user()).toContain('TITLE-ONLY-ISSUE');
    expect(body.missing_inputs).not.toContainEqual(expect.objectContaining({ input: 'linked_issue' }));
  });

  // ---------------------------------------------------------------- H7 · AC-18 (int)

  it('H7 AC-18: no #N and no attached document: linked_issue / not_referenced and specs / none_attached, stored and told to the model', async () => {
    const { app, llm } = await appWith();
    const { pr } = await newPr({ body: 'Adds a limiter.' });
    await storeIntent(pr.id, 'sha-1', 'Add a limiter.', [], []);
    const body = await generate(app, pr.id);
    expect(body.missing_inputs).toEqual([
      { input: 'linked_issue', reason: 'not_referenced' },
      { input: 'specs', reason: 'none_attached' },
    ]);
    expectListed(llm.user(), body.missing_inputs);
  });

  it('H7 AC-18: a 404 issue and attached documents: only linked_issue / not_found is listed', async () => {
    const clone = makeClone({ 'docs/a.md': 'A' });
    const { app, llm } = await appWith({ github: new IssueGitHub() });
    const { pr } = await newPr({ body: 'Fixes #5', clonePath: clone });
    await storeIntent(pr.id, 'sha-1', 'Add a limiter.', [], []);
    await addAgent({ name: 'H7 agent', paths: ['docs/a.md'] });
    const body = await generate(app, pr.id);
    expect(body.missing_inputs).toEqual([{ input: 'linked_issue', reason: 'not_found' }]);
    expectListed(llm.user(), body.missing_inputs);
  });

  // ---------------------------------------------------------------- H10 · NFR-2 (int)

  it('H10 NFR-2: a real input just over 8 000 tokens: the messages the model gets total <= 8 000 (real cl100k_base)', async () => {
    const { app, llm } = await appWith();
    // calibrate the part of the input that is not the description
    const small = await newPr({ body: words(10, 'd') });
    await storeIntent(small.pr.id, 'sha-1', 'Add a limiter.', [], []);
    await generate(app, small.pr.id);
    const base = totalTokens(llm.messages(0)) - count(words(10, 'd'));

    const bodyFor = (tokens: number): string => {
      let n = 10;
      while (count(words(n, 'd')) < tokens) n += 5;
      return words(n, 'd');
    };
    // just over: about 150 tokens above the budget
    const over = await newPr({ body: bodyFor(8000 - base + 150) });
    await storeIntent(over.pr.id, 'sha-1', 'Add a limiter.', [], []);
    const overBody = await generate(app, over.pr.id);
    expect(totalTokens(llm.messages(1))).toBeLessThanOrEqual(8000);
    expect(overBody.missing_inputs).toContainEqual({ input: 'pr_description', reason: 'truncated' }); // it was over, and the description was cut
    expect(overBody.missing_inputs).not.toContainEqual({ input: 'diff', reason: 'truncated' }); // the next steps were not taken
    expect(llm.user(1)).toContain('d0 d1 d2'); // cut from its end
    expectListed(llm.user(1), overBody.missing_inputs);

    // just under: about 120 tokens below the budget, nothing is cut
    const under = await newPr({ body: bodyFor(8000 - base - 120) });
    await storeIntent(under.pr.id, 'sha-1', 'Add a limiter.', [], []);
    const underBody = await generate(app, under.pr.id);
    expect(totalTokens(llm.messages(2))).toBeLessThanOrEqual(8000);
    expect(underBody.missing_inputs.filter((m: Json) => m.reason === 'truncated')).toEqual([]);
    const underText = under.pr.body ?? '';
    expect(llm.user(2)).toContain(underText.slice(-12));  });

  it('H10 NFR-2 / EC-10: 1 000 files, a 50 KB description, a 30 KB issue, 300 callers and 20 documents of 2 000 tokens: <= 8 000, each cut listed', async () => {
    const bulk = Array.from({ length: 1000 }, (_, i) => ({
      path: `src/bulk/file-${String(i).padStart(4, '0')}.ts`,
      additions: 5,
      deletions: 2,
      patch: '@@ -10,3 +10,4 @@\n a',
    }));
    const gh = new IssueGitHub({ 7: issue(7, 'Big issue', words(6000, 'i').slice(0, 30_000)) });
    const { app, llm } = await appWith({ github: gh, intel: fakeIntel(300) });
    const docPaths = Array.from({ length: 20 }, (_, i) => `docs/spec-${String(i).padStart(2, '0')}.md`);
    const docText = (p: string): string => {
      let n = 1;
      while (count(blockOf(p, words(n, 'x'))) < 2000) n = Math.ceil(n * 1.1) + 1;
      return words(n, 'x');
    };
    const clone = makeClone(Object.fromEntries(docPaths.map((p) => [p, docText(p)])));
    const { pr } = await newPr({ body: `Fixes #7. ${words(9000, 'd')}`.slice(0, 50_000), files: bulk, clonePath: clone });
    await addAgent({ name: 'H10 agent', paths: docPaths });

    const body = await generate(app, pr.id);
    const user = llm.user();
    expect(totalTokens(llm.messages())).toBeLessThanOrEqual(8000);
    // every shortened input is listed, once
    const truncated = body.missing_inputs.filter((m: Json) => m.reason === 'truncated').map((m: Json) => m.input).sort();
    expect(truncated).toEqual(['blast', 'diff', 'linked_issue', 'pr_description']);
    expectListed(user, body.missing_inputs);
    // whole files from the end, and one "+K more files" line in their place
    const listed = user.match(/^src\/bulk\/file-\d{4}\.ts /gm) ?? [];
    const more = /^\+(\d+) more files$/m.exec(user);
    expect(more).not.toBeNull();
    expect(listed.length + Number(more![1])).toBe(1000);
    expect(user.match(/more files/g)).toHaveLength(1);
    // the documents get only what the facts left: here nothing
    expect((body.specs_used as Json[]).length + (body.specs_skipped as Json[]).length).toBe(20);
    expect(body.specs_used).toEqual([]);
    expect((body.specs_skipped as Json[]).every((s) => s.reason === 'over_budget')).toBe(true);
    expect((body.specs_skipped as Json[]).map((s) => s.path)).toEqual(docPaths);
  });

  it('H10 NFR-2 / AC-17: 20 documents of 2 000 tokens and small facts: the first ones that fit are sent, the rest are over_budget, total <= 8 000', async () => {
    const docPaths = Array.from({ length: 20 }, (_, i) => `docs/spec-${String(i).padStart(2, '0')}.md`);
    const texts = new Map<string, string>();
    for (const p of docPaths) {
      let n = 1;
      while (count(blockOf(p, words(n, 'x'))) < 2000) n = Math.ceil(n * 1.1) + 1;
      texts.set(p, words(n, 'x'));
    }
    const clone = makeClone(Object.fromEntries([...texts]));
    const { app, llm } = await appWith();
    const { pr } = await newPr({ clonePath: clone });
    await addAgent({ name: 'H10 twenty', paths: docPaths });

    const body = await generate(app, pr.id);
    const used = body.specs_used as { path: string; tokens: number }[];
    const skipped = body.specs_skipped as { path: string; reason: string }[];
    const total = totalTokens(llm.messages());
    expect(total).toBeLessThanOrEqual(8000);
    expect(used.length).toBeGreaterThanOrEqual(1);
    expect(used.length).toBeLessThan(20);
    expect(used.map((s) => s.path)).toEqual(docPaths.slice(0, used.length)); // the order of AC-14
    expect(skipped.every((s) => s.reason === 'over_budget')).toBe(true);
    expect(skipped.map((s) => s.path)).toEqual(docPaths.slice(used.length));
    for (const s of used) expect(s.tokens).toBe(count(blockOf(s.path, texts.get(s.path)!)));
    // the first one left out would not have fitted the tokens left
    expect(total + count(blockOf(docPaths[used.length]!, texts.get(docPaths[used.length]!)!))).toBeGreaterThan(8000);
    // sent whole
    for (const s of used) expect(llm.user()).toContain(texts.get(s.path)!);
    for (const s of skipped) expect(llm.user()).not.toContain(`project-context:${s.path}`);
  });

  // ---------------------------------------------------------------- H11 · NFR-3

  it('H11 NFR-3: one brief.prompt and one brief.generated per generation, with the counts and without any PR, issue, spec or intent text', async () => {
    const gh = new IssueGitHub({ 7: issue(7, 'ISSUETITLEMARK', 'ISSUEBODYMARK') });
    const { app, llm } = await appWith({ github: gh });
    const clone = makeClone({ 'docs/spec.md': 'SPECMARK text of the document' });
    const { pr } = await newPr({ title: 'TITLEMARK Add rate limiting', body: 'DESCMARK adds a limiter. Fixes #7', clonePath: clone });
    await storeIntent(pr.id, 'sha-1', 'INTENTMARK Add a limiter.', ['INSCOPEMARK'], ['OUTSCOPEMARK']);
    await addAgent({ name: 'H11 agent', paths: ['docs/spec.md'] });
    const logs = capture();

    const record = await app.container.brief.generate(workspaceId, pr.id, logs.log);
    expect(record.summary).toBe(GOOD.summary);
    const prompts = logs.of('brief.prompt');
    const generated = logs.of('brief.generated');
    expect(prompts).toHaveLength(1);
    expect(generated).toHaveLength(1);

    // brief.prompt: the tokens of each input section and the total (of the messages the model got)
    const prompt = prompts[0]!;
    expect(prompt.total_tokens).toBe(totalTokens(llm.messages()));
    expect(prompt.total_tokens).toBeLessThanOrEqual(8000);
    const sections = prompt.sections as { name: string; tokens: number }[];
    expect(sections.length).toBeGreaterThan(3);
    const user = llm.user();
    for (const s of sections) {
      expect(Number.isInteger(s.tokens)).toBe(true);
      expect(s.tokens).toBeGreaterThan(0);
      if (s.name !== 'system') expect(user).toContain(`## ${s.name}\n`);
    }
    expect(sections.map((s) => s.name)).toContain('system');

    // brief.generated: provider, model, attempts, tokens in and out, cost, dropped counts, duration
    const gen = generated[0]!;
    expect(gen).toMatchObject({
      provider: 'openai',
      model: 'gpt-4.1',
      attempts: 1,
      tokens_in: 100,
      tokens_out: 40,
      cost_usd: 0.002,
      dropped: { risks: 0, review_focus: 0 },
    });
    expect(typeof gen.duration_ms).toBe('number');
    expect(gen.duration_ms).toBeGreaterThanOrEqual(0);

    // no text of the PR, the issue, the spec or the intent in either record
    const json = JSON.stringify([...prompts, ...generated]);
    for (const m of ['TITLEMARK', 'DESCMARK', 'ISSUETITLEMARK', 'ISSUEBODYMARK', 'SPECMARK', 'INTENTMARK', 'INSCOPEMARK', 'OUTSCOPEMARK', 'adds a limiter']) {
      expect(json, m).not.toContain(m);
    }
  });

  it('H11 NFR-3: a generation whose model call fails still writes one brief.prompt and one brief.generated (the unknown counts are null)', async () => {
    const llm = new StubLLM();
    llm.failWith = new Error('upstream 503');
    const { app } = await appWith({ llm });
    const { pr } = await newPr({ body: 'DESCMARK a limiter' });
    const logs = capture();

    await expect(app.container.brief.generate(workspaceId, pr.id, logs.log)).rejects.toMatchObject({ code: 'brief_failed' });
    expect(logs.of('brief.prompt')).toHaveLength(1);
    const generated = logs.of('brief.generated');
    expect(generated).toHaveLength(1);
    expect(generated[0]).toMatchObject({ provider: 'openai', model: 'gpt-4.1', tokens_in: null, tokens_out: null, cost_usd: null });
    expect(typeof generated[0]!.duration_ms).toBe('number');
    expect(JSON.stringify(logs.all.filter((r) => r.msg.startsWith('brief.')))).not.toContain('DESCMARK');
  });

  it('H11 NFR-3: a request that joins a generation already running logs nothing; the generation logs once', async () => {
    const llm = new StubLLM();
    let release!: () => void;
    llm.gate = new Promise<void>((r) => (release = r));
    const { app } = await appWith({ llm });
    const { pr } = await newPr();
    const first = capture();
    const second = capture();

    const p1 = app.container.brief.generate(workspaceId, pr.id, first.log);
    for (let i = 0; i < 400 && llm.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    expect(llm.calls).toHaveLength(1); // the first one is waiting for the model
    const p2 = app.container.brief.generate(workspaceId, pr.id, second.log);
    await new Promise((r) => setTimeout(r, 300));
    release();
    await Promise.all([p1, p2]);

    expect(llm.calls).toHaveLength(1);
    expect(first.of('brief.prompt')).toHaveLength(1);
    expect(first.of('brief.generated')).toHaveLength(1);
    expect(second.of('brief.prompt')).toHaveLength(0);
    expect(second.of('brief.generated')).toHaveLength(0);
  });

  it('H11 NFR-3: a generation that never reaches the model (no key) writes neither record', async () => {
    const { app } = await appWith({ llm: new StubLLM() });
    const { pr } = await newPr();
    const put = await app.inject({ method: 'PUT', url: '/settings', payload: { feature_models: { risk_brief: { provider: 'anthropic', model: 'claude-x' } } } });
    expect(put.statusCode).toBe(200);
    const logs = capture();
    try {
      await expect(app.container.brief.generate(workspaceId, pr.id, logs.log)).rejects.toMatchObject({ code: 'brief_model_unconfigured' });
      expect(logs.of('brief.prompt')).toHaveLength(0);
      expect(logs.of('brief.generated')).toHaveLength(0);
    } finally {
      await pg.handle.db.delete(t.settings).where(eq(t.settings.key, 'feature_models'));
    }
  });
});
