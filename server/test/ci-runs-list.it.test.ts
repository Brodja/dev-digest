// Covers (integration, real Postgres):
// - C-8 (H12): GET /ci-runs, one row per status (running, succeeded, failed, skipped), field by field: the 17 fields, their types and
//   values; the keys of a row are exactly those of C-8
// - C-9 (H13): the answer is { runs, errors }; `errors` is [] on a read; 101 rows -> the 100 newest, newest first; the request
//   makes no GitHub call
// - C-11 / AC-25 integration part (H14): `?agent_id=` returns only that agent's rows (a row of a whole workflow run names no agent
//   and is not in it); not a uuid -> 422 validation_error; an unknown agent -> 404 not_found
// - C-7 (H16): `last_run` of an installation counts a row of a whole workflow run, and does not count the row of a deleted
//   or unknown agent (a row that names a slug but no agent)
import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import * as t from '../src/db/schema.js';
import { makeCiApp, newAgent, newRepo, workspaceIdOf, installations, type CiApp } from './helpers/ci-fixtures.js';
import { RefreshGitHub, cleanCi, installAgent, listRuns, shaOf } from './helpers/ci-refresh-fixtures.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const C8_KEYS = [
  'agent', 'agent_id', 'agent_version', 'commit_sha', 'cost_usd', 'duration_ms', 'findings_count', 'github_url', 'id',
  'model', 'pr_number', 'ran_at', 'reason', 'repo', 'runner_version', 'status', 'verdict',
].sort();

