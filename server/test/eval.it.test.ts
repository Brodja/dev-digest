// Covers:
// - AC-49: the eval integration test of `pnpm verify:l06` — all migrations apply to an empty database and the eval run routes answer
// - NFR-7: runs with no provider key and no live model call (hermetic setup, empty secrets, no provider injected)
// - NFR-1 (part): the read routes make no model call (no provider exists to call)
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

d('eval: migrations and routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let agentId: string;

  beforeAll(async () => {
    pg = await startPg(); // runs every migration on an empty database
    await seed(pg.handle.db);
    const [a] = await pg.handle.db.select().from(t.agents).where(eq(t.agents.name, 'General Reviewer'));
    agentId = (a ?? (await pg.handle.db.select().from(t.agents))[0]!).id;
    app = await buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: { secrets: { get: async () => undefined } },
    });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  it('the eval tables exist after the migrations', async () => {
    expect(await pg.handle.db.select().from(t.evalCases)).toEqual([]);
    expect(await pg.handle.db.select().from(t.evalRuns)).toEqual([]);
    expect(await pg.handle.db.select().from(t.evalRunResults)).toEqual([]);
  });

  it('the run routes answer with their contract shape', async () => {
    const dash = await app.inject({ method: 'GET', url: '/eval/dashboard' });
    expect(dash.statusCode).toBe(200);
    expect(Object.keys(dash.json()).sort()).toEqual(['agents', 'recent_runs']);
    const list = await app.inject({ method: 'GET', url: `/agents/${agentId}/eval-runs` });
    expect([list.statusCode, list.json()]).toEqual([200, { agent_id: agentId, runs: [] }]);
    const cases = await app.inject({ method: 'GET', url: `/agents/${agentId}/eval-cases` });
    expect(cases.statusCode).toBe(200);
  });

  it('NFR-7: with no provider key a run is refused (409 eval_model_unconfigured), not attempted', async () => {
    const r = await app.inject({ method: 'POST', url: `/agents/${agentId}/eval-runs` });
    expect([r.statusCode, r.json().error.code]).toEqual([409, 'eval_model_unconfigured']);
  });
});
