import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider, MockWebFetchClient } from '../src/adapters/mocks.js';
import { INTENT_FIXTURE } from './setup/intent-mocks.js';
import type { ChatMessage, PrIntentRecord, Review, RunTrace, StructuredRequest, StructuredResult } from '@devdigest/shared';

/**
 * Plan 002 H10-H13 (real Postgres, mocked LLM / GitHub / web — no live call):
 * GET/POST intent round trip + stale, one classifier call per run batch,
 * a failing classifier never fails the review, a stored intent is not re-classified.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

const CLEAN: Review = { verdict: 'approve', summary: 'ok', score: 100, findings: [] };

class FailingIntentLLM extends MockLLMProvider {
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    if (req.schemaName === 'pr_intent') {
      this.calls.push({ method: 'completeStructured', req });
      throw new Error('classifier upstream 503');
    }
    return super.completeStructured(req);
  }
}

const intentCalls = (llm: MockLLMProvider) =>
  llm.calls.filter((c) => c.method === 'completeStructured' && (c.req as { schemaName: string }).schemaName === 'pr_intent');

d('intent layer (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  /** openrouter serves the classifier (the `review_intent` default) and, as a fallback, reviews. */
  async function appWith(opts: { openrouter?: MockLLMProvider; nodeEnv?: string } = {}) {
    const openrouter =
      opts.openrouter ??
      new MockLLMProvider('openai', { structuredBySchema: { pr_intent: INTENT_FIXTURE }, structured: CLEAN });
    const openai = new MockLLMProvider('openai', { structured: CLEAN });
    const anthropic = new MockLLMProvider('anthropic', { structured: CLEAN });
    const app = await buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: opts.nodeEnv ?? 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        github: new MockGitHubClient(),
        web: new MockWebFetchClient(),
        llm: { openrouter, openai, anthropic },
      },
    });
    return { app, openrouter, openai, anthropic };
  }

  async function newPr(body: string | null = 'Add rate limiting to the public API.') {
    const db = pg.handle.db;
    const name = `intent-repo-${seq++}`;
    const [repo] = await db.insert(t.repos).values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` }).returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId, repoId: repo!.id, number: 482, title: 'Add rate limiting', author: 'dev', branch: 'feat/rl',
        base: 'main', headSha: 'sha-1', additions: 1, deletions: 0, filesCount: 1, status: 'needs_review', body,
      })
      .returning();
    await db.insert(t.prFiles).values({
      prId: pr!.id, path: 'src/config.ts', additions: 1, deletions: 0,
      patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
    });
    return pr!;
  }

  async function readTrace(app: Awaited<ReturnType<typeof appWith>>['app'], runId: string): Promise<RunTrace> {
    // the run is marked done BEFORE the trace is saved (server/INSIGHTS 2026-11-26): poll
    let res = await app.inject({ method: 'GET', url: `/runs/${runId}/trace` });
    for (let i = 0; res.statusCode === 404 && i < 200; i++) {
      await new Promise((r) => setTimeout(r, 25));
      res = await app.inject({ method: 'GET', url: `/runs/${runId}/trace` });
    }
    expect(res.statusCode).toBe(200);
    return res.json() as RunTrace;
  }

  async function newAgent(app: Awaited<ReturnType<typeof appWith>>['app'], name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: { name, provider: 'openai', model: 'gpt-4.1', system_prompt: 'review' },
    });
    return res.json() as { id: string };
  }

  it('H10: GET computes once and stores, the 2nd GET is a cache hit, a head_sha change makes it stale, POST recompute refreshes', async () => {
    const { app, openrouter } = await appWith();
    const pr = await newPr();

    const first = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` });
    expect(first.statusCode).toBe(200);
    expect(first.headers['content-type']).toContain('application/json');
    const rec = first.json() as PrIntentRecord;
    expect(rec).toMatchObject({
      pr_id: pr.id,
      intent: INTENT_FIXTURE.intent,
      in_scope: INTENT_FIXTURE.in_scope,
      confidence: 'medium',
      head_sha: 'sha-1',
      provider: 'openrouter',
      model: 'deepseek/deepseek-v4-flash',
      stale: false,
    });
    expect(rec.sources.map((s) => s.kind)).toEqual(expect.arrayContaining(['title', 'body', 'file_list']));
    expect(Number.isNaN(Date.parse(rec.computed_at))).toBe(false);
    expect(intentCalls(openrouter)).toHaveLength(1);

    // persisted: every new column round-trips through Postgres
    const [row] = await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr.id));
    expect(row).toMatchObject({ confidence: 'medium', headSha: 'sha-1', provider: 'openrouter', model: 'deepseek/deepseek-v4-flash' });
    expect(row!.sources).toEqual(rec.sources);

    const second = (await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` })).json() as PrIntentRecord;
    expect(second.intent).toBe(rec.intent);
    expect(intentCalls(openrouter)).toHaveLength(1);

    // the PR moves on: the stored intent is now stale, still served without a model call
    await pg.handle.db.update(t.pullRequests).set({ headSha: 'sha-2' }).where(eq(t.pullRequests.id, pr.id));
    const stale = (await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` })).json() as PrIntentRecord;
    expect(stale.stale).toBe(true);
    expect(stale.head_sha).toBe('sha-1');
    expect(intentCalls(openrouter)).toHaveLength(1);

    const re = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/intent/recompute` });
    expect(re.statusCode).toBe(200);
    expect(re.json()).toMatchObject({ head_sha: 'sha-2', stale: false });
    expect(intentCalls(openrouter)).toHaveLength(2);

    await app.close();
  });

  it('H10: unknown PR is a 404 not_found; recompute is rate-limited to 5 per minute (6th → 429)', async () => {
    // the rate-limit plugin is not registered under NODE_ENV=test (app.ts:109)
    const { app } = await appWith({ nodeEnv: 'development' });
    const missing = await app.inject({ method: 'GET', url: '/pulls/00000000-0000-4000-8000-000000000000/intent' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('not_found');

    const pr = await newPr();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      codes.push((await app.inject({ method: 'POST', url: `/pulls/${pr.id}/intent/recompute` })).statusCode);
    }
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
    await app.close();
  });

  it('H11: a run of 2 agents with no stored intent makes exactly one classifier call and both prompts carry it', async () => {
    const { app, openrouter, openai, anthropic } = await appWith();
    const pr = await newPr();

    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { all: true } });
    expect(res.statusCode).toBe(200);
    const runs = res.json().runs as { run_id: string }[];
    expect(runs.length).toBeGreaterThanOrEqual(2);
    const finished = await waitForPrRuns(pg.handle.db, pr.id, { expected: runs.length, timeoutMs: 20_000 });
    expect(finished.map((r) => r.status)).toEqual(runs.map(() => 'done'));

    const all = [openrouter, openai, anthropic];
    expect(all.flatMap((l) => intentCalls(l))).toHaveLength(1);

    // every review prompt got the section and the trusted rule
    const reviewCalls = all.flatMap((l) =>
      l.calls.filter((c) => c.method === 'completeStructured' && (c.req as { schemaName: string }).schemaName !== 'pr_intent'),
    );
    expect(reviewCalls.length).toBeGreaterThanOrEqual(2);
    for (const c of reviewCalls) {
      const [system, user] = (c.req as { messages: ChatMessage[] }).messages;
      expect(system!.content).toContain('PR SCOPE RULE');
      expect(user!.content).toContain('## PR intent');
      expect(user!.content).toContain(INTENT_FIXTURE.intent);
    }

    const trace = await readTrace(app, runs[0]!.run_id);
    expect(trace.config.intent).toMatchObject({ confidence: 'medium', provider: 'openrouter', stale: false });
    expect(trace.config.intent!.tokens).toBeGreaterThan(0);
    expect(trace.prompt_assembly.intent_tokens).toBe(trace.config.intent!.tokens);
    expect(trace.prompt_assembly.intent).toContain('pr-intent');
    expect(trace.log.map((l: { msg: string }) => l.msg).some((m) => m.startsWith('Intent: computed'))).toBe(true);

    await app.close();
  });

  it('H12: a failing classifier never fails the review; the run is done without an intent and says so in the log', async () => {
    const failing = new FailingIntentLLM('openai', { structured: CLEAN });
    const { app, openrouter } = await appWith({ openrouter: failing });
    const pr = await newPr();
    const agent = await newAgent(app, 'No intent');

    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    const runId = res.json().runs[0].run_id as string;
    const [run] = await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    expect(run!.status, run!.error ?? '').toBe('done');
    expect(intentCalls(openrouter).length).toBeGreaterThanOrEqual(1);

    const trace = await readTrace(app, runId);
    expect(trace.config.intent ?? null).toBeNull();
    expect(trace.prompt_assembly.intent ?? null).toBeNull();
    const msgs = trace.log.map((l: { msg: string }) => l.msg);
    expect(msgs.some((m) => m.startsWith('Intent unavailable'))).toBe(true);
    // not an error event: the client toasts those
    expect(trace.log.filter((l: { level?: string; msg: string }) => l.msg.startsWith('Intent unavailable')).every((l: { level?: string }) => l.level !== 'error')).toBe(true);

    await app.close();
  });

  it('H13: a stored intent is used as is — the classifier is not called in a run, the trace records it (stale when the head moved)', async () => {
    const { app, openrouter, openai } = await appWith();
    const pr = await newPr();
    await pg.handle.db.insert(t.prIntent).values({
      prId: pr.id, intent: 'Stored purpose of the PR.', inScope: ['stored scope'], outOfScope: [], confidence: 'high',
      missingContext: [], sources: [], headSha: 'sha-OLD', provider: 'openrouter', model: 'stored-model',
    });
    const agent = await newAgent(app, 'Stored intent');

    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    const runId = res.json().runs[0].run_id as string;
    const [run] = await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    expect(run!.status, run!.error ?? '').toBe('done');

    expect(intentCalls(openrouter)).toHaveLength(0);
    const call = openai.calls.filter((c) => c.method === 'completeStructured').at(-1)!;
    const [system, user] = (call.req as { messages: ChatMessage[] }).messages;
    expect(user!.content).toContain('Stored purpose of the PR.');
    expect(system!.content).toContain('PR SCOPE RULE');

    const trace = await readTrace(app, runId);
    expect(trace.config.intent).toMatchObject({ confidence: 'high', model: 'stored-model', stale: true });
    expect(trace.log.map((l: { msg: string }) => l.msg).some((m) => m.startsWith('Intent: cached'))).toBe(true);

    await app.close();
  });
});
