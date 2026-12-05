import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import type {
  BlastDegradedReason,
  LLMProvider,
  ModelInfo,
  CompletionResult,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';
import { OpenRouterProvider } from '@devdigest/reviewer-core';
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
import { OpenAIProvider } from '../src/adapters/llm/openai.js';
import { AnthropicProvider } from '../src/adapters/llm/anthropic.js';
import { BriefRepository } from '../src/modules/brief/repository.js';

/**
 * Plan 010 (real Postgres, stubbed LLM / repo-intel — no live call): GET/POST /pulls/:id/brief.
 * H1-H9, H11, H12 (int), H14, H21-H25 and the contract checks H27-H34.
 * The unit part (pure code, prompt) is brief-helpers.test.ts / brief-contracts.test.ts.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

type Provider = 'openai' | 'anthropic' | 'openrouter';
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ---- the provider stub: counts calls and attempts, re-asks like the real adapters ----------

/** What the model "says" in one provider request: an object, raw text, or a function giving either (may throw / wait). */
type Answer = unknown | ((attempt: number, req: StructuredRequest<unknown>) => unknown | Promise<unknown>);

class StubLLM implements LLMProvider {
  /** One entry per `completeStructured` call. */
  calls: StructuredRequest<unknown>[] = [];
  /** Provider requests over all calls: a call is re-asked at most `maxRetries` times, as the adapters do. */
  requests = 0;
  /** Attempts used by each call that returned. */
  attemptsPerCall: number[] = [];
  costUsd: number | null = 0.002;
  private queue: Answer[] = [];

  constructor(
    readonly id: Provider,
    private fallback: Answer,
  ) {}

  /** The next provider requests get these answers, in order; after them the fallback answers. */
  enqueue(...answers: Answer[]): this {
    this.queue.push(...answers);
    return this;
  }

  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push(req as StructuredRequest<unknown>);
    const maxRetries = req.maxRetries ?? 2; // the adapters' default
    let tokensIn = 0;
    let tokensOut = 0;
    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      this.requests++;
      const next = this.queue.length > 0 ? this.queue.shift() : this.fallback;
      const said = typeof next === 'function' ? await next(attempt, req as StructuredRequest<unknown>) : next;
      tokensIn += 100;
      tokensOut += 40;
      let value: unknown = said;
      if (typeof said === 'string') {
        try {
          value = JSON.parse(said);
        } catch {
          continue; // not JSON: the re-ask
        }
      }
      const parsed = req.schema.safeParse(value);
      if (parsed.success) {
        this.attemptsPerCall.push(attempt);
        return {
          data: parsed.data,
          model: req.model,
          tokensIn,
          tokensOut,
          costUsd: this.costUsd,
          raw: JSON.stringify(value),
          attempts: attempt,
        };
      }
    }
    throw new Error(`Stub structured output failed schema validation for ${req.schemaName}`);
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
}

// ---- fixtures ----------------------------------------------------------------------------

const GOOD = {
  summary: 'Adds a rate limiter to the public API.',
  risks: [{ kind: 'security', title: 'Limiter bypass', explanation: 'A path skips the limiter.', severity: 'high', file_refs: ['src/a.ts'] }],
  review_focus: [{ file: 'src/a.ts', line: 12, reason: 'the new check' }],
};
const withSummary = (summary: string) => ({ ...GOOD, summary });

