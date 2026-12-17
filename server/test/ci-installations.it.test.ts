// Covers (integration, real Postgres):
// - AC-14/C-7: the installations of an agent with the exported version, the PR link and `outdated`:
//   false right after an export; true after a change of the level, the prompt, a skill's text or the set of
//   active skills; false again with the new version after the next export
// - AC-14/C-7: `last_run` from ci_runs rows of this repository: of this agent, of no agent (both count), of another
//   agent (ignored); null without a row; the newest wins; the object has status, ran_at, github_url
// - AC-14: only the installations of the asked agent are listed
// - AC-14: each installation has the newest run of its own repository, read with one query for all of them
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { drizzle } from 'drizzle-orm/postgres-js';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import * as t from '../src/db/schema.js';
import { CiRepository } from '../src/modules/ci/repository.js';
import { renderWorkflow } from '../src/modules/ci/workflow.js';
import {
  TestGitHub,
  exportTo,
  installations,
  linkSkills,
  makeCiApp,
  newAgent,
  newRepo,
  newSkill,
  workspaceIdOf,
  type CiApp,
} from './helpers/ci-fixtures.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

type Inst = {
  agent_version: number;
  outdated: boolean;
  pr_url: string | null;
  last_run: { status: string; ran_at: string; github_url: string | null } | null;
};

