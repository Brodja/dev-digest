import { describe, it, expect } from 'vitest';
import type { StructuredRequest, StructuredResult } from '@devdigest/shared';
import { IntentService, type IntentDeps } from '../src/modules/intent/service.js';
import type { PrIntentRow, PrIntentWrite, PullRow } from '../src/db/rows.js';
import { AppError, ConfigError, NotFoundError } from '../src/platform/errors.js';
import { MockGitClient, MockGitHubClient, MockLLMProvider, MockWebFetchClient } from '../src/adapters/mocks.js';
import { INTENT_FIXTURE } from './setup/intent-mocks.js';

/**
 * Plan 002 H6: IntentService with stubbed ports and an in-memory repository.
 * No DB, no network, no provider key.
 */

const WS = 'ws-1';
const PR = 'pr-1';
const BODY_MARKER = 'BODYSECRET-7f3a';
const PATCH_MARKER = 'PATCHLINE-91bc';
const REF_MARKER = 'REFTEXT-55de';

function pull(over: Partial<PullRow> = {}): PullRow {
  return {
    id: PR, workspaceId: WS, repoId: 'repo-1', number: 1, title: 'Add rate limiting', headSha: 'sha-1',
    body: `Plan in docs/plan.md, closes #471. ${BODY_MARKER}`,
    ...over,
  } as unknown as PullRow;
}

class SlowLLM extends MockLLMProvider {
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    await new Promise((r) => setTimeout(r, 20));
    return super.completeStructured(req);
  }
}

interface Opts {
  autoCompute?: boolean;
  pull?: PullRow | undefined;
  stored?: Partial<PrIntentRow>;
  llm?: MockLLMProvider;
  llmThrows?: Error;
  fixture?: unknown;
  web?: MockWebFetchClient;
  files?: { path: string; additions: number; deletions: number; patch: string | null }[];
  fileContents?: Record<string, string>;
}

function setup(o: Opts = {}) {
  const llm = o.llm ?? new MockLLMProvider('openai', { structuredBySchema: { pr_intent: o.fixture ?? INTENT_FIXTURE } });
  const github = new MockGitHubClient({ fileContents: o.fileContents ?? { 'docs/plan.md': `Plan text ${REF_MARKER}` } });
  const web = o.web ?? new MockWebFetchClient();
  let row: PrIntentRow | undefined = o.stored
    ? ({
        prId: PR, intent: 'stored intent', inScope: [], outOfScope: [], confidence: 'high', missingContext: [],
        sources: [], headSha: 'sha-1', provider: 'openrouter', model: 'm', computedAt: new Date(), ...o.stored,
      } as PrIntentRow)
    : undefined;
  const upserts: PrIntentWrite[] = [];
  const currentPull = 'pull' in o ? o.pull : pull();
  const deps: IntentDeps = {
    reviewRepo: {
      getPull: async (ws, id) => (ws === WS && id === PR ? currentPull : undefined),
      getRepo: async () => ({ id: 'repo-1', owner: 'acme', name: 'api' }),
      getPrFiles: async () =>
        o.files ?? [
          {
            path: 'src/limiter.ts', additions: 2, deletions: 1,
            patch: `@@ -1,2 +1,3 @@ fn\n+  added ${PATCH_MARKER}\n-  removed ${PATCH_MARKER}\n   ctx ${PATCH_MARKER}`,
          },
        ],
      getIntent: async () => row,
      upsertIntent: async (prId, values) => {
        upserts.push(values);
        row = { prId, computedAt: new Date(), ...values } as PrIntentRow;
      },
    },
    git: new MockGitClient(),
    web,
    tokenizer: { count: (s: string) => Math.ceil(s.length / 4) },
    config: { intentAutoCompute: o.autoCompute ?? true },
    github: async () => github,
    llm: async () => {
      if (o.llmThrows) throw o.llmThrows;
      return llm;
    },
    featureModel: async () => ({ provider: 'openai', model: 'cheap-model' }),
  };
  const logs: { level: string; obj: Record<string, unknown>; msg: string }[] = [];
  const log = {
    info: (obj: Record<string, unknown>, msg: string) => logs.push({ level: 'info', obj, msg }),
    warn: (obj: Record<string, unknown>, msg: string) => logs.push({ level: 'warn', obj, msg }),
  };
  const ctx = { correlationId: 'req-1', log };
  const calls = () => llm.calls.filter((c) => c.method === 'completeStructured');
  return { svc: new IntentService(deps), llm, web, upserts, logs, ctx, calls };
}

