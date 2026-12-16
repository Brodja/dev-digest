// Covers:
// - AC-1, C-1, C-2 (H1, H15, H16): agentIds -> 3 running runs in the requested order (disabled agent allowed, repeated id once), response fields, answered before any review ends
// - AC-2, U-5 (H2): [] / agentIds + all / agentIds + agentId -> 422, a known + an unknown id -> 404, a non-uuid id -> 422; no run row, 0 model calls
// - AC-3, NFR-1 (H3, H12): agentIds and `all` -> n review calls pending at once, the diff loaded once, the intent classified once; a failing intent -> reviews still run, no intent block
// - AC-4 (H4): one agent answers, one throws, one is cancelled -> done with findings / failed with the error text / cancelled
// - AC-5 (H5): a late answer, a late error, a cancel while the intent is held, finishAgentRun on a cancelled row, a cancel after finish
// - AC-6, U-2, NFR-1 (H6, H12): no stored files -> files and description fetched from GitHub and only inside the untrusted blocks; a failing / empty GitHub, or only files without a patch (binary) -> all runs `failed` ("Failed to load PR diff"), 0 review calls, 0 intent calls; two parallel launches store each file once; GET /pulls/:id still stores files, commits, body
// - AC-7 (H7): two launches on one PR (the second while the first is held) -> two ids, each run reads only its own columns, the first one unchanged
// - NFR-2 (H13): agentId and `all` -> no multi_agent_run_id, no multi-agent run, runs without a link; agentId on a PR without files ends done with no GitHub fetch
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { and, count, eq, inArray } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { StubLLM, gate, type StubAnswer } from './helpers/eval-stub.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider, MockWebFetchClient } from '../src/adapters/mocks.js';
import type { StructuredRequest, StructuredResult } from '@devdigest/shared';
import { INTENT_FIXTURE } from './setup/intent-mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

type Obj = Record<string, unknown>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const HIT = { file: 'src/config.ts', start_line: 11, end_line: 11 }; // inside the default mock diff

/** The intent classifier model: counts its calls, may be held on a gate or fail. */
class IntentStub extends MockLLMProvider {
  intentCalls = 0;
  hold: Promise<void> | null = null;
  fail = false;
  constructor() {
    super('openrouter' as never, { structuredBySchema: { pr_intent: INTENT_FIXTURE } });
  }
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    if (req.schemaName === 'pr_intent') {
      this.intentCalls += 1;
      if (this.hold) await this.hold;
      if (this.fail) throw new Error('intent model is down');
    }
    return super.completeStructured(req);
  }
}

/** GitHub double: counts getPullRequest, may fail or return a chosen detail. */
class GhStub extends MockGitHubClient {
  prCalls = 0;
  failWith: Error | null = null;
  constructor(detail?: ConstructorParameters<typeof MockGitHubClient>[0]) {
    super(detail);
  }
  override async getPullRequest(...args: Parameters<MockGitHubClient['getPullRequest']>) {
    this.prCalls += 1;
    if (this.failWith) throw this.failWith;
    return super.getPullRequest(...args);
  }
}

const FETCHED = {
  detail: {
    body: 'FETCHED-DESCRIPTION-MARKER please review',
    files: [
      { path: 'src/fetched-a.ts', additions: 1, deletions: 0, patch: '@@ -1,1 +1,2 @@\n ctx\n+added a' },
      { path: 'src/fetched-b.ts', additions: 1, deletions: 0, patch: '@@ -1,1 +1,2 @@\n ctx\n+added b' },
    ],
    files_count: 2,
  },
};