d('ci installations of an agent', () => {
  let pg: PgFixture;
  let ws: string;
  const apps: CiApp[] = [];

  beforeAll(async () => {
    pg = await startPg();
    const { seed } = await import('../src/db/seed.js');
    await seed(pg.handle.db);
    ws = await workspaceIdOf(pg);
  });
  afterAll(async () => {
    await pg?.stop();
  });
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((a) => a.close()));
  });

  async function setup() {
    const gh = new TestGitHub();
    const app = await makeCiApp(pg, { github: gh.asClient() });
    apps.push(app);
    return { app, gh, repo: await newRepo(pg, ws) };
  }
  const body = (repoId: string) => ({
    repo_id: repoId,
    reopened: false,
    post_as: 'github_review',
    workflow: renderWorkflow({ reopened: false, postAs: 'github_review' }),
  });
  const list = async (app: CiApp, agentId: string) =>
    ((await installations(app, agentId)).json().installations as Inst[]);

  it('AC-14: false right after an export; true after each kind of change; false with the new version after the next export', async () => {
    const { app, repo } = await setup();
    const agent = await newAgent(app);
    const skill = await newSkill(app, 'v1 text\n');
    await linkSkills(app, agent.id, [{ id: skill.id }]);
    const exported = (await exportTo(app, agent.id, body(repo.id))).json();

    const [first] = await list(app, agent.id);
    expect(first).toMatchObject({ agent_version: agent.version, outdated: false, pr_url: exported.pr_url });

    const changes: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
      ['the level', () => app.inject({ method: 'PUT', url: `/agents/${agent.id}`, payload: { ci_fail_on: 'any' } }), async () => {}],
      ['the prompt', () => app.inject({ method: 'PUT', url: `/agents/${agent.id}`, payload: { system_prompt: 'Another prompt' } }), async () => {}],
      ['a skill text', () => app.inject({ method: 'PUT', url: `/skills/${skill.id}`, payload: { body: 'v2 text\n' } }), async () => {}],
      [
        'the set of active skills',
        async () => linkSkills(app, agent.id, [{ id: skill.id, enabled: false }]),
        async () => {},
      ],
    ];
    let lastVersion = agent.version;
    for (const [label, change] of changes) {
      await change();
      const [stale] = await list(app, agent.id);
      expect(stale!.outdated, label).toBe(true);
      const again = (await exportTo(app, agent.id, body(repo.id))).json();
      const [fresh] = await list(app, agent.id);
      expect(fresh!.outdated, `${label} after export`).toBe(false);
      expect(fresh!.agent_version).toBeGreaterThanOrEqual(lastVersion);
      expect(again.installation.outdated).toBe(false);
      lastVersion = fresh!.agent_version;
    }
    expect(lastVersion).toBeGreaterThan(agent.version);
  });

  it('AC-14: only the installations of the asked agent are listed', async () => {
    const { app, repo } = await setup();
    const a = await newAgent(app);
    const b = await newAgent(app);
    await exportTo(app, a.id, body(repo.id));
    await exportTo(app, b.id, body(repo.id));
    expect(await list(app, a.id)).toHaveLength(1);
    const second = await newRepo(pg, ws);
    await exportTo(app, a.id, body(second.id));
    expect(await list(app, a.id)).toHaveLength(2);
    expect(await list(app, b.id)).toHaveLength(1);
  });

  it('AC-14: each of three installations has the newest run of its own repository; one query reads them', async () => {
    const { app, repo } = await setup();
    const agent = await newAgent(app);
    const repos = [repo, await newRepo(pg, ws), await newRepo(pg, ws)];
    for (const r of repos) await exportTo(app, agent.id, body(r.id));
    const run = (repoId: string, at: string, url: string) =>
      pg.handle.db.insert(t.ciRuns).values({ repoId, agentId: agent.id, ranAt: new Date(at), status: 'succeeded', githubUrl: url });
    await run(repos[0]!.id, '2026-01-02T00:00:00Z', 'first-new');
    await run(repos[0]!.id, '2026-01-01T00:00:00Z', 'first-old');
    await run(repos[2]!.id, '2026-01-05T00:00:00Z', 'third');

    // Expected: the newest row of each repository, in export order; the second has no run.
    expect((await list(app, agent.id)).map((i) => i.last_run?.github_url ?? null)).toEqual(['first-new', null, 'third']);

    const queries: string[] = [];
    const logged = drizzle(pg.handle.sql, { schema: t.schema, logger: { logQuery: (q) => queries.push(q) } });
    const rows = await new CiRepository(logged, () => {
      throw new Error('not used by list');
    }).list(agent.id);
    expect(rows).toHaveLength(3);
    // Expected: one statement for the runs of all three repositories, not one per installation.
    expect(queries.filter((q) => q.includes('"ci_runs"'))).toHaveLength(1);
  });

  it('AC-14 / C-7: last_run is the newest ci_runs row of this agent or of no agent; another agent\'s row is ignored', async () => {
    const { app, repo } = await setup();
    const agent = await newAgent(app);
    const other = await newAgent(app);
    await exportTo(app, agent.id, body(repo.id));
    const db = pg.handle.db;
    const run = (agentId: string | null, at: string, status: string, url: string) =>
      db.insert(t.ciRuns).values({
        repoId: repo.id,
        agentId,
        prNumber: 3,
        ranAt: new Date(at),
        status,
        githubUrl: url,
        source: 'test',
      });

    expect((await list(app, agent.id))[0]!.last_run).toBeNull();

    await run(other.id, '2026-01-05T00:00:00Z', 'failed', 'https://github.com/x/runs/other');
    expect((await list(app, agent.id))[0]!.last_run).toBeNull();

    await run(agent.id, '2026-01-02T00:00:00Z', 'succeeded', 'https://github.com/x/runs/own');
    expect((await list(app, agent.id))[0]!.last_run).toEqual({
      status: 'succeeded',
      ran_at: '2026-01-02T00:00:00.000Z',
      github_url: 'https://github.com/x/runs/own',
    });

    await run(null, '2026-01-03T00:00:00Z', 'skipped', 'https://github.com/x/runs/none');
    expect((await list(app, agent.id))[0]!.last_run).toEqual({
      status: 'skipped',
      ran_at: '2026-01-03T00:00:00.000Z',
      github_url: 'https://github.com/x/runs/none',
    });

    await run(other.id, '2026-01-09T00:00:00Z', 'running', 'https://github.com/x/runs/other-newer');
    expect((await list(app, agent.id))[0]!.last_run!.github_url).toBe('https://github.com/x/runs/none');
  });
});
