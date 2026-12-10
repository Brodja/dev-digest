// Covers:
// - AC-27 (T4 lock): N parallel creates for one agent serialise on the dataset row lock -> dataset_version ends at N, N cases
// - AC-19 / AC-21: parallel creates with the same name or the same finding -> exactly one 201, the rest 409
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const PATCH = '@@ -8,3 +8,5 @@\n ctx\n+a\n+b\n ctx\n ctx';

d('eval case writes serialise (Testcontainers pg)', () => {
  let pg: PgFixture;
  let db: PgFixture['handle']['db'];
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ws: string;
  let seq = 0;

  async function newFinding() {
    const n = seq++;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId: ws, owner: 'acme', name: `cc-${n}`, fullName: `acme/cc-${n}` })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({ workspaceId: ws, repoId: repo!.id, number: 1, title: 't', body: 'b', author: 'a', branch: 'b', base: 'main', headSha: 'x' })
      .returning();
    await db.insert(t.prFiles).values({ prId: pr!.id, path: 'src/config.ts', patch: PATCH });
    const [review] = await db.insert(t.reviews).values({ workspaceId: ws, prId: pr!.id, agentId: null, kind: 'review' }).returning();
    const [f] = await db
      .insert(t.findings)
      .values({ reviewId: review!.id, file: 'src/config.ts', startLine: 9, endLine: 10, severity: 'WARNING', category: 'bug', title: 'F', rationale: 'r', confidence: 0.9, acceptedAt: new Date() })
      .returning();
    return f!;
  }
  const newAgent = async () => {
    const [a] = await db.insert(t.agents).values({ workspaceId: ws, name: `cc-agent-${seq++}`, provider: 'openai', model: 'm', systemPrompt: 'p' }).returning();
    return a!;
  };
  const post = (agentId: string, findingId: string, name: string) =>
    app.inject({
      method: 'POST',
      url: `/agents/${agentId}/eval-cases`,
      payload: { source_finding_id: findingId, name, expected_output: [{ file: 'src/config.ts', start_line: 9, end_line: 10 }] },
    });

  beforeAll(async () => {
    pg = await startPg();
    db = pg.handle.db;
    await seed(db);
    const [w] = await db.select().from(t.workspaces).where(eq(t.workspaces.name, 'Default'));
    ws = (w ?? (await db.select().from(t.workspaces))[0]!).id;
    app = await buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db,
      overrides: { llm: { openai: new MockLLMProvider('openai'), anthropic: new MockLLMProvider('anthropic') } },
    });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  it('N parallel creates with distinct names -> N cases and dataset_version N', async () => {
    const N = 6;
    const agent = await newAgent();
    const findings = await Promise.all(Array.from({ length: N }, () => newFinding()));
    const res = await Promise.all(findings.map((f, i) => post(agent.id, f.id, `case-${i}`)));
    expect(res.map((r) => r.statusCode)).toEqual(Array(N).fill(201));
    const list = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` })).json() as {
      dataset_version: number;
      cases: Array<{ name: string }>;
    };
    expect(list.dataset_version).toBe(N);
    expect(new Set(list.cases.map((c) => c.name)).size).toBe(N);
  });

  it('parallel creates with the same name -> one 201, the rest 409 eval_case_name_taken', async () => {
    const N = 4;
    const agent = await newAgent();
    const findings = await Promise.all(Array.from({ length: N }, () => newFinding()));
    const res = await Promise.all(findings.map((f) => post(agent.id, f.id, 'same-name')));
    expect(res.filter((r) => r.statusCode === 201)).toHaveLength(1);
    for (const r of res.filter((x) => x.statusCode !== 201)) {
      expect(r.statusCode).toBe(409);
      expect(r.json().error.code).toBe('eval_case_name_taken');
    }
    const rows = await db.select().from(t.evalCases).where(eq(t.evalCases.ownerId, agent.id));
    expect(rows).toHaveLength(1);
  });

  it('parallel creates from the same finding -> one 201, the rest 409 eval_case_exists', async () => {
    const agent = await newAgent();
    const f = await newFinding();
    const res = await Promise.all([0, 1, 2].map((i) => post(agent.id, f.id, `dup-${i}`)));
    expect(res.filter((r) => r.statusCode === 201)).toHaveLength(1);
    for (const r of res.filter((x) => x.statusCode !== 201)) {
      expect(r.statusCode).toBe(409);
      expect(r.json().error.code).toBe('eval_case_exists');
    }
  });
});