describe('IntentService (H6)', () => {
  it('cache hit: returns the stored record and makes no LLM call; stale follows head_sha', async () => {
    const t = setup({ stored: { headSha: 'sha-OLD' } });
    const rec = await t.svc.get(WS, PR, t.ctx);
    expect(rec.intent).toBe('stored intent');
    expect(rec.stale).toBe(true);
    expect(t.calls()).toHaveLength(0);
    const fresh = setup({ stored: { headSha: 'sha-1' } });
    expect((await fresh.svc.get(WS, PR, fresh.ctx)).stale).toBe(false);
  });

  it('none stored + auto-compute: one classifier call, stored with the model used; the next get is a cache hit', async () => {
    const t = setup();
    const rec = await t.svc.get(WS, PR, t.ctx);
    expect(t.calls()).toHaveLength(1);
    expect(rec.intent).toBe(INTENT_FIXTURE.intent);
    expect(rec.provider).toBe('openai');
    expect(rec.model).toBe('cheap-model');
    expect(rec.head_sha).toBe('sha-1');
    expect(t.upserts).toHaveLength(1);
    await t.svc.get(WS, PR, t.ctx);
    expect(t.calls()).toHaveLength(1);
  });

  it('flag off + none stored: 404 intent_not_computed and no LLM call; forRun ignores the flag', async () => {
    const t = setup({ autoCompute: false });
    await expect(t.svc.get(WS, PR, t.ctx)).rejects.toMatchObject({ code: 'intent_not_computed', statusCode: 404 });
    expect(t.calls()).toHaveLength(0);
    const r = await t.svc.forRun(WS, PR, t.ctx);
    expect(r.computed).toBe(true);
    expect(t.calls()).toHaveLength(1);
  });

  it('recompute calls the model even when an intent is stored', async () => {
    const t = setup({ stored: {} });
    await t.svc.recompute(WS, PR, t.ctx);
    expect(t.calls()).toHaveLength(1);
    expect(t.upserts).toHaveLength(1);
  });

  it('forRun on a stored intent: computed=false, no call', async () => {
    const t = setup({ stored: {} });
    const r = await t.svc.forRun(WS, PR, t.ctx);
    expect(r.computed).toBe(false);
    expect(t.calls()).toHaveLength(0);
  });

  it('concurrent get + recompute + forRun share one classifier call', async () => {
    const llm = new SlowLLM('openai', { structuredBySchema: { pr_intent: INTENT_FIXTURE } });
    const t = setup({ llm });
    const [a, b, c] = await Promise.all([
      t.svc.get(WS, PR, t.ctx),
      t.svc.recompute(WS, PR, t.ctx),
      t.svc.forRun(WS, PR, t.ctx),
    ]);
    expect(t.calls()).toHaveLength(1);
    expect(a.intent).toBe(b.intent);
    expect(c.record.intent).toBe(a.intent);
    expect(c.computed).toBe(false); // joined the compute started by get()
  });

  it('missing provider key: 409 intent_model_unconfigured', async () => {
    const t = setup({ llmThrows: new ConfigError('No key for openai') });
    await expect(t.svc.get(WS, PR, t.ctx)).rejects.toMatchObject({ code: 'intent_model_unconfigured', statusCode: 409 });
    expect(t.upserts).toHaveLength(0);
  });

  it('a PR outside the workspace is a 404 not_found', async () => {
    const t = setup({ pull: undefined });
    await expect(t.svc.get(WS, PR, t.ctx)).rejects.toBeInstanceOf(NotFoundError);
    await expect(t.svc.get('other-ws', PR, t.ctx)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('degenerate model output: empty intent → 502 intent_bad_output, nothing stored; a failing model → 502 intent_failed', async () => {
    const bad = setup({ fixture: { ...INTENT_FIXTURE, intent: '   ' } });
    await expect(bad.svc.get(WS, PR, bad.ctx)).rejects.toMatchObject({ code: 'intent_bad_output', statusCode: 502 });
    expect(bad.upserts).toHaveLength(0);

    class Boom extends MockLLMProvider {
      override async completeStructured<T>(_r: StructuredRequest<T>): Promise<StructuredResult<T>> {
        throw new Error('upstream 503');
      }
    }
    const boom = setup({ llm: new Boom('openai') });
    const err = await boom.svc.get(WS, PR, boom.ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: 'intent_failed', statusCode: 502 });
    expect(boom.logs.some((l) => l.msg === 'intent.failed' && l.level === 'warn')).toBe(true);
  });

  it('confidence is capped by code: the model says high, an unreadable URL makes it medium and lists the reason', async () => {
    const t = setup({
      fixture: { ...INTENT_FIXTURE, confidence: 'high' },
      files: [{ path: 'a.ts', additions: 1, deletions: 0, patch: '@@ -1 +1 @@' }],
      pull: pull({ body: 'Spec: https://example.com/spec and http://example.org/plain' }),
    });
    const rec = await t.svc.get(WS, PR, t.ctx);
    expect(rec.confidence).toBe('medium');
    expect(rec.missing_context).toEqual(
      expect.arrayContaining(['url https://example.com/spec: fetch_failed', 'url http://example.org/plain: insecure_scheme']),
    );
    expect(rec.sources.find((s) => s.ref === 'https://example.com/spec')).toMatchObject({ status: 'unavailable' });
    // the http link was never handed to the fetcher
    expect(t.web.calls.map((c) => c.url)).toEqual(['https://example.com/spec']);
  });

  it('no description and nothing readable: confidence low', async () => {
    const t = setup({ fixture: { ...INTENT_FIXTURE, confidence: 'high' }, pull: pull({ body: null }) });
    const rec = await t.svc.get(WS, PR, t.ctx);
    expect(rec.confidence).toBe('low');
    expect(rec.missing_context).toContain('No PR description');
  });

  it('what the classifier receives: references and @@ headers, never a patch body line', async () => {
    const t = setup();
    await t.svc.get(WS, PR, t.ctx);
    const req = t.calls()[0]!.req as StructuredRequest<unknown>;
    const sent = req.messages.map((m) => m.content).join('\n');
    expect(sent).toContain(REF_MARKER); // docs/plan.md read through GitHub at head_sha
    expect(sent).toContain('@@ -1,2 +1,3 @@ fn');
    expect(sent).not.toContain(PATCH_MARKER);
  });

  it('log objects hold no body, reference or patch text, and no URL query', async () => {
    const t = setup({
      pull: pull({ body: `Plan docs/plan.md, see https://example.com/doc?token=QUERYSECRET#frag. ${BODY_MARKER}` }),
    });
    await t.svc.get(WS, PR, t.ctx);
    const dump = JSON.stringify(t.logs);
    for (const secret of [BODY_MARKER, PATCH_MARKER, REF_MARKER, 'QUERYSECRET', 'Add rate limiting']) {
      expect(dump).not.toContain(secret);
    }
    const prompt = t.logs.find((l) => l.msg === 'intent.prompt')!;
    expect(prompt.obj).toMatchObject({ correlationId: 'req-1', prId: PR, provider: 'openai', model: 'cheap-model' });
    const sections = prompt.obj.sections as { name: string; source: string; chars: number; tokens: number }[];
    expect(sections.map((s) => s.name)).toEqual(expect.arrayContaining(['title', 'body', 'repo_file', 'file_list']));
    expect(sections.every((s) => s.tokens > 0 && s.chars > 0)).toBe(true);
    expect(prompt.obj.refs).toEqual([
      { kind: 'url', ref: 'https://example.com/doc', status: 'unavailable', reason: 'fetch_failed' },
    ]);
    const done = t.logs.find((l) => l.msg === 'intent.classified')!;
    expect(done.obj).toMatchObject({ prId: PR, tokens_in: 100, tokens_out: 50, confidence: expect.any(String) });
  });
});