/** `src/a.ts` has the new-side range 10-16; the markers must never reach the model. */
const FILES = [
  {
    path: 'src/a.ts',
    additions: 4,
    deletions: 1,
    patch: '@@ -10,6 +10,7 @@ HEADTAIL_ZQ function limit() {\n ctx BODYCTX_ZQ\n+added BODYADD_ZQ\n-removed BODYDEL_ZQ',
  },
  { path: 'src/b.ts', additions: 2, deletions: 0, patch: '@@ -1,3 +1,4 @@\n a\n+b\n+c' },
  { path: 'src/gone.ts', additions: 0, deletions: 20, patch: '@@ -1,20 +0,0 @@\n-x' },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const MISSING_INPUTS = ['intent', 'blast', 'diff', 'pr_description', 'linked_issue', 'specs'];
const MISSING_REASONS = [
  'not_computed', 'stale', 'flag_off', 'index_failed', 'index_partial', 'repo_too_large', 'no_data', 'failed',
  'not_loaded', 'empty', 'not_referenced', 'github_unavailable', 'not_found', 'truncated', 'none_attached',
];

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

async function waitFor(cond: () => boolean, ms = 10_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A fake repo-intel facade: the blast radius of `src/a.ts` with one caller in `src/caller.ts` (not a PR file). */
function fakeIntel(mode: { degraded?: BlastDegradedReason; throws?: boolean } = {}) {
  return {
    getBlastRadius: vi.fn(async (_repoId: string, _files: string[]) => {
      if (mode.throws) throw new Error('index unavailable');
      if (mode.degraded) return { changedSymbols: [], callers: [], degraded: true, reason: mode.degraded };
      return {
        changedSymbols: [{ file: 'src/a.ts', name: 'limit', kind: 'function' }],
        callers: [{ file: 'src/caller.ts', symbol: 'useLimit', viaSymbol: 'limit', line: 33, rank: 5 }],
        factsByFile: {},
        degraded: false,
      };
    }),
    getIndexState: vi.fn(async () => ({ status: 'full', lastIndexedSha: 'deadbeef' })),
  };
}

function expectError(res: LightMyRequestResponse, status: number, code: string): void {
  expect(res.statusCode, res.payload).toBe(status);
  expect(res.headers['content-type']).toContain('application/json');
  const body = res.json() as { error: { code: string; message: string } };
  expect(body.error.code).toBe(code);
  expect(typeof body.error.message).toBe('string');
  expect(body.error.message.length).toBeGreaterThan(0);
}

d('PR brief API (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let seq = 0;
  const apps: Array<{ close: () => Promise<undefined | void> }> = [];

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces).where(eq(t.workspaces.name, DEFAULT_WORKSPACE_NAME));
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const app of apps.splice(0)) await app.close();
    await pg.handle.db.delete(t.settings).where(eq(t.settings.key, 'feature_models'));
  });

  type Stubs = Record<Provider, StubLLM>;
  const freshStubs = (): Stubs => ({
    openai: new StubLLM('openai', GOOD),
    openrouter: new StubLLM('openrouter', GOOD),
    anthropic: new StubLLM('anthropic', GOOD),
  });
  const totalCalls = (stubs: Stubs): number => Object.values(stubs).reduce((n, s) => n + s.calls.length, 0);

  async function appWith(
    opts: {
      stubs?: Partial<Stubs>;
      llm?: Partial<Record<Provider, LLMProvider>>;
      intel?: ReturnType<typeof fakeIntel>;
      nodeEnv?: string;
    } = {},
  ) {
    const stubs = { ...freshStubs(), ...opts.stubs };
    const intel = opts.intel ?? fakeIntel();
    const app = await buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: opts.nodeEnv ?? 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient(),
        github: new MockGitHubClient(),
        web: new MockWebFetchClient(),
        secrets: new MockSecretsProvider({}), // no key anywhere: only the injected providers exist
        llm: opts.llm ?? stubs,
        repoIntel: intel as never,
      },
    });
    apps.push(app);
    return { app, stubs, intel };
  }
  type App = Awaited<ReturnType<typeof appWith>>['app'];

  async function newPr(
    opts: { headSha?: string; body?: string | null; files?: typeof FILES; workspaceId?: string } = {},
  ) {
    const db = pg.handle.db;
    const files = opts.files ?? FILES;
    const ws = opts.workspaceId ?? workspaceId;
    const name = `brief-repo-${seq++}`;
    const [repo] = await db.insert(t.repos).values({ workspaceId: ws, owner: 'acme', name, fullName: `acme/${name}` }).returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId: ws, repoId: repo!.id, number: 482, title: 'Add rate limiting', author: 'dev', branch: 'feat/rl',
        base: 'main', headSha: opts.headSha ?? 'sha-1', additions: 6, deletions: 21, filesCount: files.length,
        status: 'needs_review', body: opts.body === undefined ? 'Adds a limiter to the public API.' : opts.body,
      })
      .returning();
    if (files.length > 0) await db.insert(t.prFiles).values(files.map((f) => ({ prId: pr!.id, ...f })));
    return pr!;
  }

  const storeIntent = (prId: string, headSha: string | null) =>
    pg.handle.db.insert(t.prIntent).values({
      prId, intent: 'Add a limiter to the public API.', inScope: ['limiter'], outOfScope: ['billing'], confidence: 'high',
      missingContext: [], sources: [], headSha, provider: 'openrouter', model: 'stored-model',
    });
  const setHead = (prId: string, headSha: string) =>
    pg.handle.db.update(t.pullRequests).set({ headSha }).where(eq(t.pullRequests.id, prId));
  const setRiskBrief = async (app: App, choice: { provider: Provider; model: string } | null) => {
    const res = await app.inject({
      method: 'PUT',
      url: '/settings',
      payload: { feature_models: choice ? { risk_brief: choice } : {} },
    });
    expect(res.statusCode).toBe(200);
  };
  const post = (app: App, id: string) => app.inject({ method: 'POST', url: `/pulls/${id}/brief` });
  const get = (app: App, id: string) => app.inject({ method: 'GET', url: `/pulls/${id}/brief` });
  const userText = (stub: StubLLM, call = 0): string => {
    const messages = stub.calls[call]!.messages;
    return messages.find((m) => m.role === 'user')!.content;
  };

  // ---------------------------------------------------------------- H1, H2, H3

  it('H1 AC-1: GET returns the stored brief with stale added, and makes no model call', async () => {
    const { app, stubs, intel } = await appWith();
    const pr = await newPr();
    const stored = {
      pr_id: pr.id, head_sha: 'sha-1', generated_at: '2026-12-04T10:00:00.000Z', provider: 'openrouter', model: 'stored-model',
      summary: 'Stored summary.', risks: { risks: [{ ...GOOD.risks[0], file_refs: ['src/a.ts'] }] },
      review_focus: [{ file: 'src/a.ts', line: 12, reason: 'stored' }], intent: null, blast: null, history: null,
      missing_inputs: [{ input: 'intent', reason: 'not_computed' }], specs_used: [], specs_skipped: [],
      dropped: { risks: 2, review_focus: 1 }, tokens_in: 11, tokens_out: 7, cost_usd: 0.5,
    };
    await pg.handle.db.insert(t.prBrief).values({ prId: pr.id, json: stored });

    const res = await get(app, pr.id);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.json()).toEqual({ ...stored, stale: false });
    expect(totalCalls(stubs)).toBe(0);
    expect(intel.getBlastRadius).not.toHaveBeenCalled();
  });

  it('H2 AC-2: GET for a PR with no stored brief is 404 brief_not_generated', async () => {
    const { app } = await appWith();
    const pr = await newPr();
    expectError(await get(app, pr.id), 404, 'brief_not_generated');
  });

  it('H3AC-3: an unknown PR and a PR of another workspace are 404 not_found for GET and POST, with no model call', async () => {
    const { app, stubs, intel } = await appWith();
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: `other-${seq++}` }).returning();
    const foreign = await newPr({ workspaceId: other!.id });
    const unknown = '00000000-0000-4000-8000-000000000000';

    for (const id of [unknown, foreign.id]) {
      expectError(await get(app, id), 404, 'not_found');
      expectError(await post(app, id), 404, 'not_found');
    }
    expect(totalCalls(stubs)).toBe(0);
    expect(intel.getBlastRadius).not.toHaveBeenCalled();
    const rows = await pg.handle.db.select().from(t.prBrief).where(eq(t.prBrief.prId, foreign.id));
    expect(rows).toHaveLength(0);
  });

  // ---------------------------------------------------------------- H4, H5

  it('H4 AC-4: a valid answer is 1 call and 1 attempt; an invalid one then a valid one is 1 call and 2 attempts', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr();

    const first = await post(app, pr.id);
    expect(first.statusCode).toBe(200);
    expect(stubs.openai.calls).toHaveLength(1);
    expect(stubs.openai.requests).toBe(1);
    expect(stubs.openai.attemptsPerCall).toEqual([1]);
    expect(first.json()).toMatchObject({ tokens_in: 100, tokens_out: 40 });

    stubs.openai.enqueue('this is not json', GOOD);
    const second = await post(app, pr.id);
    expect(second.statusCode).toBe(200);
    expect(stubs.openai.calls).toHaveLength(2); // one more call...
    expect(stubs.openai.requests).toBe(3); // ...with two provider requests
    expect(stubs.openai.attemptsPerCall).toEqual([1, 2]);
    // C-1: tokens of all attempts
    expect(second.json()).toMatchObject({ tokens_in: 200, tokens_out: 80 });
  });

  it('H4 AC-4: the model is re-asked at most once: two bad answers end the call after 2 requests, not 3', async () => {
    const { app, stubs } = await appWith({ stubs: { openai: new StubLLM('openai', 'still not json') } });
    const pr = await newPr();
    expectError(await post(app, pr.id), 502, 'brief_bad_output');
    expect(stubs.openai.calls).toHaveLength(1);
    expect(stubs.openai.requests).toBe(2);
  });

  it('H5 AC-5: the call uses the risk_brief setting, or the registry default when it is removed', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr();

    await setRiskBrief(app, { provider: 'openrouter', model: 'vendor/model-x' });
    const set = await post(app, pr.id);
    expect(set.statusCode).toBe(200);
    expect(stubs.openrouter.calls).toHaveLength(1);
    expect(stubs.openrouter.calls[0]!.model).toBe('vendor/model-x');
    expect(stubs.openai.calls).toHaveLength(0);
    expect(set.json()).toMatchObject({ provider: 'openrouter', model: 'vendor/model-x' });

    await setRiskBrief(app, null);
    const dflt = await post(app, pr.id);
    expect(dflt.statusCode).toBe(200);
    expect(stubs.openai.calls).toHaveLength(1);
    expect(stubs.openai.calls[0]!.model).toBe('gpt-4.1');
    expect(stubs.openrouter.calls).toHaveLength(1);
    expect(dflt.json()).toMatchObject({ provider: 'openai', model: 'gpt-4.1' });
  });

  // ---------------------------------------------------------------- H6, H7, H8, H9

  it('H6 AC-6: two generations replace each other; GET returns the second with the head SHA of its time', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr({ headSha: 'sha-1' });
    stubs.openai.enqueue(withSummary('First brief.'), withSummary('Second brief.'));

    const first = await post(app, pr.id);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ summary: 'First brief.', head_sha: 'sha-1', stale: false });

    await setHead(pr.id, 'sha-2');
    const second = await post(app, pr.id);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ summary: 'Second brief.', head_sha: 'sha-2', stale: false });

    const read = await get(app, pr.id);
    expect(read.json()).toEqual(second.json()); // POST returned what GET returns
    expect(read.json()).toMatchObject({ summary: 'Second brief.', head_sha: 'sha-2' });
    expect(await pg.handle.db.select().from(t.prBrief).where(eq(t.prBrief.prId, pr.id))).toHaveLength(1);
  });

  it('H7 AC-7: stale is true while the stored head SHA differs from the brief\'s, false when they are equal', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr({ headSha: 'sha-1' });
    expect((await post(app, pr.id)).json().stale).toBe(false);
    expect((await get(app, pr.id)).json().stale).toBe(false);

    await setHead(pr.id, 'sha-2');
    const stale = (await get(app, pr.id)).json();
    expect(stale.stale).toBe(true);
    expect(stale.head_sha).toBe('sha-1');

    await setHead(pr.id, 'sha-1');
    expect((await get(app, pr.id)).json().stale).toBe(false);
    expect(totalCalls(stubs)).toBe(1); // only the POST called the model
  });

  it('H8 AC-8: two parallel POSTs for one PR make one model call and get the same brief', async () => {
    const gate = deferred();
    const held = new StubLLM('openai', async () => {
      await gate.promise;
      return GOOD;
    });
    const { app, stubs } = await appWith({ stubs: { openai: held } });
    const pr = await newPr();
    const getPull = vi.spyOn(app.container.reviewRepo, 'getPull');

    const p1 = post(app, pr.id);
    await waitFor(() => held.requests >= 1); // the first generation is waiting for the model
    const seen = getPull.mock.calls.length;
    const p2 = post(app, pr.id);
    await waitFor(() => getPull.mock.calls.length > seen); // the second request has reached the service
    await new Promise((r) => setTimeout(r, 200));
    expect(held.calls).toHaveLength(1);
    gate.resolve();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r2.json()).toEqual(r1.json());
    expect(held.calls).toHaveLength(1);
    expect(held.requests).toBe(1);
    expect(totalCalls(stubs)).toBe(1);
  });

  it('H8 AC-8: a POST after a failed generation makes a new call (a failed run is never reused)', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr();
    stubs.openai.enqueue(() => {
      throw new Error('upstream 503');
    });

    expectError(await post(app, pr.id), 502, 'brief_failed');
    const again = await post(app, pr.id);
    expect(again.statusCode).toBe(200);
    expect(stubs.openai.calls).toHaveLength(2);
  });

  it('H9 AC-9: the 6th POST within a minute is 429 and makes no model call', async () => {
    // the rate-limit plugin is not registered under NODE_ENV=test (server/INSIGHTS 2026-11-30)
    const { app, stubs } = await appWith({ nodeEnv: 'development' });
    const pr = await newPr();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await post(app, pr.id)).statusCode);
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
    expect(totalCalls(stubs)).toBe(5);
  });

  // ---------------------------------------------------------------- H11, H12

  it('H11 AC-12: a PR without an intent computes none: no classifier call, one model call in total, intent / not_computed', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr();

    const res = await post(app, pr.id);
    expect(res.statusCode).toBe(200);
    expect(totalCalls(stubs)).toBe(1);
    for (const s of Object.values(stubs)) {
      expect(s.calls.filter((c) => c.schemaName === 'pr_intent')).toHaveLength(0);
    }
    const body = res.json();
    expect(body.intent).toBeNull();
    expect(body.missing_inputs).toContainEqual({ input: 'intent', reason: 'not_computed' });
    expect(await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr.id))).toHaveLength(0);
  });

  it('H12 AC-18: a stored intent of this head SHA is used as is and not listed; one of an older SHA is used and listed stale', async () => {
    const { app, stubs } = await appWith();
    const current = await newPr({ headSha: 'sha-1' });
    await storeIntent(current.id, 'sha-1');
    const ok = (await post(app, current.id)).json();
    expect(ok.intent).toEqual({ intent: 'Add a limiter to the public API.', in_scope: ['limiter'], out_of_scope: ['billing'] });
    expect(ok.missing_inputs.filter((m: Json) => m.input === 'intent')).toEqual([]);
    expect(userText(stubs.openai, 0)).toContain('Add a limiter to the public API.');

    const old = await newPr({ headSha: 'sha-2' });
    await storeIntent(old.id, 'sha-1');
    const stale = (await post(app, old.id)).json();
    expect(stale.intent).toMatchObject({ intent: 'Add a limiter to the public API.' });
    expect(stale.missing_inputs).toContainEqual({ input: 'intent', reason: 'stale' });
    expect(totalCalls(stubs)).toBe(2);
  });

  it('H12 AC-18: a PR with no complete inputs lists intent, diff and description once each, and the model gets the list', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr({ files: [], body: '   ' });

    const res = await post(app, pr.id);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    // plan 012: the run also reads the linked issue and the spec documents (none here)
    expect(body.missing_inputs).toHaveLength(5);
    expect(body.missing_inputs).toEqual(
      expect.arrayContaining([
        { input: 'intent', reason: 'not_computed' },
        { input: 'diff', reason: 'not_loaded' },
        { input: 'pr_description', reason: 'empty' },
        { input: 'linked_issue', reason: 'not_referenced' },
        { input: 'specs', reason: 'none_attached' },
      ]),
    );
    const text = userText(stubs.openai);
    expect(text).toMatch(/intent: not_computed/);
    expect(text).toMatch(/diff: not_loaded/);
    expect(text).toMatch(/pr_description: empty/);
    // EC-6: no changed file is known, so every focus item is dropped
    expect(body.review_focus).toEqual([]);
    expect(body.dropped.review_focus).toBe(GOOD.review_focus.length);
  });

  it('H12 AC-18: a PR with every plan 010 input lists only the plan 012 inputs it has none of', async () => {
    const { app } = await appWith();
    const pr = await newPr();
    await storeIntent(pr.id, 'sha-1');
    expect((await post(app, pr.id)).json().missing_inputs).toEqual([
      { input: 'linked_issue', reason: 'not_referenced' },
      { input: 'specs', reason: 'none_attached' },
    ]);
  });

  // ---------------------------------------------------------------- H10 (int complement)

  it('H10 AC-11: the model gets the @@ numbers of each file and no body line or header tail', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr();
    expect((await post(app, pr.id)).statusCode).toBe(200);
    const text = stubs.openai.calls[0]!.messages.map((m) => m.content).join('\n');
    expect(text).toMatch(/-10,6 \+10,7/);
    expect(text).toMatch(/-1,3 \+1,4/);
    expect(text).toMatch(/-1,20 \+0,0/);
    expect(text).not.toContain('_ZQ');
  });

  // ---------------------------------------------------------------- H14

  it('H14 AC-20: an invalid answer after the re-ask is 502 brief_bad_output and the stored brief stays', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr();
    stubs.openai.enqueue(withSummary('Previous brief.'));
    const before = (await post(app, pr.id)).json();
    expect(before.summary).toBe('Previous brief.');

    stubs.openai.enqueue('{ not json', '{ still not json');
    expectError(await post(app, pr.id), 502, 'brief_bad_output');
    stubs.openai.enqueue({ summary: 5 }, { risks: 'none' });
    expectError(await post(app, pr.id), 502, 'brief_bad_output');

    const after = await get(app, pr.id);
    expect(after.statusCode).toBe(200);
    expect(after.json()).toEqual(before);
  });

  it.each([
    ['empty', ''],
    ['whitespace-only', '  \n\t '],
  ])('H14 AC-20: a %s summary is 502 brief_bad_output, nothing is stored', async (_name, summary) => {
    const { app, stubs } = await appWith();
    const fresh = await newPr();
    stubs.openai.enqueue(withSummary(summary));
    expectError(await post(app, fresh.id), 502, 'brief_bad_output');
    expectError(await get(app, fresh.id), 404, 'brief_not_generated');

    const kept = await newPr();
    stubs.openai.enqueue(withSummary('Kept brief.'), withSummary(summary));
    const before = (await post(app, kept.id)).json();
    expectError(await post(app, kept.id), 502, 'brief_bad_output');
    expect((await get(app, kept.id)).json()).toEqual(before);
  });

  // U-6: the error text of the real adapters is how "still invalid after the re-ask" is told from a failed call.
  // The adapters put the raw answer into the error's `details`; neither may reach the 502 body (app.ts sends
  // `details` of any AppError), so the raw answer carries a marker the body is checked for.
  const RAW_MARKER = 'RAW-MODEL-ANSWER-7f3c';
  it.each(['openai', 'anthropic', 'openrouter'] as Provider[])(
    'H14 U-6: the %s adapter\'s own "failed schema validation" error is 502 brief_bad_output after exactly 2 requests, without the raw answer',
    async (kind) => {
      let requests = 0;
      const openaiLike = {
        chat: {
          completions: {
            create: async () => {
              requests++;
              return { choices: [{ message: { content: `${RAW_MARKER} this is not json` } }], usage: { prompt_tokens: 10, completion_tokens: 5 } };
            },
          },
        },
      };
      const anthropicLike = {
        messages: {
          create: async () => {
            requests++;
            return { content: [{ type: 'tool_use', input: { summary: 5, note: RAW_MARKER } }], usage: { input_tokens: 10, output_tokens: 5 } };
          },
        },
      };
      const real =
        kind === 'openai' ? new OpenAIProvider('test-key') : kind === 'anthropic' ? new AnthropicProvider('test-key') : new OpenRouterProvider('test-key');
      (real as unknown as { client: unknown }).client = kind === 'anthropic' ? anthropicLike : openaiLike;

      const { app } = await appWith({ llm: { [kind]: real } });
      const pr = await newPr();
      await setRiskBrief(app, { provider: kind, model: 'test-model' });

      const res = await post(app, pr.id);
      expectError(res, 502, 'brief_bad_output');
      expect(requests).toBe(2); // the first answer and one re-ask
      expect(res.json().error).not.toHaveProperty('details');
      expect(res.payload).not.toContain(RAW_MARKER);
      expectError(await get(app, pr.id), 404, 'brief_not_generated');
    },
  );

  // ---------------------------------------------------------------- H21, H22

  it('H21 AC-27: no key for the risk_brief provider is 409 brief_model_unconfigured; no model call, no other provider, no fact read', async () => {
    const stubs = freshStubs();
    // only openrouter has a provider; there is no key for openai (the registry default) or anthropic
    const { app, intel } = await appWith({ llm: { openrouter: stubs.openrouter } });
    const pr = await newPr();

    expectError(await post(app, pr.id), 409, 'brief_model_unconfigured'); // the default provider
    await setRiskBrief(app, { provider: 'anthropic', model: 'claude-x' });
    expectError(await post(app, pr.id), 409, 'brief_model_unconfigured'); // the provider of the setting
    expect(stubs.openrouter.calls).toHaveLength(0); // no fallback to a provider that has a key
    expect(intel.getBlastRadius).not.toHaveBeenCalled(); // no fact is read before the provider is known
    expectError(await get(app, pr.id), 404, 'brief_not_generated');

    await setRiskBrief(app, { provider: 'openrouter', model: 'vendor/model-x' });
    expect((await post(app, pr.id)).statusCode).toBe(200);
    expect(stubs.openrouter.calls).toHaveLength(1);
  });

  it('H22 AC-28: a failing call and a call over the timeout are 502 brief_failed; the stored brief stays; a new POST calls again', async () => {
    const { app, stubs } = await appWith();
    app.container.brief.timeoutMs = 50;
    const pr = await newPr();
    stubs.openai.enqueue(withSummary('Previous brief.'));
    const before = (await post(app, pr.id)).json();

    stubs.openai.enqueue(() => {
      throw new Error('upstream 503');
    });
    expectError(await post(app, pr.id), 502, 'brief_failed');
    expect((await get(app, pr.id)).json()).toEqual(before);

    const t0 = Date.now();
    stubs.openai.enqueue(() => new Promise(() => {})); // never answers
    expectError(await post(app, pr.id), 502, 'brief_failed');
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect((await get(app, pr.id)).json()).toEqual(before);

    const calls = stubs.openai.calls.length;
    stubs.openai.enqueue(withSummary('After the timeout.'));
    const again = await post(app, pr.id);
    expect(again.statusCode).toBe(200);
    expect(stubs.openai.calls).toHaveLength(calls + 1);
    expect(again.json().summary).toBe('After the timeout.');
  });

  // ---------------------------------------------------------------- H23, H24

  it('H23 AC-30: a degraded blast radius goes on with what came back and is listed with its reason', async () => {
    const intel = fakeIntel({ degraded: 'flag_off' });
    const { app, stubs } = await appWith({ intel });
    const pr = await newPr();
    const res = await post(app, pr.id);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.blast).not.toBeNull();
    expect(body.blast).toMatchObject({ changed_symbols: [], downstream: [] });
    expect(body.missing_inputs).toContainEqual({ input: 'blast', reason: 'flag_off' });
    expect(stubs.openai.calls).toHaveLength(1);
  });

  it('H23 AC-30: a failing blast computation gives blast null and the reason failed; the brief is still made', async () => {
    const intel = fakeIntel({ throws: true });
    const { app, stubs } = await appWith({ intel });
    const pr = await newPr();
    const res = await post(app, pr.id);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.blast).toBeNull();
    expect(body.missing_inputs).toContainEqual({ input: 'blast', reason: 'failed' });
    expect(stubs.openai.calls).toHaveLength(1);
    expect(intel.getBlastRadius).toHaveBeenCalledTimes(1);
    expect((await get(app, pr.id)).json().blast).toBeNull();

    // The failure is logged once, with its reason only (the error class here), never its message.
    const logged: { msg: string; obj: Record<string, unknown> }[] = [];
    await app.container.brief.generate(workspaceId, pr.id, { info: (obj, msg) => logged.push({ msg, obj }) });
    expect(logged.filter((r) => r.msg === 'brief.blast_failed')).toEqual([
      { msg: 'brief.blast_failed', obj: { prId: pr.id, reason: 'Error' } },
    ]);
    expect(JSON.stringify(logged)).not.toContain('index unavailable');
  });

  it('H24 AC-31: a failing store is 500 internal_error once; GET keeps returning the previous brief', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr();
    stubs.openai.enqueue(withSummary('Previous brief.'), withSummary('Lost brief.'), withSummary('Next brief.'));
    const before = (await post(app, pr.id)).json();

    vi.spyOn(BriefRepository.prototype, 'upsert').mockRejectedValueOnce(new Error('disk full'));
    expectError(await post(app, pr.id), 500, 'internal_error');
    expect((await get(app, pr.id)).json()).toEqual(before);

    // it failed once: the next generation stores
    const next = await post(app, pr.id);
    expect(next.statusCode).toBe(200);
    expect((await get(app, pr.id)).json().summary).toBe('Next brief.');
  });

  // ---------------------------------------------------------------- H25

  it('H25 NFR-1: POST is one model call; GET and a repeated GET are none', async () => {
    const { app, stubs } = await appWith();
    const pr = await newPr();
    expectError(await get(app, pr.id), 404, 'brief_not_generated');
    expect(totalCalls(stubs)).toBe(0);

    expect((await post(app, pr.id)).statusCode).toBe(200);
    expect(totalCalls(stubs)).toBe(1);
    expect(stubs.openai.requests).toBe(1);

    expect((await get(app, pr.id)).statusCode).toBe(200);
    expect(totalCalls(stubs)).toBe(1);
    expect((await get(app, pr.id)).statusCode).toBe(200);
    expect(totalCalls(stubs)).toBe(1);
    expect(stubs.openai.requests).toBe(1);
  });

  // ---------------------------------------------------------------- H27 - H33

  describe('contracts C-1...C-7 (the real bodies against the spec tables)', () => {
    /** A rich answer: kept, filtered, moved and zeroed items; a blast-only file; a letter-case slip. */
    const RICH = {
      summary: 'Adds a rate limiter to the public API.',
      risks: [
        { kind: 'security', title: 'R1', explanation: 'e1', severity: 'high', file_refs: ['src/a.ts', 'src/invented.ts'] },
        { kind: 'perf', title: 'R2', explanation: 'e2', severity: 'low', file_refs: ['src/caller.ts'] },
        { kind: 'x', title: 'R3', explanation: 'e3', severity: 'medium', file_refs: ['SRC/A.ts'] },
      ],
      review_focus: [
        { file: 'src/a.ts', line: 12, reason: 'inside the range' },
        { file: 'src/a.ts', line: 30, reason: 'outside every range' },
        { file: 'src/gone.ts', line: 5, reason: 'deleted file' },
        { file: 'src/caller.ts', line: 33, reason: 'blast-only file' },
        { file: 'src/ghost.ts', line: 1, reason: 'invented' },
      ],
    };
    let app: App;
    let stubs: Stubs;
    let pr: Awaited<ReturnType<typeof newPr>>;
    let posted: Json;
    let read: Json;

    beforeAll(async () => {
      ({ app, stubs } = await appWith({ stubs: { openai: new StubLLM('openai', RICH) } }));
      pr = await newPr();
      await storeIntent(pr.id, 'sha-1');
      const res = await post(app, pr.id);
      expect(res.statusCode, res.payload).toBe(200);
      posted = res.json();
      read = (await get(app, pr.id)).json();
    });

    it('H27 C-1: POST and GET bodies have exactly the 19 fields, each of its type', () => {
      for (const body of [posted, read]) {
        expect(Object.keys(body).sort()).toEqual(
          [
            'pr_id', 'head_sha', 'stale', 'generated_at', 'provider', 'model', 'summary', 'risks', 'review_focus', 'intent',
            'blast', 'history', 'missing_inputs', 'specs_used', 'specs_skipped', 'dropped', 'tokens_in', 'tokens_out', 'cost_usd',
          ].sort(),
        );
        expect(body.pr_id).toMatch(UUID);
        expect(body.pr_id).toBe(pr.id);
        expect(body.head_sha).toBe('sha-1');
        expect(typeof body.stale).toBe('boolean');
        expect(body.generated_at).toMatch(ISO);
        expect(Number.isNaN(Date.parse(body.generated_at))).toBe(false);
        expect(['openai', 'anthropic', 'openrouter']).toContain(body.provider);
        expect(body.provider).toBe('openai');
        expect(body.model).toBe('gpt-4.1');
        expect(typeof body.summary).toBe('string');
        expect(body.summary.length).toBeGreaterThanOrEqual(1);
        expect(body.summary.length).toBeLessThanOrEqual(600);
        expect(Object.keys(body.risks)).toEqual(['risks']); // the existing Risks shape
        expect(Array.isArray(body.risks.risks)).toBe(true);
        expect(body.risks.risks.length).toBeLessThanOrEqual(6);
        expect(Array.isArray(body.review_focus)).toBe(true);
        expect(body.review_focus.length).toBeLessThanOrEqual(8);
        expect(Object.keys(body.intent).sort()).toEqual(['in_scope', 'intent', 'out_of_scope']); // the existing Intent shape
        expect(Object.keys(body.blast).sort()).toEqual(['changed_symbols', 'downstream', 'summary']); // the existing BlastRadius shape
        expect(body.history).toBeNull();
        expect(Array.isArray(body.missing_inputs)).toBe(true);
        expect(Array.isArray(body.specs_used)).toBe(true);
        expect(Array.isArray(body.specs_skipped)).toBe(true);
        expect(Number.isInteger(body.tokens_in)).toBe(true);
        expect(Number.isInteger(body.tokens_out)).toBe(true);
        expect(body.tokens_in).toBe(100); // provider-reported, all attempts
        expect(body.tokens_out).toBe(40);
        expect(body.cost_usd).toBe(0.002);
      }
      expect(posted).toEqual(read);
      expect(stubs.openai.calls).toHaveLength(1);
    });

    it('H27 C-1: intent and blast are null when none is stored or the computation failed; cost_usd is null for an unknown price', async () => {
      const bare = new StubLLM('openai', GOOD);
      bare.costUsd = null;
      const { app: app2 } = await appWith({ stubs: { openai: bare }, intel: fakeIntel({ throws: true }) });
      const pr2 = await newPr();
      const body = (await post(app2, pr2.id)).json();
      expect(body.intent).toBeNull();
      expect(body.blast).toBeNull();
      expect(body.cost_usd).toBeNull();
      expect(body.history).toBeNull();
      expect(Object.keys(body)).toHaveLength(19);
    });

    it('H28 C-2: every risk has kind, title, explanation, severity and at least one file_ref that is a PR or blast file', () => {
      expect(posted.risks.risks).toHaveLength(2); // R3 (case slip) is dropped
      for (const r of posted.risks.risks) {
        expect(Object.keys(r).sort()).toEqual(['explanation', 'file_refs', 'kind', 'severity', 'title']);
        expect(typeof r.kind).toBe('string');
        expect(typeof r.title).toBe('string');
        expect(typeof r.explanation).toBe('string');
        expect(['high', 'medium', 'low']).toContain(r.severity);
        expect(Array.isArray(r.file_refs)).toBe(true);
        expect(r.file_refs.length).toBeGreaterThanOrEqual(1);
        for (const f of r.file_refs) expect(['src/a.ts', 'src/b.ts', 'src/gone.ts', 'src/caller.ts']).toContain(f);
      }
      expect(posted.risks.risks[0].file_refs).toEqual(['src/a.ts']);
      expect(posted.risks.risks[1].file_refs).toEqual(['src/caller.ts']);
    });

    it('H29 C-3: every review_focus item has file (a PR file), line (integer >= 0) and reason', () => {
      expect(posted.review_focus).toEqual([
        { file: 'src/a.ts', line: 12, reason: 'inside the range' },
        { file: 'src/a.ts', line: 10, reason: 'outside every range' }, // AC-23: first line of the nearest range
        { file: 'src/gone.ts', line: 0, reason: 'deleted file' }, // AC-24: the whole file
      ]);
      for (const item of posted.review_focus) {
        expect(Object.keys(item).sort()).toEqual(['file', 'line', 'reason']);
        expect(Number.isInteger(item.line)).toBe(true);
        expect(item.line).toBeGreaterThanOrEqual(0);
        expect(['src/a.ts', 'src/b.ts', 'src/gone.ts']).toContain(item.file);
      }
    });

    it('H30 C-4: missing_inputs entries are { input, reason } from the table, one per input and reason', async () => {
      // a complete PR of plan 010: only the plan 012 inputs it has none of
      expect(posted.missing_inputs).toEqual([
        { input: 'linked_issue', reason: 'not_referenced' },
        { input: 'specs', reason: 'none_attached' },
      ]);

      const { app: app2 } = await appWith({ intel: fakeIntel({ degraded: 'index_partial' }) });
      const poor = await newPr({ files: [], body: null });
      const body = (await post(app2, poor.id)).json();
      expect(body.missing_inputs).toHaveLength(6);
      const seen = new Set<string>();
      for (const m of body.missing_inputs) {
        expect(Object.keys(m).sort()).toEqual(['input', 'reason']);
        expect(MISSING_INPUTS).toContain(m.input);
        expect(MISSING_REASONS).toContain(m.reason);
        const key = `${m.input}/${m.reason}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
      expect([...seen].sort()).toEqual([
        'blast/index_partial',
        'diff/not_loaded',
        'intent/not_computed',
        'linked_issue/not_referenced',
        'pr_description/empty',
        'specs/none_attached',
      ]);
    });

    it('H31 C-5: specs_used is an array, [] here', () => {
      expect(posted.specs_used).toEqual([]);
    });

    it('H32 C-6: specs_skipped is an array, [] here', () => {
      expect(posted.specs_skipped).toEqual([]);
    });

    it('H33 C-7: dropped counts the risks (1) and the focus items (2) removed for their paths', () => {
      expect(Object.keys(posted.dropped).sort()).toEqual(['review_focus', 'risks']);
      expect(posted.dropped).toEqual({ risks: 1, review_focus: 2 });
      expect(Number.isInteger(posted.dropped.risks)).toBe(true);
      expect(Number.isInteger(posted.dropped.review_focus)).toBe(true);
    });
  });

  // ---------------------------------------------------------------- H34

  it('H34 C-8: each error code comes with its status in the shared envelope', async () => {
    const stubs = freshStubs();
    const unknown = '00000000-0000-4000-8000-000000000000';

    const a = await appWith({ stubs });
    const prA = await newPr();
    expectError(await get(a.app, prA.id), 404, 'brief_not_generated'); // GET
    expectError(await get(a.app, unknown), 404, 'not_found'); // GET
    expectError(await post(a.app, unknown), 404, 'not_found'); // POST

    stubs.openai.enqueue(() => {
      throw new Error('upstream 503');
    });
    expectError(await post(a.app, prA.id), 502, 'brief_failed');

    stubs.openai.enqueue('x', 'y');
    expectError(await post(a.app, prA.id), 502, 'brief_bad_output');

    vi.spyOn(BriefRepository.prototype, 'upsert').mockRejectedValueOnce(new Error('disk full'));
    expectError(await post(a.app, prA.id), 500, 'internal_error');

    const b = await appWith({ llm: { openrouter: stubs.openrouter } });
    expectError(await post(b.app, prA.id), 409, 'brief_model_unconfigured');

    const c = await appWith({ nodeEnv: 'development' });
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await post(c.app, prA.id)).statusCode);
    expect(codes.at(-1)).toBe(429);
  });
});