d('multi-agent launch (Testcontainers pg)', () => {
  let pg: PgFixture;
  let db: PgFixture['handle']['db'];
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;
  let ws: string;
  let stub: StubLLM;
  let intent: IntentStub;
  let gh: GhStub;
  let git: MockGitClient;
  let seq = 0;
  const releases: Array<() => void> = [];
  const disabledByTest: string[] = [];

  const hold = () => {
    const g = gate();
    releases.push(g.release);
    return g;
  };

  async function makeApp(o: { diff?: string; github?: GhStub } = {}) {
    stub = new StubLLM();
    intent = new IntentStub();
    gh = o.github ?? new GhStub();
    git = new MockGitClient(o.diff !== undefined ? { diff: o.diff } : {});
    app = await buildApp({
      config: config(),
      db,
      overrides: {
        embedder: new MockEmbedder(),
        git,
        github: gh,
        web: new MockWebFetchClient(),
        llm: { openai: stub, openrouter: intent },
        secrets: { get: async () => undefined },
      },
    });
    return app;
  }

  const newAgent = async (o: { enabled?: boolean; name?: string } = {}) => {
    const n = seq++;
    const [a] = await db
      .insert(t.agents)
      .values({ workspaceId: ws, name: o.name ?? `launch-agent-${n}`, provider: 'openai', model: `model-${n}`, systemPrompt: 'SYS', enabled: o.enabled ?? true })
      .returning();
    return a!;
  };

  async function newPr(o: { files?: boolean } = {}) {
    const n = seq++;
    const [repo] = await db.insert(t.repos).values({ workspaceId: ws, owner: 'acme', name: `ln-${n}`, fullName: `acme/ln-${n}` }).returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({ workspaceId: ws, repoId: repo!.id, number: 200 + n, title: `Launch PR ${n}`, author: 'a', branch: 'b', base: 'main', headSha: 'abc', body: 'stored body' })
      .returning();
    if (o.files !== false) {
      await db.insert(t.prFiles).values({ prId: pr!.id, path: 'src/config.ts', patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "x",\n   redisUrl: x,' });
    }
    return pr!;
  }

  const launch = (prId: string, payload: Obj) => app!.inject({ method: 'POST', url: `/pulls/${prId}/review`, payload });
  const getRun = async (id: string) => (await app!.inject({ method: 'GET', url: `/multi-agent-runs/${id}` })).json();
  async function waitFor(fn: () => Promise<boolean> | boolean, what = 'condition') {
    for (let i = 0; i < 400; i++) {
      if (await fn()) return;
      await sleep(25);
    }
    throw new Error(`${what} not reached`);
  }
  const runRows = (ids: string[]) => db.select().from(t.agentRuns).where(inArray(t.agentRuns.id, ids));
  const statuses = async (ids: string[]) => {
    const rows = await runRows(ids);
    return ids.map((id) => rows.find((r) => r.id === id)!.status);
  };
  const waitTerminal = (ids: string[]) =>
    waitFor(async () => (await statuses(ids)).every((s) => s === 'done' || s === 'failed' || s === 'cancelled'), 'terminal runs');
  /** The trace is the last write of a run (also after a cancel, once the late answer is handled). */
  const waitTrace = (ids: string[]) =>
    waitFor(async () => (await db.select().from(t.runTraces).where(inArray(t.runTraces.runId, ids))).length === ids.length, 'run traces');
  const waitCalls = (n: number) => waitFor(() => stub.calls.length >= n, `${n} review calls`);
  const textOf = (req: { messages: { content: unknown }[] }) => req.messages.map((m) => String(m.content)).join('\n');
  const blocks = (text: string) => [...text.matchAll(/<untrusted source="([^"]+)">\n([\s\S]*?)\n<\/untrusted>/g)].map((m) => ({ source: m[1]!, body: m[2]! }));
  const counts = async () => {
    const one = async (tbl: typeof t.multiAgentRuns | typeof t.agentRuns | typeof t.reviews) => (await db.select({ n: count() }).from(tbl))[0]!.n;
    return [await one(t.multiAgentRuns), await one(t.agentRuns), await one(t.reviews)];
  };

  beforeAll(async () => {
    pg = await startPg();
    db = pg.handle.db;
    await seed(db);
    const [w] = await db.select().from(t.workspaces).where(eq(t.workspaces.name, 'Default'));
    ws = (w ?? (await db.select().from(t.workspaces))[0]!).id;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const r of releases.splice(0)) r();
    if (intent) intent.hold = null;
    // let every background run end before the next app boots (a boot fails the `running` ones)
    await waitFor(async () => (await db.select({ n: count() }).from(t.agentRuns).where(eq(t.agentRuns.status, 'running')))[0]!.n === 0, 'no running runs').catch(() => undefined);
    await app?.close();
    app = undefined;
    if (disabledByTest.length) await db.update(t.agents).set({ enabled: true }).where(inArray(t.agents.id, disabledByTest.splice(0)));
  });
  afterAll(async () => {
    await pg?.stop();
  });

  // ---------------------------------------------------------------- AC-1 / C-1 / C-2
  it('AC-1 / C-1 / C-2 (H1, H15, H16): 3 ids (one disabled, one repeated) -> 3 running runs in the requested order, answered before any review ends', async () => {
    await makeApp();
    const [a1, a2] = [await newAgent(), await newAgent()];
    const off = await newAgent({ enabled: false });
    const pr = await newPr();
    const hold1 = hold();
    stub.handler = async () => {
      await hold1.promise;
      return { findings: [] };
    };

    const res = await launch(pr.id, { agentIds: [a2.id, a1.id, off.id, a1.id] });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['multi_agent_run_id', 'pr_id', 'reviews', 'runs']);
    expect(body.pr_id).toBe(pr.id);
    expect(body.reviews).toEqual([]);
    expect(body.runs.map((r: Obj) => r.agent_id)).toEqual([a2.id, a1.id, off.id]);
    expect(body.runs.map((r: Obj) => r.agent_name)).toEqual([a2.name, a1.name, off.name]);
    for (const r of body.runs) expect(Object.keys(r).sort()).toEqual(['agent_id', 'agent_name', 'run_id']);
    expect(typeof body.multi_agent_run_id).toBe('string');

    // no review has ended: the stub is held
    const run = await getRun(body.multi_agent_run_id);
    expect(run.columns.map((c: Obj) => c.run_id)).toEqual(body.runs.map((r: Obj) => r.run_id));
    expect(run.columns.map((c: Obj) => c.status)).toEqual(['running', 'running', 'running']);
    expect(run.agent_count).toBe(3);
    const rows = await db.select().from(t.agentRuns).where(eq(t.agentRuns.multiAgentRunId, body.multi_agent_run_id));
    expect(rows).toHaveLength(3);

    hold1.release();
    await waitTerminal(body.runs.map((r: Obj) => r.run_id as string));
  });

  // ---------------------------------------------------------------- AC-2 / U-5
  it('AC-2 / U-5 (H2): bad requests -> 422 / 422 / 422 / 404 / 422, no run row, 0 model calls', async () => {
    await makeApp();
    const a = await newAgent();
    const pr = await newPr();
    const before = await counts();
    const cases: Array<[Obj, number, string]> = [
      [{ agentIds: [] }, 422, 'validation_error'],
      [{ agentIds: [a.id], all: true }, 422, 'validation_error'],
      [{ agentIds: [a.id], agentId: a.id }, 422, 'validation_error'],
      [{ agentIds: [a.id, '00000000-0000-4000-8000-000000000001'] }, 404, 'not_found'],
      [{ agentIds: ['not-a-uuid'] }, 422, 'validation_error'],
    ];
    for (const [payload, status, code] of cases) {
      const res = await launch(pr.id, payload);
      expect([res.statusCode, res.json().error.code]).toEqual([status, code]);
    }
    expect(await counts()).toEqual(before);
    expect(stub.total).toBe(0);
    expect(intent.intentCalls).toBe(0);
  });

  // ---------------------------------------------------------------- AC-3 / NFR-1
  it('AC-3 / NFR-1 (H3, H12): agentIds -> 3 review calls pending at the same time, the diff loaded once, the intent classified once', async () => {
    await makeApp();
    const agents = [await newAgent(), await newAgent(), await newAgent()];
    const pr = await newPr();
    const diffSpy = vi.spyOn(git, 'diff');
    const hold1 = hold();
    stub.handler = async () => {
      await hold1.promise;
      return { findings: [] };
    };
    const res = await launch(pr.id, { agentIds: agents.map((a) => a.id) });
    expect(res.statusCode).toBe(200);
    await waitCalls(3);
    await sleep(100);
    expect(stub.calls).toHaveLength(3); // all pending together, none finished (held)
    expect(await statuses(res.json().runs.map((r: Obj) => r.run_id as string))).toEqual(['running', 'running', 'running']);
    expect(diffSpy).toHaveBeenCalledTimes(1);
    expect(intent.intentCalls).toBe(1);
    // the intent block reached the prompts
    expect(blocks(textOf(stub.calls[0]!)).map((b) => b.source)).toContain('pr-intent');
    hold1.release();
    await waitTerminal(res.json().runs.map((r: Obj) => r.run_id as string));
    expect(stub.calls).toHaveLength(3);
    expect(intent.intentCalls).toBe(1);
  });

  it('AC-3 (H3): `all` -> every enabled agent starts at once', async () => {
    await makeApp();
    const mine = [await newAgent(), await newAgent(), await newAgent()];
    const others = await db.select().from(t.agents).where(and(eq(t.agents.workspaceId, ws), eq(t.agents.enabled, true)));
    const mineIds = new Set(mine.map((a) => a.id));
    const toDisable = others.filter((a) => !mineIds.has(a.id)).map((a) => a.id);
    disabledByTest.push(...toDisable);
    if (toDisable.length) await db.update(t.agents).set({ enabled: false }).where(inArray(t.agents.id, toDisable));
    const pr = await newPr();
    const hold1 = hold();
    stub.handler = async () => {
      await hold1.promise;
      return { findings: [] };
    };
    const res = await launch(pr.id, { all: true });
    expect(res.statusCode).toBe(200);
    await waitCalls(3);
    await sleep(100);
    expect(stub.calls).toHaveLength(3);
    expect(intent.intentCalls).toBe(1);
    hold1.release();
    await waitTerminal(res.json().runs.map((r: Obj) => r.run_id as string));
  });

  it('AC-3 (H3): an intent that fails -> the 3 reviews still run, without an intent block', async () => {
    await makeApp();
    intent.fail = true;
    const agents = [await newAgent(), await newAgent(), await newAgent()];
    const pr = await newPr();
    const res = await launch(pr.id, { agentIds: agents.map((a) => a.id) });
    const ids = res.json().runs.map((r: Obj) => r.run_id as string);
    await waitTerminal(ids);
    expect(await statuses(ids)).toEqual(['done', 'done', 'done']);
    expect(stub.calls).toHaveLength(3);
    expect(intent.intentCalls).toBeLessThanOrEqual(1);
    for (const c of stub.calls) expect(blocks(textOf(c)).map((b) => b.source)).not.toContain('pr-intent');
  });

  // ---------------------------------------------------------------- AC-4
  it('AC-4 (H4): one answers, one throws, one is cancelled -> done with findings / failed with the error text / cancelled', async () => {
    await makeApp();
    const [a, b, c] = [await newAgent(), await newAgent(), await newAgent()];
    const pr = await newPr();
    const holdC = hold();
    stub.handler = async (_n, req) => {
      if (req.model === a.model) return { findings: [HIT], costUsd: 0.002 };
      if (req.model === b.model) throw new Error('provider exploded for B');
      await holdC.promise;
      return { findings: [HIT] };
    };
    const res = await launch(pr.id, { agentIds: [a.id, b.id, c.id] });
    const { runs, multi_agent_run_id: mid } = res.json();
    const [ra, rb, rc] = runs.map((r: Obj) => r.run_id as string);
    await waitCalls(3);
    await waitFor(async () => (await statuses([ra, rb])).every((s) => s !== 'running'), 'A and B ended');
    expect((await app!.inject({ method: 'POST', url: `/runs/${rc}/cancel` })).statusCode).toBe(200);
    holdC.release();
    await waitTerminal([ra, rb, rc]);
    await waitTrace([rc]);

    const run = await getRun(mid);
    const [ca, cb, cc] = run.columns;
    expect(ca).toMatchObject({ status: 'done', error: null, cost_usd: 0.002 });
    expect(ca.findings).toHaveLength(1);
    expect(typeof ca.duration_ms).toBe('number');
    expect(cb.status).toBe('failed');
    expect(cb.error).toContain('provider exploded for B');
    expect(cb.findings).toEqual([]);
    expect(cc.status).toBe('cancelled');
    expect(cc.findings).toEqual([]);
    expect(run.groups).toHaveLength(1);
    expect(run.groups[0].takes.map((x: Obj) => x.run_id)).toEqual([ra]);
  });

  // ---------------------------------------------------------------- AC-5
  it('AC-5 (a) (H5): a cancel while the model call is held, then a late answer with findings -> stays cancelled, no review, no finding', async () => {
    await makeApp();
    const a = await newAgent();
    const pr = await newPr();
    const hold1 = hold();
    stub.handler = async () => {
      await hold1.promise;
      return { findings: [HIT, { file: 'src/config.ts', start_line: 12, end_line: 12 }] };
    };
    const res = await launch(pr.id, { agentIds: [a.id] });
    const rid = res.json().runs[0].run_id as string;
    await waitCalls(1);
    await app!.inject({ method: 'POST', url: `/runs/${rid}/cancel` });
    hold1.release();
    await waitTrace([rid]);

    expect(await statuses([rid])).toEqual(['cancelled']);
    expect(await db.select().from(t.reviews).where(eq(t.reviews.runId, rid))).toEqual([]);
    expect(await db.select().from(t.findings).innerJoin(t.reviews, eq(t.reviews.id, t.findings.reviewId)).where(eq(t.reviews.prId, pr.id))).toEqual([]);
    const col = (await getRun(res.json().multi_agent_run_id)).columns[0];
    expect(col).toMatchObject({ status: 'cancelled', findings: [], verdict: null, score: null, cost_usd: null });
  });

  it('AC-5 (b) (H5): a late error after the cancel -> not `failed`', async () => {
    await makeApp();
    const a = await newAgent();
    const pr = await newPr();
    const hold1 = hold();
    stub.handler = async () => {
      await hold1.promise;
      throw new Error('late provider error');
    };
    const res = await launch(pr.id, { agentIds: [a.id] });
    const rid = res.json().runs[0].run_id as string;
    await waitCalls(1);
    await app!.inject({ method: 'POST', url: `/runs/${rid}/cancel` });
    hold1.release();
    await waitTrace([rid]);
    const [row] = await runRows([rid]);
    expect(row!.status).toBe('cancelled');
    expect(row!.error ?? '').not.toContain('late provider error');
  });

  it('AC-5 (c) (H5): a cancel while the intent stub is held -> 0 review calls for that agent', async () => {
    await makeApp();
    const hold1 = hold();
    intent.hold = hold1.promise;
    const a = await newAgent();
    const pr = await newPr();
    const res = await launch(pr.id, { agentIds: [a.id] });
    const rid = res.json().runs[0].run_id as string;
    await waitFor(() => intent.intentCalls === 1, 'intent call');
    await app!.inject({ method: 'POST', url: `/runs/${rid}/cancel` });
    hold1.release();
    await waitTrace([rid]);
    expect(stub.calls).toHaveLength(0);
    expect(await statuses([rid])).toEqual(['cancelled']);
  });

  it('AC-5 (d) (H5): finishAgentRun on a cancelled row stores nothing; a cancel after a finish leaves `done`', async () => {
    await makeApp();
    const a = await newAgent();
    const pr = await newPr();
    const repo = app!.container.reviewRepo;
    const created = await repo.createMultiAgentRun({ workspaceId: ws, prId: pr.id, agents: [{ agentId: a.id, provider: 'openai', model: 'm' }, { agentId: a.id, provider: 'openai', model: 'm' }] });
    const [r1, r2] = created.runIds as [string, string];
    const values = (runId: string) => ({
      review: { workspaceId: ws, prId: pr.id, agentId: a.id, runId, kind: 'review' as const, verdict: 'comment', summary: 's', score: 50, model: 'm' },
      findings: [{ id: 'f', severity: 'WARNING' as const, category: 'bug' as const, title: 't', file: 'src/config.ts', start_line: 11, end_line: 11, rationale: 'r', confidence: 0.9, kind: 'finding' as const }],
      run: { durationMs: 10, tokensIn: 1, tokensOut: 1, costUsd: 0.1, findingsCount: 1, grounding: '1/1 passed', score: 50, blockers: 0 },
    });

    expect(await repo.cancelRunIfRunning(r1)).toBe(true);
    expect(await repo.finishAgentRun(r1, values(r1))).toBeUndefined();
    expect(await db.select().from(t.reviews).where(eq(t.reviews.runId, r1))).toEqual([]);
    expect((await runRows([r1]))[0]).toMatchObject({ status: 'cancelled', costUsd: null, durationMs: null });
    // the guarded completeAgentRun does not overwrite either
    await repo.completeAgentRun(r1, { status: 'failed', durationMs: 1, tokensIn: 0, tokensOut: 0, costUsd: null, findingsCount: 0, grounding: '0/0 passed', error: 'late' });
    expect((await runRows([r1]))[0]).toMatchObject({ status: 'cancelled', error: null });

    const finished = await repo.finishAgentRun(r2, values(r2));
    expect(finished?.review.runId).toBe(r2);
    expect(finished?.findings).toHaveLength(1);
    expect(await repo.cancelRunIfRunning(r2)).toBe(false);
    expect((await runRows([r2]))[0]).toMatchObject({ status: 'done', costUsd: 0.1, durationMs: 10 });
    expect(await db.select().from(t.reviews).where(eq(t.reviews.runId, r2))).toHaveLength(1);
  });

  // ---------------------------------------------------------------- AC-6 / U-2
  it('AC-6 / U-2 (H6): a PR without stored files -> files and description from GitHub, only inside the untrusted blocks', async () => {
    await makeApp({ diff: '', github: new GhStub(FETCHED) });
    const [a, b] = [await newAgent(), await newAgent()];
    const pr = await newPr({ files: false });
    const res = await launch(pr.id, { agentIds: [a.id, b.id] });
    const ids = res.json().runs.map((r: Obj) => r.run_id as string);
    await waitTerminal(ids);
    expect(await statuses(ids)).toEqual(['done', 'done']);
    expect(gh.prCalls).toBe(1);
    expect(stub.calls).toHaveLength(2);
    for (const call of stub.calls) {
      const text = textOf(call);
      const bl = blocks(text);
      const diff = bl.find((x) => x.source === 'diff')!;
      expect(diff.body).toContain('src/fetched-a.ts');
      expect(diff.body).toContain('src/fetched-b.ts');
      expect(bl.find((x) => x.source === 'pr-description')!.body).toContain('FETCHED-DESCRIPTION-MARKER');
      const outside = text.replace(/<untrusted source="[^"]+">\n[\s\S]*?\n<\/untrusted>/g, '');
      for (const marker of ['src/fetched-a.ts', 'src/fetched-b.ts', 'FETCHED-DESCRIPTION-MARKER', 'added a']) expect(outside).not.toContain(marker);
      expect(call.messages[0]!.role).toBe('system');
      expect(String(call.messages[0]!.content)).not.toContain('FETCHED-DESCRIPTION-MARKER');
    }
    const stored = await db.select().from(t.prFiles).where(eq(t.prFiles.prId, pr.id));
    expect(stored.map((f) => f.path).sort()).toEqual(['src/fetched-a.ts', 'src/fetched-b.ts']);
  });

  it('AC-6 / NFR-1 (H6, H12): a GitHub that fails -> all agent runs `failed`, 0 review calls, 0 intent calls', async () => {
    const failing = new GhStub();
    failing.failWith = new Error('github is down');
    await makeApp({ diff: '', github: failing });
    const agents = [await newAgent(), await newAgent(), await newAgent()];
    const pr = await newPr({ files: false });
    const res = await launch(pr.id, { agentIds: agents.map((a) => a.id) });
    const ids = res.json().runs.map((r: Obj) => r.run_id as string);
    await waitTerminal(ids);
    const rows = await runRows(ids);
    expect(rows.map((r) => r.status)).toEqual(['failed', 'failed', 'failed']);
    for (const r of rows) expect(r.error!.startsWith('Failed to load PR diff')).toBe(true);
    expect(rows[0]!.error).toContain('github is down');
    expect(stub.total).toBe(0);
    expect(intent.intentCalls).toBe(0);
    const run = await getRun(res.json().multi_agent_run_id);
    expect(run.columns.map((c: Obj) => c.status)).toEqual(['failed', 'failed', 'failed']);
    expect(run.groups).toEqual([]);
  });

  it('AC-6 (H6): a GitHub that returns no changed file either -> all runs `failed`, 0 review calls', async () => {
    await makeApp({ diff: '', github: new GhStub({ detail: { files: [], files_count: 0 } }) });
    const a = await newAgent();
    const pr = await newPr({ files: false });
    const res = await launch(pr.id, { agentIds: [a.id] });
    const ids = res.json().runs.map((r: Obj) => r.run_id as string);
    await waitTerminal(ids);
    const [row] = await runRows(ids);
    expect(row!.status).toBe('failed');
    expect(row!.error!.startsWith('Failed to load PR diff')).toBe(true);
    expect(stub.total).toBe(0);
  });

  it('AC-6 / NFR-1: a PR with only binary files (no patch, stored or on GitHub) -> all runs `failed`, 0 model calls', async () => {
    const binary = [
      { path: 'assets/logo.png', additions: 0, deletions: 0, patch: null },
      { path: 'assets/font.woff2', additions: 0, deletions: 0, patch: null },
    ];
    await makeApp({ diff: '', github: new GhStub({ detail: { files: binary, files_count: 2 } }) });
    const [a, b] = [await newAgent(), await newAgent()];
    const pr = await newPr({ files: false });
    await db.insert(t.prFiles).values(binary.map((f) => ({ ...f, prId: pr.id })));
    const res = await launch(pr.id, { agentIds: [a.id, b.id] });
    const ids = res.json().runs.map((r: Obj) => r.run_id as string);
    await waitTerminal(ids);
    // files without a patch give an empty diff: the launch asks GitHub, then fails instead of approving
    expect(gh.prCalls).toBe(1);
    const rows = await runRows(ids);
    expect(rows.map((r) => r.status)).toEqual(['failed', 'failed']);
    for (const r of rows) expect(r.error!.startsWith('Failed to load PR diff')).toBe(true);
    expect(stub.total).toBe(0);
    expect(intent.intentCalls).toBe(0);
  });

  it('AC-6 (H6): two parallel launches store each file once; GET /pulls/:id still stores files, commits and the body', async () => {
    await makeApp({ diff: '', github: new GhStub(FETCHED) });
    const [a, b] = [await newAgent(), await newAgent()];
    const pr = await newPr({ files: false });
    const [r1, r2] = await Promise.all([launch(pr.id, { agentIds: [a.id] }), launch(pr.id, { agentIds: [b.id] })]);
    const ids = [...r1.json().runs, ...r2.json().runs].map((r: Obj) => r.run_id as string);
    await waitTerminal(ids);
    const files = await db.select().from(t.prFiles).where(eq(t.prFiles.prId, pr.id));
    expect(files.map((f) => f.path).sort()).toEqual(['src/fetched-a.ts', 'src/fetched-b.ts']);
    const commits = await db.select().from(t.prCommits).where(eq(t.prCommits.prId, pr.id));
    expect(commits).toHaveLength(1);

    // the PR page path keeps storing files, commits and body
    const pr2 = await newPr({ files: false });
    const res = await app!.inject({ method: 'GET', url: `/pulls/${pr2.id}` });
    expect(res.statusCode).toBe(200);
    expect((await db.select().from(t.prFiles).where(eq(t.prFiles.prId, pr2.id))).map((f) => f.path).sort()).toEqual(['src/fetched-a.ts', 'src/fetched-b.ts']);
    expect(await db.select().from(t.prCommits).where(eq(t.prCommits.prId, pr2.id))).toHaveLength(1);
    const [after] = await db.select().from(t.pullRequests).where(eq(t.pullRequests.id, pr2.id));
    expect(after!.body).toBe('FETCHED-DESCRIPTION-MARKER please review');
    expect(after!.filesCount).toBe(2);
  });

  // ---------------------------------------------------------------- AC-7
  it('AC-7 (H7): two launches on one PR, the second while the first is held -> two ids, each run only its own columns; the first is unchanged', async () => {
    await makeApp();
    const [a, b] = [await newAgent(), await newAgent()];
    const pr = await newPr();
    const hold1 = hold();
    stub.handler = async (n) => {
      if (n === 0) await hold1.promise; // the first launch's only call
      return { findings: n === 0 ? [] : [HIT] };
    };
    const r1 = (await launch(pr.id, { agentIds: [a.id] })).json();
    await waitCalls(1);
    const before = await getRun(r1.multi_agent_run_id);
    const r2 = (await launch(pr.id, { agentIds: [b.id] })).json();
    expect(r2.multi_agent_run_id).not.toBe(r1.multi_agent_run_id);
    await waitTerminal([r2.runs[0].run_id]);
    const mid = await getRun(r1.multi_agent_run_id);
    expect(mid).toEqual(before);
    expect(mid.columns.map((c: Obj) => c.run_id)).toEqual([r1.runs[0].run_id]);
    expect(mid.columns[0].status).toBe('running');

    const second = await getRun(r2.multi_agent_run_id);
    expect(second.columns.map((c: Obj) => c.run_id)).toEqual([r2.runs[0].run_id]);
    expect(second.columns[0].findings).toHaveLength(1);
    expect(second.groups).toHaveLength(1);

    hold1.release();
    await waitTerminal([r1.runs[0].run_id]);
    const first = await getRun(r1.multi_agent_run_id);
    expect(first.columns).toHaveLength(1);
    expect(first.columns[0]).toMatchObject({ status: 'done', findings: [] });
    expect(first.groups).toEqual([]);
    expect(await getRun(r2.multi_agent_run_id)).toEqual(second);
  });

  // ---------------------------------------------------------------- NFR-2
  it('NFR-2 (H13): agentId and `all` -> no multi_agent_run_id, no multi-agent run, runs without a link', async () => {
    await makeApp();
    const a = await newAgent();
    const pr = await newPr();
    const r1 = await launch(pr.id, { agentId: a.id });
    expect(r1.statusCode).toBe(200);
    expect(Object.keys(r1.json()).sort()).toEqual(['pr_id', 'reviews', 'runs']);
    await waitTerminal(r1.json().runs.map((r: Obj) => r.run_id as string));

    const others = await db.select().from(t.agents).where(and(eq(t.agents.workspaceId, ws), eq(t.agents.enabled, true)));
    const toDisable = others.filter((x) => x.id !== a.id).map((x) => x.id);
    disabledByTest.push(...toDisable);
    if (toDisable.length) await db.update(t.agents).set({ enabled: false }).where(inArray(t.agents.id, toDisable));
    const r2 = await launch(pr.id, { all: true });
    expect(r2.statusCode).toBe(200);
    expect(r2.json()).not.toHaveProperty('multi_agent_run_id');
    expect(r2.json().runs).toHaveLength(1);
    await waitTerminal(r2.json().runs.map((r: Obj) => r.run_id as string));

    const rows = await db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id));
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.multiAgentRunId).toBeNull();
    expect(await db.select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.prId, pr.id))).toEqual([]);
    const list = await app!.inject({ method: 'GET', url: `/repos/${pr.repoId}/multi-agent-runs` });
    expect(list.json()).toEqual({ runs: [] });
  });

  it('NFR-2 (H13): agentId on a PR without files still ends `done`, with no GitHub fetch', async () => {
    await makeApp({ diff: '' });
    const a = await newAgent();
    const pr = await newPr({ files: false });
    const res = await launch(pr.id, { agentId: a.id });
    expect(res.statusCode).toBe(200);
    const ids = res.json().runs.map((r: Obj) => r.run_id as string);
    await waitTerminal(ids);
    expect(await statuses(ids)).toEqual(['done']);
    expect(gh.prCalls).toBe(0);
  });
});
