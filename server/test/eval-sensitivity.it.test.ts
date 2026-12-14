// Covers:
// - AC-102: three runs on one dataset version (baseline, changed, deliberately bad prompt) with a stub model
//   that answers each prompt with fixed findings: precision(changed) < precision(baseline),
//   recall(bad) < recall(baseline), and the same dataset_version on all three runs
// - AC-31 (part): the three runs use the system prompt each had at its start
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { StubLLM } from './helpers/eval-stub.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const PATCH = '@@ -8,3 +8,5 @@\n ctx\n+a\n+b\n ctx\n ctx';
const FILE = 'src/config.ts';
const range = { file: FILE, start_line: 9, end_line: 10 };
const outside = { file: FILE, start_line: 11, end_line: 12 }; // grounded, outside every expected range

d('eval sensitivity (Testcontainers pg)', () => {
  let pg: PgFixture;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const llm = {
      openai: new StubLLM((_, req) => {
        const system = req.messages[0]!.content;
        if (system.includes('PROMPT-BAD')) return { findings: [outside] };
        if (system.includes('PROMPT-CHANGED')) return { findings: [range, outside] };
        return { findings: [range] };
      }),
    };
    app = await buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: { llm, secrets: { get: async () => undefined } },
    });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  it('AC-102: a worse prompt lowers precision, a bad prompt lowers recall, on the same dataset version', async () => {
    const db = pg.handle.db;
    const [ws] = await db.select().from(t.workspaces);
    const [agent] = await db
      .insert(t.agents)
      .values({ workspaceId: ws!.id, name: 'sens-agent', provider: 'openai', model: 'm', systemPrompt: 'PROMPT-BASELINE' })
      .returning();
    for (const n of [1, 2]) {
      const [repo] = await db.insert(t.repos).values({ workspaceId: ws!.id, owner: 'acme', name: `sens-${n}`, fullName: `acme/sens-${n}` }).returning();
      const [pr] = await db.insert(t.pullRequests).values({ workspaceId: ws!.id, repoId: repo!.id, number: 1, title: 't', body: null, author: 'a', branch: 'b', base: 'main', headSha: 'x' }).returning();
      await db.insert(t.prFiles).values({ prId: pr!.id, path: FILE, patch: PATCH });
      const [review] = await db.insert(t.reviews).values({ workspaceId: ws!.id, prId: pr!.id, agentId: null, kind: 'review' }).returning();
      const [finding] = await db
        .insert(t.findings)
        .values({ reviewId: review!.id, file: FILE, startLine: 9, endLine: 10, severity: 'WARNING', category: 'bug', title: 'f', rationale: 'r', confidence: 0.9, acceptedAt: new Date() })
        .returning();
      const c = await app.inject({ method: 'POST', url: `/agents/${agent!.id}/eval-cases`, payload: { source_finding_id: finding!.id, name: `sens-case-${n}`, expected_output: [range] } });
      expect(c.statusCode).toBe(201);
    }

    const runWith = async (prompt: string) => {
      await db.update(t.agents).set({ systemPrompt: prompt }).where(eq(t.agents.id, agent!.id));
      const started = await app.inject({ method: 'POST', url: `/agents/${agent!.id}/eval-runs` });
      expect(started.statusCode).toBe(202);
      for (let i = 0; i < 400; i++) {
        const r = (await app.inject({ method: 'GET', url: `/eval-runs/${started.json().id}` })).json();
        if (r.status !== 'queued' && r.status !== 'running') return r;
        await new Promise((res) => setTimeout(res, 25));
      }
      throw new Error('run did not end');
    };
    const baseline = await runWith('PROMPT-BASELINE');
    const changed = await runWith('PROMPT-CHANGED');
    const bad = await runWith('PROMPT-BAD');

    for (const r of [baseline, changed, bad]) expect(r.status).toBe('done');
    expect(baseline).toMatchObject({ recall: 1, precision: 1 });
    expect(changed).toMatchObject({ recall: 1, precision: 0.5 });
    expect(bad).toMatchObject({ recall: 0, precision: 0 });
    expect(changed.precision).toBeLessThan(baseline.precision);
    expect(bad.recall).toBeLessThan(baseline.recall);
    expect(new Set([baseline, changed, bad].map((r) => r.dataset_version)).size).toBe(1);
    expect([baseline, changed, bad].map((r) => r.system_prompt)).toEqual(['PROMPT-BASELINE', 'PROMPT-CHANGED', 'PROMPT-BAD']);
  });
});
