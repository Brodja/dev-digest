import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

/**
 * Agent document lists (specs/2026-12-03-project-context.md): C-3, C-5, C-8,
 * AC-20/21/31/32/33/34/35/50.
 */
d('agent context lists (Testcontainers pg)', () => {
  let pg: PgFixture;
  let seq = 0;
  let tmp: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-it-'));
  });
  afterAll(async () => {
    await pg?.stop();
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  function makeApp() {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);
    return buildApp({
      config,
      db: pg.handle.db,
      overrides: { git: new MockGitClient(), github: new MockGitHubClient() },
    });
  }
  type App = Awaited<ReturnType<typeof makeApp>>;

  async function newAgent(app: App) {
    return (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: `Ctx Agent ${seq++}`, provider: 'openai', model: 'gpt-4.1', system_prompt: 'review' },
      })
    ).json() as { id: string; name: string; version: number };
  }
  const put = (app: App, id: string, paths: unknown) =>
    app.inject({ method: 'PUT', url: `/agents/${id}/context`, payload: { paths } });
  const get = (app: App, id: string) => app.inject({ method: 'GET', url: `/agents/${id}/context` });

  it('C-5 / C-8: PUT and GET return agent_id, paths, inherited, budget_tokens; 0 and 100 paths accepted', async () => {
    const app = await makeApp();
    const a = await newAgent(app);
    const budget = loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv).contextBudgetTokens;

    const empty = await get(app, a.id);
    expect(empty.statusCode).toBe(200);
    expect(Object.keys(empty.json()).sort()).toEqual(['agent_id', 'budget_tokens', 'inherited', 'paths']);
    expect(empty.json()).toEqual({ agent_id: a.id, paths: [], inherited: [], budget_tokens: budget });

    const hundred = Array.from({ length: 100 }, (_, i) => `docs/d${i}.md`);
    const r100 = await put(app, a.id, hundred);
    expect(r100.statusCode).toBe(200);
    expect(r100.json()).toEqual({ agent_id: a.id, paths: hundred, inherited: [], budget_tokens: budget });
    expect((await get(app, a.id)).json().paths).toEqual(hundred);

    const r0 = await put(app, a.id, []);
    expect(r0.statusCode).toBe(200);
    expect(r0.json()).toEqual({ agent_id: a.id, paths: [], inherited: [], budget_tokens: budget });

    expect((await get(app, '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    await app.close();
  });

  it('AC-20 / AC-21: a ticked path is saved last; an unticked path is gone', async () => {
    const app = await makeApp();
    const a = await newAgent(app);
    await put(app, a.id, ['specs/a.md', 'specs/b.md']);
    await put(app, a.id, ['specs/a.md', 'specs/b.md', 'docs/c.md']);
    expect((await get(app, a.id)).json().paths).toEqual(['specs/a.md', 'specs/b.md', 'docs/c.md']);
    await put(app, a.id, ['specs/b.md', 'docs/c.md']);
    expect((await get(app, a.id)).json().paths).toEqual(['specs/b.md', 'docs/c.md']);
    // AC-22 order: a swapped list is stored in the sent order
    await put(app, a.id, ['docs/c.md', 'specs/b.md']);
    expect((await get(app, a.id)).json().paths).toEqual(['docs/c.md', 'specs/b.md']);
    await app.close();
  });

  it('AC-31: version and version history are unchanged after three saves', async () => {
    const app = await makeApp();
    const a = await newAgent(app);
    const before = (await app.inject({ method: 'GET', url: `/agents/${a.id}` })).json();
    const versionsBefore = (await app.inject({ method: 'GET', url: `/agents/${a.id}/versions` })).json();
    await put(app, a.id, ['a.md']);
    await put(app, a.id, ['a.md', 'b.md']);
    await put(app, a.id, ['b.md', 'a.md']);
    const after = (await app.inject({ method: 'GET', url: `/agents/${a.id}` })).json();
    const versionsAfter = (await app.inject({ method: 'GET', url: `/agents/${a.id}/versions` })).json();
    expect(after.version).toBe(before.version);
    expect(versionsAfter).toEqual(versionsBefore);
    await app.close();
  });

  it('AC-32 (U-5): invalid lists answer 422 with the error envelope and keep the stored list', async () => {
    const app = await makeApp();
    const a = await newAgent(app);
    const stored = ['specs/keep.md', 'docs/keep2.md'];
    await put(app, a.id, stored);

    const cases: Record<string, unknown> = {
      absolute: ['/etc/x.md'],
      drive: ['C:/x.md'],
      dotdot: ['docs/../x.md'],
      backslash: ['docs\\x.md'],
      nul: ['docs/x\0.md'],
      'not md': ['docs/x.txt'],
      'too long (501)': [`${'a'.repeat(498)}.md`],
      duplicate: ['docs/x.md', 'docs/x.md'],
      '101 paths': Array.from({ length: 101 }, (_, i) => `docs/d${i}.md`),
    };

    for (const [name, paths] of Object.entries(cases)) {
      const res = await put(app, a.id, paths);
      expect(res.statusCode, name).toBe(422);
      expect(res.headers['content-type'], name).toContain('application/json');
      expect(res.json().error, name).toBeTruthy();
      expect((await get(app, a.id)).json().paths, name).toEqual(stored);
    }
    // boundary: 500 chars is accepted
    const ok = await put(app, a.id, [`${'a'.repeat(497)}.md`]);
    expect(ok.statusCode).toBe(200);
    await app.close();
  });

  it('AC-33: 6 parallel saves → no 5xx, stored list equals one of them in full', async () => {
    const app = await makeApp();
    const a = await newAgent(app);
    const lists = Array.from({ length: 6 }, (_, i) =>
      Array.from({ length: 3 + i }, (_, j) => `docs/l${i}-${j}.md`),
    );
    const results = await Promise.all(lists.map((l) => put(app, a.id, l)));
    for (const r of results) expect(r.statusCode).toBeLessThan(500);
    const stored = (await get(app, a.id)).json().paths as string[];
    expect(lists).toContainEqual(stored);
    await app.close();
  });

  it('AC-34: deleting the agent deletes its list rows', async () => {
    const app = await makeApp();
    const a = await newAgent(app);
    await put(app, a.id, ['a.md', 'b.md']);
    expect(await pg.handle.db.select().from(t.agentContextDocs).where(eq(t.agentContextDocs.agentId, a.id))).toHaveLength(2);
    expect((await app.inject({ method: 'DELETE', url: `/agents/${a.id}` })).statusCode).toBe(200);
    expect(await pg.handle.db.select().from(t.agentContextDocs).where(eq(t.agentContextDocs.agentId, a.id))).toHaveLength(0);
    await app.close();
  });

  it('C-3 / AC-50 / AC-35: used_by lists each agent once, field by field; repo removal keeps lists', async () => {
    const app = await makeApp();
    const a1 = await newAgent(app);
    const a2 = await newAgent(app);
    const a3 = await newAgent(app);

    const root = fs.mkdtempSync(path.join(tmp, 'clone-'));
    fs.mkdirSync(path.join(root, 'specs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'specs', 'shared.md'), '# shared\n');
    fs.writeFileSync(path.join(root, 'specs', 'solo.md'), '# solo\n');
    const [ws] = await pg.handle.db.select().from(t.workspaces).limit(1);
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({
        workspaceId: ws!.id,
        owner: 'ctx',
        name: `r${seq++}`,
        fullName: `ctx/r${seq}`,
        clonePath: root,
      })
      .returning();

    await put(app, a1.id, ['specs/shared.md', 'specs/solo.md']);
    await put(app, a2.id, ['specs/shared.md']);
    // a3 attaches a path that is not in the repo: must not appear
    await put(app, a3.id, ['specs/other.md']);

    const res = await app.inject({ method: 'GET', url: `/repos/${repo!.id}/context` });
    expect(res.statusCode).toBe(200);
    const docs = res.json().documents as { path: string; used_by: Record<string, unknown>[] }[];
    const shared = docs.find((x) => x.path === 'specs/shared.md')!;
    expect(shared.used_by).toHaveLength(2);
    for (const u of shared.used_by) expect(Object.keys(u).sort()).toEqual(['agent_id', 'agent_name', 'via']);
    expect(shared.used_by).toEqual(
      expect.arrayContaining([
        { agent_id: a1.id, agent_name: a1.name, via: 'agent' },
        { agent_id: a2.id, agent_name: a2.name, via: 'agent' },
      ]),
    );
    expect(docs.find((x) => x.path === 'specs/solo.md')!.used_by).toEqual([
      { agent_id: a1.id, agent_name: a1.name, via: 'agent' },
    ]);

    const before = [a1, a2, a3].map(async (a) => (await get(app, a.id)).json());
    const beforeLists = await Promise.all(before);
    const del = await app.inject({ method: 'DELETE', url: `/repos/${repo!.id}` });
    expect(del.statusCode).toBe(200);
    const afterLists = await Promise.all([a1, a2, a3].map(async (a) => (await get(app, a.id)).json()));
    expect(afterLists).toEqual(beforeLists);
    await app.close();
  });
});