d('ci runs list (C-8, C-9, C-11, C-7)', () => {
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
  beforeEach(async () => {
    await cleanCi(pg);
  });
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((a) => a.close()));
  });

  async function setup() {
    const gh = new RefreshGitHub();
    const app = await makeCiApp(pg, { github: gh });
    apps.push(app);
    return { app, gh, repo: await newRepo(pg, ws) };
  }

  /** One workflow run and one `ci_runs` row on it. */
  async function addRow(
    repo: { id: string },
    n: number,
    row: Partial<typeof t.ciRuns.$inferInsert> = {},
    at = new Date(Date.UTC(2026, 0, 1, 0, n)),
  ) {
    const [wf] = await pg.handle.db
      .insert(t.ciWorkflowRuns)
      .values({ repoId: repo.id, githubRunId: n, runAttempt: 1, finished: true })
      .returning();
    const [r] = await pg.handle.db
      .insert(t.ciRuns)
      .values({
        repoId: repo.id,
        workflowRunId: wf!.id,
        source: 'ci',
        ranAt: at,
        githubUrl: `https://github.com/x/y/actions/runs/${n}`,
        commitSha: shaOf(n),
        prNumber: 7,
        status: 'succeeded',
        ...row,
      })
      .returning();
    return r!;
  }

  it('C-8: one row per status, field by field', async () => {
    const { app, gh, repo } = await setup();
    const agent = await newAgent(app);
    await addRow(repo, 1, { status: 'running', prNumber: null }, new Date('2026-01-01T00:01:00Z'));
    await addRow(
      repo, 2,
      {
        status: 'succeeded', agentId: agent.id, slug: 'general', agent: 'General Reviewer', verdict: 'approve', findingsCount: 0,
        costUsd: 0.25, durationMs: 900, model: 'vendor/m', agentVersion: 4, runnerVersion: '1.2.3',
      },
      new Date('2026-01-01T00:02:00Z'),
    );
    await addRow(
      repo, 3,
      { status: 'failed', reason: 'agent_failed', agentId: agent.id, slug: 'general', agent: 'General Reviewer', model: 'vendor/m', agentVersion: 4, runnerVersion: '1.2.3', durationMs: 5 },
      new Date('2026-01-01T00:03:00Z'),
    );
    await addRow(repo, 4, { status: 'skipped' }, new Date('2026-01-01T00:04:00Z'));

    const res = await listRuns(app);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['errors', 'runs']);
    const rows = (body.runs as Array<Record<string, unknown>>).filter((r) => r.repo === repo.fullName);
    expect(rows).toHaveLength(4);
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual(C8_KEYS);
      expect(r.id).toMatch(/^[0-9a-f-]{36}$/);
    }
    const at = (n: number) => rows.find((r) => String(r.github_url).endsWith(`/runs/${n}`))!;
    const base = { repo: repo.fullName };
    expect(at(1)).toEqual({
      ...base, id: at(1).id, pr_number: null, agent_id: null, agent: null, status: 'running', reason: null, verdict: null,
      findings_count: null, cost_usd: null, duration_ms: null, ran_at: '2026-01-01T00:01:00.000Z',
      github_url: 'https://github.com/x/y/actions/runs/1', commit_sha: shaOf(1), model: null, agent_version: null, runner_version: null,
    });
    expect(at(2)).toEqual({
      ...base, id: at(2).id, pr_number: 7, agent_id: agent.id, agent: 'General Reviewer', status: 'succeeded', reason: null,
      verdict: 'approve', findings_count: 0, cost_usd: 0.25, duration_ms: 900, ran_at: '2026-01-01T00:02:00.000Z',
      github_url: 'https://github.com/x/y/actions/runs/2', commit_sha: shaOf(2), model: 'vendor/m', agent_version: 4, runner_version: '1.2.3',
    });
    expect(at(3)).toMatchObject({ status: 'failed', reason: 'agent_failed', verdict: null, findings_count: null, cost_usd: null, duration_ms: 5 });
    expect(at(4)).toMatchObject({ status: 'skipped', reason: null, agent: null, agent_id: null, pr_number: 7 });
    // reading is not a refresh: no GitHub call
    expect(gh.log).toHaveLength(0);
  });

  it('C-9: 101 rows -> the 100 newest, newest first; `errors` is []', async () => {
    const { app, repo } = await setup();
    for (let i = 1; i <= 101; i++) await addRow(repo, i, {}, new Date(Date.UTC(2026, 0, 1, 0, i)));
    const body = (await listRuns(app)).json();
    expect(body.errors).toEqual([]);
    expect(body.runs).toHaveLength(100);
    const times = (body.runs as Array<{ ran_at: string }>).map((r) => r.ran_at);
    expect(times).toEqual([...times].sort().reverse());
    expect(times[0]).toBe(new Date(Date.UTC(2026, 0, 1, 0, 101)).toISOString());
    expect(times).not.toContain(new Date(Date.UTC(2026, 0, 1, 0, 1)).toISOString()); // the oldest one is cut
    expect(times).toContain(new Date(Date.UTC(2026, 0, 1, 0, 2)).toISOString());
  });

  it('C-11: ?agent_id= returns only that agent\'s rows; a whole-run row (no agent) is not in it', async () => {
    const { app, repo } = await setup();
    const a = await newAgent(app);
    const b = await newAgent(app);
    await addRow(repo, 1, { agentId: a.id, slug: 'a', agent: 'A' });
    await addRow(repo, 2, { agentId: b.id, slug: 'b', agent: 'B' });
    await addRow(repo, 3, { status: 'skipped' }); // whole run, no agent
    await addRow(repo, 4, { agentId: null, slug: 'ghost', agent: 'Ghost' });
    const res = await listRuns(app, `?agent_id=${a.id}`);
    expect(res.statusCode).toBe(200);
    const rows = res.json().runs as Array<{ agent_id: string; agent: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agent_id: a.id, agent: 'A' });
    const all = (await listRuns(app)).json().runs as unknown[];
    expect(all.length).toBeGreaterThanOrEqual(4);
  });

  it('C-11: an agent_id that is not a uuid -> 422 validation_error; an unknown agent -> 404 not_found', async () => {
    const { app } = await setup();
    const bad = await listRuns(app, '?agent_id=not-a-uuid');
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe('validation_error');
    const unknown = await listRuns(app, `?agent_id=${randomUUID()}`);
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('not_found');
  });

  it('C-7: last_run counts a row of a whole workflow run; not the row of a deleted or an unknown agent', async () => {
    const { app, repo } = await setup();
    const agent = await newAgent(app);
    await installAgent(pg, agent.id, repo, 'general');
    const last = async () =>
      ((await installations(app, agent.id)).json().installations as Array<{ last_run: { status: string; github_url: string } | null }>)[0]!.last_run;

    expect(await last()).toBeNull();
    await addRow(repo, 1, { status: 'skipped' }, new Date('2026-01-02T00:00:00Z')); // whole run, no agent: counts
    expect(await last()).toMatchObject({ status: 'skipped', github_url: 'https://github.com/x/y/actions/runs/1' });

    // newer rows that must not count
    await addRow(repo, 2, { status: 'failed', reason: 'agent_failed', agentId: null, slug: 'ghost', agent: 'Ghost' }, new Date('2026-01-03T00:00:00Z'));
    const gone = await newAgent(app);
    await addRow(repo, 3, { status: 'succeeded', agentId: gone.id, slug: 'gone', agent: 'Gone' }, new Date('2026-01-04T00:00:00Z'));
    await pg.handle.db.delete(t.agents).where(eq(t.agents.id, gone.id)); // the agent is deleted: its row loses the agent
    expect(await last()).toMatchObject({ status: 'skipped', github_url: 'https://github.com/x/y/actions/runs/1' });

    // a newer whole-run row wins again
    await addRow(repo, 5, { status: 'running' }, new Date('2026-01-05T00:00:00Z'));
    expect(await last()).toMatchObject({ status: 'running' });
  });
});
