// Covers (integration, real Postgres; GitHub is a stub client with a call log and gates, no LLM):
// - AC-15/EC-16 (H1): a finished run with a valid file -> one row per item, `succeeded` also for a red job, `failed` item ->
//   failed/agent_failed; an unfinished run -> one `running` row with PR number and job link, no agent
// - AC-16/U-3 (H2): a wrong commit, a PR not named, two items with one slug, int4 overflow, 1e999, U+0000, not JSON, a file of
//   256 KB + 1 byte -> one failed row `invalid_result`, answer 200, no agent run; exactly 256 KB and no PR named -> accepted;
//   an artifact over the limit is not downloaded; the artifact of attempt 1 is not taken for attempt 2
// - AC-17 (H3): expired (flag and 410) and missing -> no_result; invalid -> invalid_result; `cancelled` without a file ->
//   cancelled, with a valid file -> its rows; each with the job link and no agent run
// - AC-18/EC-15 (H4): the same stub refreshed twice and twice in parallel (held until both read the files) -> same rows, same
//   agent runs; attempt 2 replaces the rows and agent runs of attempt 1; a refresh holding attempt 1 while another stores
//   attempt 2 writes nothing; stale `running` rules (S7): below the highest listed id gone with 1 request, above stays,
//   a run finished by another refresh after the list was read stays, an empty list removes nothing
// - AC-19 (H5): one finished agent run per item with an installation (source ci, model, duration, cost, findings, start of
//   the workflow run), no PR, no trace, no multi-agent run; a slug without installation -> a row, no agent run
// - AC-20 (H6): each GitHub failure of the list -> code and text in `errors`, answer 200, stored rows (also a stale `running`) stay,
//   other repository updated; no token -> every repository listed; a failed artifact holds back only its run (no row / stays
//   `running` / rows of attempt 1), repository once in `errors`, the next refresh stores it and `errors` is empty
// - AC-5 (H7): fork run, null head repository, other event or file -> no row, 0 artifact requests
// - AC-6 (H8): result `[]` -> one `skipped` row, no agent run
// - NFR-1 (H9): 0 LLM calls on both routes
// - NFR-2 (H10): errors quoting the token and the signed address -> neither in the answer, app.log or console
// - NFR-4 (H11): 1 request for a never registered workflow, for only filtered runs, for stored `failed` rows; 2 repositories
//   with 3 installations, second refresh -> 2 requests
import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import type { CiRun } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import * as t from '../src/db/schema.js';
import { MockSecretsProvider } from '../src/adapters/mocks.js';
import { TimeoutError } from '../src/platform/resilience.js';
import { countingLlm, makeCiApp, newAgent, newRepo, workspaceIdOf, type CiApp } from './helpers/ci-fixtures.js';
import {
  RefreshGitHub,
  ciAgentRuns,
  cleanCi,
  http,
  installAgent,
  listRuns,
  refresh,
  rowsOf,
  shaOf,
  wfRun,
  zipOf,
  resultItem,
  type Answer,
} from './helpers/ci-refresh-fixtures.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const TOKEN = 'ghp_FAKE_TOKEN_for_tests_0000';
const SIGNED = 'https://storage.example.invalid/blob?sig=SECRETSIGNATURE';

d('ci refresh (plan 021)', () => {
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
    vi.restoreAllMocks();
    await Promise.all(apps.splice(0).map((a) => a.close()));
  });

  async function setup(opts: { llm?: Parameters<typeof makeCiApp>[1]['llm'] } = {}) {
    const gh = new RefreshGitHub();
    const app = await makeCiApp(pg, { github: gh, llm: opts.llm });
    apps.push(app);
    const repo = await newRepo(pg, ws);
    const agent = await newAgent(app);
    await installAgent(pg, agent.id, repo, 'general');
    return { app, gh, repo, agent };
  }
  const answer = async (app: CiApp): Promise<Answer> => {
    const res = await refresh(app);
    expect(res.statusCode).toBe(200);
    return res.json();
  };
  const byRun = (rows: CiRun[], id: number) => rows.filter((r) => r.github_url.endsWith(`/runs/${id}`));
  const wfRows = (repoId: string) => pg.handle.db.select().from(t.ciWorkflowRuns).where(eq(t.ciWorkflowRuns.repoId, repoId));

  // ------------------------------------------------------------------ AC-15, EC-16
  it('AC-15 / EC-16: a red job with a valid file -> one row per item (`succeeded`, `failed`); an unfinished run -> one `running` row', async () => {
    const { app, gh, repo, agent } = await setup();
    const second = await newAgent(app);
    await installAgent(pg, second.id, repo, 'second');
    gh.finished(
      repo.fullName,
      11,
      [
        { slug: 'general' },
        { slug: 'second', agent: 'B', status: 'failed', verdict: null, findings_count: null, critical: null, warning: null, suggestion: null, cost_usd: null },
      ],
      { conclusion: 'failure' },
    );
    gh.running(repo.fullName, 12);

    const res = await answer(app);
    expect(res.errors).toEqual([]);
    const done = byRun(rowsOf(res, repo.fullName), 11);
    expect(done).toHaveLength(2);
    const general = done.find((r) => r.agent === 'General Reviewer')!;
    expect(general).toEqual({
      id: general.id,
      repo: repo.fullName,
      pr_number: 7,
      agent_id: agent.id,
      agent: 'General Reviewer',
      status: 'succeeded',
      reason: null,
      verdict: 'request_changes',
      findings_count: 2,
      cost_usd: 0.0123,
      duration_ms: 4200,
      ran_at: wfRun(11).startedAt,
      github_url: `https://github.com/${repo.fullName}/actions/runs/11`,
      commit_sha: shaOf(11),
      model: 'vendor/model-x',
      agent_version: 3,
      runner_version: '1.0.0',
    });
    expect(done.find((r) => r.agent === 'B')).toMatchObject({
      status: 'failed',
      reason: 'agent_failed',
      verdict: null,
      findings_count: null,
      cost_usd: null,
      agent_id: second.id,
    });
    const running = byRun(rowsOf(res, repo.fullName), 12);
    expect(running).toHaveLength(1);
    expect(running[0]).toMatchObject({
      status: 'running',
      agent: null,
      agent_id: null,
      reason: null,
      verdict: null,
      pr_number: 7,
      github_url: `https://github.com/${repo.fullName}/actions/runs/12`,
      commit_sha: shaOf(12),
    });
  });

  // ------------------------------------------------------------------ AC-16 / U-3
  const padded = (n: number, id = 60) => {
    const base = JSON.stringify([resultItem(id)]);
    return base + ' '.repeat(n - base.length);
  };
  const invalidCases: Array<[string, (repoName: string) => { items?: Array<Record<string, unknown>> | null; zip?: Uint8Array }]> = [
    ['a commit that is not the head commit of the run', () => ({ items: [{ commit_sha: shaOf(999) }] })],
    ['a PR that GitHub does not name for that commit', () => ({ items: [{ pr_number: 8 }] })],
    ['two items with one slug', () => ({ items: [{}, { agent: 'Other' }] })],
    ['an int4 overflow', () => ({ items: [{ findings_count: 2_147_483_648 }] })],
    ['cost 1e999', () => ({ zip: zipOf(JSON.stringify([resultItem(60)]).replace('"cost_usd":0.0123', '"cost_usd":1e999')) })],
    ['U+0000 in a name', () => ({ items: [{ agent: 'a\u0000b' }] })],
    ['text that is not JSON', () => ({ zip: zipOf('not json') })],
    ['a file of 256 KB + 1 byte', () => ({ zip: zipOf(padded(262_145)) })],
    ['two entries in the zip', () => ({ zip: zipSync({ 'devdigest-result.json': strToU8('[]'), 'extra.txt': strToU8('x') }) })],
  ];
  it.each(invalidCases)('AC-16 / U-3: %s -> one failed row `invalid_result`, answer 200, no agent run', async (_label, make) => {
    const { app, gh, repo, agent } = await setup();
    const spec = make(repo.fullName);
    gh.finished(repo.fullName, 60, spec.items === undefined ? null : (spec.items as never), {}, spec.zip);
    const res = await answer(app);
    const rows = rowsOf(res, repo.fullName);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'failed',
      reason: 'invalid_result',
      agent: null,
      agent_id: null,
      github_url: `https://github.com/${repo.fullName}/actions/runs/60`,
    });
    expect(await ciAgentRuns(pg, agent.id)).toHaveLength(0);
    expect(res.errors).toEqual([]);
  });

  const exact256k = () => {
    const base = JSON.stringify([resultItem(61, { pr_number: 999 })]);
    return base + ' '.repeat(262_144 - base.length);
  };
  it('AC-16: exactly 256 KB unpacked and no PR named for the commit -> accepted', async () => {
    const { app, gh, repo } = await setup();
    gh.finished(repo.fullName, 61, null, { pullRequests: [] }, zipOf(exact256k()));
    const rows = rowsOf(await answer(app), repo.fullName);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'succeeded', pr_number: 999 });
  });

  it('AC-16: a PR that GitHub names only by branch (other commit) is not compared', async () => {
    const { app, gh, repo } = await setup();
    gh.finished(repo.fullName, 62, [{ pr_number: 12 }], { pullRequests: [{ number: 9, headSha: shaOf(5) }] });
    expect(rowsOf(await answer(app), repo.fullName)[0]).toMatchObject({ status: 'succeeded', pr_number: 12 });
  });

  it('AC-16: an artifact whose size is over the limit is not downloaded; a refused download is `invalid_result`', async () => {
    const { app, gh, repo } = await setup();
    gh.finished(repo.fullName, 63, [{}]);
    gh.state(repo.fullName).artifacts['63:devdigest-result-1']!.sizeBytes = 262_145;
    const rows = rowsOf(await answer(app), repo.fullName);
    expect(rows[0]).toMatchObject({ status: 'failed', reason: 'invalid_result' });
    expect(gh.calls('downloadArtifact')).toHaveLength(0);

    const other = await newRepo(pg, ws);
    await installAgent(pg, (await newAgent(app)).id, other, 'x');
    gh.finished(other.fullName, 64, [{}]);
    gh.state(other.fullName).downloads[640 + 1] = { ok: false, reason: 'too_large' };
    expect(rowsOf(await answer(app), other.fullName)[0]).toMatchObject({ status: 'failed', reason: 'invalid_result' });
  });

  it('AC-16: the artifact of attempt 1 is not taken for attempt 2 (the request names attempt 2)', async () => {
    const { app, gh, repo } = await setup();
    gh.finished(repo.fullName, 65, [{}]); // artifact `devdigest-result-1`
    gh.state(repo.fullName).runs[0]!.attempt = 2; // the run was started again, no artifact of attempt 2 yet
    const rows = rowsOf(await answer(app), repo.fullName);
    expect(gh.calls('findRunArtifact', repo.fullName).map((c) => c.arg)).toEqual([{ runId: 65, name: 'devdigest-result-2' }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'failed', reason: 'no_result' });
  });

  // ------------------------------------------------------------------ AC-17
  it('AC-17: no artifact -> no_result; expired (flag, 410) -> no_result; cancelled without a file -> cancelled; each with the job link and no agent run', async () => {
    const { app, gh, repo, agent } = await setup();
    const full = repo.fullName;
    gh.finished(full, 71, null, { conclusion: 'failure' }); // no artifact
    gh.finished(full, 72, [{}]);
    gh.state(full).artifacts['72:devdigest-result-1']!.expired = true; // expired flag
    gh.finished(full, 73, [{}]);
    gh.state(full).downloads[731] = { ok: false, reason: 'expired' }; // 410 on download
    gh.finished(full, 74, null, { conclusion: 'cancelled' });
    gh.finished(full, 75, [], {}, zipOf('{"not":"a list"}')); // invalid
    const rows = rowsOf(await answer(app), full);
    const reason = (id: number) => byRun(rows, id).map((r) => [r.status, r.reason]);
    expect(reason(71)).toEqual([['failed', 'no_result']]);
    expect(reason(72)).toEqual([['failed', 'no_result']]);
    expect(reason(73)).toEqual([['failed', 'no_result']]);
    expect(reason(74)).toEqual([['failed', 'cancelled']]);
    expect(reason(75)).toEqual([['failed', 'invalid_result']]);
    for (const id of [71, 72, 73, 74, 75]) {
      expect(byRun(rows, id)[0]).toMatchObject({ agent: null, agent_id: null, github_url: `https://github.com/${full}/actions/runs/${id}` });
    }
    expect(gh.calls('downloadArtifact').map((c) => c.arg)).not.toContain(721); // the expired flag is not downloaded
    expect(await ciAgentRuns(pg, agent.id)).toHaveLength(0);
  });

  it('AC-17: a `cancelled` run with a valid file -> its rows (succeeded)', async () => {
    const { app, gh, repo } = await setup();
    gh.finished(repo.fullName, 76, [{}], { conclusion: 'cancelled' });
    expect(rowsOf(await answer(app), repo.fullName)).toEqual([expect.objectContaining({ status: 'succeeded', agent: 'General Reviewer' })]);
  });

  // ------------------------------------------------------------------ AC-18
  it('AC-18: the same stub refreshed twice -> the same rows and the same number of agent runs', async () => {
    const { app, gh, repo, agent } = await setup();
    gh.finished(repo.fullName, 80, [{}]);
    const first = rowsOf(await answer(app), repo.fullName);
    const runs1 = await ciAgentRuns(pg, agent.id);
    const second = rowsOf(await answer(app), repo.fullName);
    expect(second).toEqual(first);
    expect(await ciAgentRuns(pg, agent.id)).toEqual(runs1);
    expect(runs1).toHaveLength(1);
  });

  it('AC-18 / EC-15: two refreshes held until both have read the files -> one row, one agent run', async () => {
    const { app, gh, repo, agent } = await setup();
    gh.finished(repo.fullName, 81, [{}, { slug: 'unknown', agent: 'Not installed' }]);
    gh.barrier('downloadArtifact', 2);
    const [a, b] = await Promise.all([refresh(app), refresh(app)]);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(gh.calls('downloadArtifact')).toHaveLength(2); // both did read it
    const rows = rowsOf((await listRuns(app)).json(), repo.fullName);
    expect(rows.map((r) => r.agent).sort()).toEqual(['General Reviewer', 'Not installed']);
    expect(await ciAgentRuns(pg, agent.id)).toHaveLength(1);
    expect(await wfRows(repo.id)).toHaveLength(1);
  });

  it('AC-18: attempt 2 with a valid file replaces the failed row of attempt 1; its agent run is replaced too', async () => {
    const { app, gh, repo, agent } = await setup();
    gh.finished(repo.fullName, 82, [{ slug: 'general', findings_count: 1 }]);
    await answer(app);
    const before = await ciAgentRuns(pg, agent.id);
    expect(before).toHaveLength(1);

    // attempt 2, valid file for two agents
    const second = await newAgent(app);
    await installAgent(pg, second.id, repo, 'second');
    gh.finished(repo.fullName, 82, [{ findings_count: 5 }, { slug: 'second', agent: 'B' }], { attempt: 2 });
    const rows = rowsOf(await answer(app), repo.fullName);
    expect(rows.map((r) => r.agent).sort()).toEqual(['B', 'General Reviewer']);
    expect(rows.find((r) => r.agent === 'General Reviewer')!.findings_count).toBe(5);
    const after = await ciAgentRuns(pg, agent.id);
    expect(after).toHaveLength(1);
    expect(after[0]!.id).not.toBe(before[0]!.id); // replaced, not accumulated
    expect(after[0]!.findingsCount).toBe(5);
    expect(await ciAgentRuns(pg, second.id)).toHaveLength(1);
    expect((await wfRows(repo.id))[0]!.runAttempt).toBe(2);
  });

  it('AC-18: a failed row of attempt 1 is gone after attempt 2 with a valid file', async () => {
    const { app, gh, repo } = await setup();
    gh.finished(repo.fullName, 83, null, { conclusion: 'failure' });
    expect(rowsOf(await answer(app), repo.fullName)[0]).toMatchObject({ status: 'failed', reason: 'no_result' });
    gh.finished(repo.fullName, 83, [{}], { attempt: 2 });
    const rows = rowsOf(await answer(app), repo.fullName);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'succeeded', agent: 'General Reviewer' });
  });

  it('AC-18: a refresh that holds attempt 1 while another stores attempt 2 writes nothing: the rows and agent runs of attempt 2 stay', async () => {
    const { app, gh, repo, agent } = await setup();
    gh.finished(repo.fullName, 84, [{ findings_count: 1 }]);
    const held = gh.hold('downloadArtifact');
    const a = refresh(app);
    await held.reached; // A has read the file of attempt 1
    gh.finished(repo.fullName, 84, [{ findings_count: 9 }], { attempt: 2 });
    const b = await refresh(app);
    expect(b.statusCode).toBe(200);
    held.release();
    expect((await a).statusCode).toBe(200);

    const rows = rowsOf((await listRuns(app)).json(), repo.fullName);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ findings_count: 9, status: 'succeeded' });
    const agentRuns = await ciAgentRuns(pg, agent.id);
    expect(agentRuns).toHaveLength(1);
    expect(agentRuns[0]!.findingsCount).toBe(9);
    expect((await wfRows(repo.id))[0]!.runAttempt).toBe(2);
  });

  // ------------------------------------------------------------------ AC-15 stale `running` runs (S7)
  describe('runs that are not in the list', () => {
    it('`running` below the highest listed id is gone, with 1 request', async () => {
      const { app, gh, repo } = await setup();
      gh.running(repo.fullName, 5);
      gh.finished(repo.fullName, 9, [{}]);
      expect(byRun(rowsOf(await answer(app), repo.fullName), 5)).toHaveLength(1);
      gh.state(repo.fullName).runs = [gh.state(repo.fullName).runs.find((r) => r.id === 9)!];
      gh.resetLog();
      const rows = rowsOf(await answer(app), repo.fullName);
      expect(byRun(rows, 5)).toHaveLength(0);
      expect(byRun(rows, 9)).toHaveLength(1);
      expect(gh.log).toHaveLength(1);
      expect((await wfRows(repo.id)).map((w) => w.githubRunId)).toEqual([9]);
    });

    it('`running` above the highest listed id stays', async () => {
      const { app, gh, repo } = await setup();
      gh.running(repo.fullName, 20);
      await answer(app);
      gh.state(repo.fullName).runs = [];
      gh.finished(repo.fullName, 9, [{}]);
      const rows = rowsOf(await answer(app), repo.fullName);
      expect(byRun(rows, 20)).toHaveLength(1);
      expect(byRun(rows, 20)[0]!.status).toBe('running');
      expect(byRun(rows, 9)).toHaveLength(1);
    });

    it('a finished row is never removed by this rule', async () => {
      const { app, gh, repo } = await setup();
      gh.finished(repo.fullName, 5, []);
      gh.finished(repo.fullName, 4, null, { conclusion: 'failure' });
      await answer(app);
      gh.state(repo.fullName).runs = [];
      gh.finished(repo.fullName, 9, [{}]);
      const rows = rowsOf(await answer(app), repo.fullName);
      expect(byRun(rows, 5)[0]).toMatchObject({ status: 'skipped' });
      expect(byRun(rows, 4)[0]).toMatchObject({ status: 'failed', reason: 'no_result' });
    });

    it('a run finished by another refresh after the list was read stays', async () => {
      const { app, gh, repo } = await setup();
      gh.running(repo.fullName, 5);
      await answer(app); // 5 stored as running
      gh.state(repo.fullName).runs = [];
      gh.finished(repo.fullName, 9, [{}]);
      const held = gh.hold('listWorkflowRuns');
      const a = refresh(app); // A read [9]; 5 is not in its list and below 9
      await held.reached;
      gh.finished(repo.fullName, 5, []); // B sees 5 finished
      await answer(app);
      held.release();
      expect((await a).statusCode).toBe(200);
      const rows = rowsOf((await listRuns(app)).json(), repo.fullName);
      expect(byRun(rows, 5)).toEqual([expect.objectContaining({ status: 'skipped' })]);
    });

    it('an empty list removes nothing', async () => {
      const { app, gh, repo } = await setup();
      gh.running(repo.fullName, 5);
      await answer(app);
      gh.state(repo.fullName).runs = [];
      gh.resetLog();
      const rows = rowsOf(await answer(app), repo.fullName);
      expect(byRun(rows, 5)).toHaveLength(1);
      expect(gh.log).toHaveLength(1);
    });
  });

  // ------------------------------------------------------------------ AC-19
  it('AC-19: one finished agent run per item with an installation; a slug without installation -> a row with the file name, no agent run', async () => {
    const { app, gh, repo, agent } = await setup();
    const db = pg.handle.db;
    const multiBefore = (await db.select().from(t.multiAgentRuns)).length;
    gh.finished(repo.fullName, 90, [
      { slug: 'general', findings_count: 4, duration_ms: 1234, cost_usd: 0.5, model: 'vendor/model-y' },
      { slug: 'ghost', agent: 'Ghost agent' },
    ]);
    gh.finished(repo.fullName, 91, [{ slug: 'general', status: 'failed', verdict: null, findings_count: null, critical: null, warning: null, suggestion: null, cost_usd: null }]);
    const rows = rowsOf(await answer(app), repo.fullName);

    expect(byRun(rows, 90).find((r) => r.agent === 'Ghost agent')).toMatchObject({ agent_id: null, status: 'succeeded' });
    const runs = await ciAgentRuns(pg, agent.id);
    expect(runs).toHaveLength(2);
    const done = runs.find((r) => r.status === 'done')!;
    expect(done).toMatchObject({
      source: 'ci',
      model: 'vendor/model-y',
      durationMs: 1234,
      costUsd: 0.5,
      findingsCount: 4,
      prId: null,
      workspaceId: ws,
    });
    expect(done.ranAt.toISOString()).toBe(wfRun(90).startedAt); // the start of the workflow run
    expect(runs.find((r) => r.status === 'failed')).toMatchObject({ source: 'ci', findingsCount: null });
    // no agent run for the slug without installation
    const all = await db.select().from(t.agentRuns).where(eq(t.agentRuns.source, 'ci'));
    expect(all).toHaveLength(2);
    // no trace, no multi-agent run
    expect(await db.select().from(t.runTraces).where(inArray(t.runTraces.runId, runs.map((r) => r.id)))).toHaveLength(0);
    expect((await db.select().from(t.multiAgentRuns)).length).toBe(multiBefore);
    // the ci_runs row points at its agent run
    const linked = await db.select().from(t.ciRuns).where(and(eq(t.ciRuns.repoId, repo.id), eq(t.ciRuns.slug, 'general')));
    expect(linked.map((r) => r.agentRunId).sort()).toEqual(runs.map((r) => r.id).sort());
  });

  it('AC-19: the agent runs of a refresh survive an API restart unchanged (a boot sweep ran and touched only a local running run)', async () => {
    const { app, gh, repo, agent } = await setup();
    const second = await newAgent(app);
    await installAgent(pg, second.id, repo, 'second');
    const stranger = await newAgent(app);
    const db = pg.handle.db;
    const [orphan] = await db
      .insert(t.agentRuns)
      .values({ workspaceId: ws, agentId: stranger.id, status: 'running', source: 'local' })
      .returning();
    gh.finished(repo.fullName, 195, [
      { slug: 'general', findings_count: 4, duration_ms: 1234, cost_usd: 0.5, model: 'vendor/model-y' },
      { slug: 'second', agent: 'B', status: 'failed', verdict: null, findings_count: null, critical: null, warning: null, suggestion: null, cost_usd: null, duration_ms: 77 },
    ]);
    const first = await answer(app);
    const before = [...(await ciAgentRuns(pg, agent.id)), ...(await ciAgentRuns(pg, second.id))].sort((a, b) => a.id.localeCompare(b.id));
    expect(before.map((r) => r.status).sort()).toEqual(['done', 'failed']);
    expect(before.every((r) => r.source === 'ci')).toBe(true);

    // restart: a second app on the same database runs whatever runs at boot (reapStaleRuns)
    await app.close();
    apps.splice(apps.indexOf(app), 1);
    const again = await makeCiApp(pg, { github: gh });
    apps.push(again);

    const after = [...(await ciAgentRuns(pg, agent.id)), ...(await ciAgentRuns(pg, second.id))].sort((a, b) => a.id.localeCompare(b.id));
    expect(after).toEqual(before); // same id, status, source, model, duration, cost, findings, ranAt
    expect(rowsOf((await listRuns(again)).json(), repo.fullName)).toEqual(rowsOf(first, repo.fullName));
    // the sweep really ran: it failed the orphaned local run
    const [swept] = await db.select().from(t.agentRuns).where(eq(t.agentRuns.id, orphan!.id));
    expect(swept!.status).toBe('failed');
  });

  it("AC-19: the PR's run list, the cost in the PR list and the multi-agent runs are the same after a refresh", async () => {
    const { app, gh, repo, agent } = await setup();
    const db = pg.handle.db;
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId: ws, repoId: repo.id, number: 7, title: 'A PR', author: 'dev', branch: 'feat', base: 'main',
        headSha: shaOf(196), additions: 5, deletions: 1, filesCount: 1, status: 'needs_review',
      })
      .returning();
    await db.insert(t.agentRuns).values({
      workspaceId: ws, agentId: agent.id, prId: pr!.id, status: 'done', source: 'local', provider: 'openrouter',
      model: 'vendor/model-x', costUsd: 0.4, durationMs: 900, findingsCount: 1,
    });
    const read = async () => ({
      prList: (await app.inject({ method: 'GET', url: `/repos/${repo.id}/pulls` })).json(),
      prRuns: (await app.inject({ method: 'GET', url: `/pulls/${pr!.id}/runs` })).json(),
      // no route lists multi-agent runs: compare the whole table
      multi: await db.select().from(t.multiAgentRuns),
    });
    const before = await read();
    expect(JSON.stringify(before.prList)).toContain('0.4'); // the cost is there to be compared
    expect(before.prRuns).toHaveLength(1);

    gh.finished(repo.fullName, 196, [{ slug: 'general', pr_number: 7, cost_usd: 0.5 }]);
    await answer(app);
    expect(await ciAgentRuns(pg, agent.id)).toHaveLength(2); // the ci run is stored for the same agent and PR number

    expect(await read()).toEqual(before);
  });

  // ------------------------------------------------------------------ AC-6, AC-5
  it('AC-6: a result file `[]` -> one `skipped` row, no agent run', async () => {
    const { app, gh, repo, agent } = await setup();
    gh.finished(repo.fullName, 100, []);
    const rows = rowsOf(await answer(app), repo.fullName);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'skipped', reason: null, agent: null, agent_id: null, verdict: null });
    expect(await ciAgentRuns(pg, agent.id)).toHaveLength(0);
  });

  it('AC-5: a fork run (also with a null head repository), another event or file -> no row and 0 artifact requests', async () => {
    const { app, gh, repo } = await setup();
    const full = repo.fullName;
    gh.finished(full, 110, [{}], { headRepo: 'evil/fork' });
    gh.finished(full, 111, [{}], { headRepo: null });
    gh.finished(full, 112, [{}], { event: 'push' });
    gh.finished(full, 113, [{}], { path: '.github/workflows/other.yml' });
    gh.finished(full, 114, [{}], { repo: 'acme/another' });
    const res = await answer(app);
    expect(rowsOf(res, full)).toHaveLength(0);
    expect(res.errors).toEqual([]);
    expect(gh.calls('findRunArtifact')).toHaveLength(0);
    expect(gh.calls('downloadArtifact')).toHaveLength(0);
    expect(await wfRows(repo.id)).toHaveLength(0);
  });

  // ------------------------------------------------------------------ AC-20
  describe('GitHub failures', () => {
    const cases: Array<[string, () => Error, string, string]> = [
      ['401', () => http(401), 'github_token_missing', 'invalid or expired'],
      ['403', () => http(403), 'github_permission_missing', 'Actions: read'],
      ['404', () => http(404), 'github_permission_missing', 'Actions: read'],
      ['429', () => http(429), 'github_unavailable', 'rate limit'],
      ['a 403 rate limit', () => http(403, { 'x-ratelimit-remaining': '0' }), 'github_unavailable', 'rate limit'],
      ['500', () => http(500), 'github_unavailable', '500'],
      ['a timeout', () => new TimeoutError(30_000), 'github_unavailable', 'timeout'],
      ['a network error', () => new Error('fetch failed'), 'github_unavailable', 'network error'],
    ];
    it.each(cases)('the list fails with %s: the other repository is updated, this one keeps its `running` row and is in `errors`', async (_l, mk, code, text) => {
      const { app, gh, repo } = await setup();
      const other = await newRepo(pg, ws);
      await installAgent(pg, (await newAgent(app)).id, other, 'o');
      gh.running(repo.fullName, 5);
      await answer(app);

      gh.failures.push({ method: 'listWorkflowRuns', repo: repo.fullName, error: mk() });
      gh.finished(other.fullName, 7, [{ slug: 'o' }]);
      const res = await answer(app);
      expect(res.errors).toEqual([{ repo: repo.fullName, code, message: expect.stringContaining(text) }]);
      expect(rowsOf(res, other.fullName)).toHaveLength(1);
      expect(rowsOf(res, repo.fullName)).toEqual([expect.objectContaining({ status: 'running' })]);
    });

    it('a rate limit is reported as "rate limit", not "timeout"', async () => {
      const { app, gh, repo } = await setup();
      gh.failures.push({ method: 'listWorkflowRuns', error: http(429) });
      const res = await answer(app);
      expect(res.errors[0]!.message).toContain('rate limit');
      expect(res.errors[0]!.message).not.toContain('timeout');
      expect(res.errors[0]!.repo).toBe(repo.fullName);
    });

    it('hasWorkflow fails -> the repository is in `errors`, nothing stored', async () => {
      const { app, gh, repo } = await setup();
      gh.failures.push({ method: 'hasWorkflow', error: http(403) });
      gh.finished(repo.fullName, 5, [{}]);
      const res = await answer(app);
      expect(res.errors).toHaveLength(1);
      expect(rowsOf(res, repo.fullName)).toHaveLength(0);
    });

    it('a storage 403 (a plain error of the download) -> github_unavailable', async () => {
      const { app, gh, repo } = await setup();
      gh.finished(repo.fullName, 5, [{}]);
      gh.failures.push({ method: 'downloadArtifact', error: new Error('artifact storage request failed') });
      const res = await answer(app);
      expect(res.errors).toEqual([expect.objectContaining({ repo: repo.fullName, code: 'github_unavailable' })]);
    });

    it('no token -> every repository is listed in `errors` with github_token_missing, answer 200', async () => {
      const app = await makeCiApp(pg, { github: null, secrets: new MockSecretsProvider({}) });
      apps.push(app);
      const r1 = await newRepo(pg, ws);
      const r2 = await newRepo(pg, ws);
      const agent = await newAgent(app);
      await installAgent(pg, agent.id, r1, 'a');
      await installAgent(pg, agent.id, r2, 'a');
      const res = await refresh(app);
      expect(res.statusCode).toBe(200);
      const body = res.json() as Answer;
      expect(body.errors.map((e) => e.repo).sort()).toEqual([r1.fullName, r2.fullName].sort());
      expect(body.errors.every((e) => e.code === 'github_token_missing')).toBe(true);
    });

    it('a failed list changes nothing: a stale `running` run (S7) stays too', async () => {
      const { app, gh, repo } = await setup();
      gh.running(repo.fullName, 5);
      await answer(app);
      gh.state(repo.fullName).runs = [];
      gh.finished(repo.fullName, 9, [{}]);
      gh.failures.push({ method: 'listWorkflowRuns', error: http(500) });
      const res = await answer(app);
      expect(res.errors).toHaveLength(1);
      expect(byRun(rowsOf(res, repo.fullName), 5)).toEqual([expect.objectContaining({ status: 'running' })]);
      expect(byRun(rowsOf(res, repo.fullName), 9)).toHaveLength(0);
      expect((await wfRows(repo.id)).map((w) => w.githubRunId)).toEqual([5]);
    });

    it('a failed artifact holds back only its run: no row / `running` stays / rows of attempt 1 stay; once in `errors`; the next refresh stores it', async () => {
      const { app, gh, repo, agent } = await setup();
      const full = repo.fullName;
      // run 41: no row yet; run 42: stored `running`; run 43: attempt 1 stored; run 44: fine
      gh.running(full, 42);
      gh.finished(full, 43, [{ findings_count: 1 }]);
      await answer(app);
      gh.finished(full, 41, [{}]);
      gh.finished(full, 42, [{}]); // finished now
      gh.finished(full, 43, [{ findings_count: 8 }], { attempt: 2 });
      gh.finished(full, 44, [{ slug: 'general', findings_count: 3 }]);
      gh.failures.push({ method: 'downloadArtifact', when: (id) => [411, 421, 432].includes(id as number), error: http(500) });

      const res = await answer(app);
      const rows = rowsOf(res, full);
      expect(res.errors).toEqual([expect.objectContaining({ repo: full })]); // the repository once, not once per run
      expect(byRun(rows, 41)).toHaveLength(0); // no row, not `failed`
      expect(byRun(rows, 42)).toEqual([expect.objectContaining({ status: 'running' })]); // stays, not `failed`
      expect(byRun(rows, 43)).toEqual([expect.objectContaining({ status: 'succeeded', findings_count: 1 })]); // attempt 1
      expect(byRun(rows, 44)).toEqual([expect.objectContaining({ status: 'succeeded', findings_count: 3 })]); // stored
      expect(rows.some((r) => r.reason === 'no_result' || r.reason === 'invalid_result')).toBe(false);

      // the next refresh tries the unread runs again and stores what was missed
      gh.failures = [];
      const next = await answer(app);
      expect(next.errors).toEqual([]);
      const after = rowsOf(next, full);
      expect(byRun(after, 41)).toEqual([expect.objectContaining({ status: 'succeeded' })]);
      expect(byRun(after, 42)).toEqual([expect.objectContaining({ status: 'succeeded' })]);
      expect(byRun(after, 43)).toEqual([expect.objectContaining({ status: 'succeeded', findings_count: 8 })]);
      expect(byRun(after, 44)).toHaveLength(1);
      expect((await ciAgentRuns(pg, agent.id)).length).toBe(4);
    });

    it('a failed artifact lookup (not the download) also holds back only its run', async () => {
      const { app, gh, repo } = await setup();
      gh.finished(repo.fullName, 45, [{}]);
      gh.finished(repo.fullName, 46, [{}]);
      gh.failures.push({ method: 'findRunArtifact', when: (a) => (a as { runId: number }).runId === 45, error: http(502) });
      const res = await answer(app);
      expect(res.errors).toHaveLength(1);
      expect(byRun(rowsOf(res, repo.fullName), 45)).toHaveLength(0);
      expect(byRun(rowsOf(res, repo.fullName), 46)).toHaveLength(1);
    });
  });

  // ------------------------------------------------------------------ NFR-1, NFR-2
  it('NFR-1: refresh and the list make no LLM call', async () => {
    const { llm, counter } = countingLlm();
    const { app, gh, repo } = await setup({ llm });
    gh.finished(repo.fullName, 120, [{}]);
    gh.running(repo.fullName, 121);
    await answer(app);
    expect((await listRuns(app)).statusCode).toBe(200);
    expect((await listRuns(app, `?agent_id=${(await pg.handle.db.select().from(t.agents).limit(1))[0]!.id}`)).statusCode).toBe(200);
    expect(counter.calls).toBe(0);
  });

  it('NFR-2: errors that quote the token or the signed address -> neither in the answer, app.log or the console', async () => {
    const { app, gh, repo } = await setup();
    const other = await newRepo(pg, ws);
    await installAgent(pg, (await newAgent(app)).id, other, 'o');
    const logged: unknown[] = [];
    for (const level of ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const) {
      vi.spyOn(app.log, level).mockImplementation(((...a: unknown[]) => {
        logged.push(a);
      }) as never);
    }
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, m).mockImplementation(((...a: unknown[]) => {
        logged.push(a);
      }) as never);
    }
    const quote = (e: Error) => Object.assign(e, { cause: new Error(`${TOKEN} ${SIGNED}`), url: SIGNED });
    gh.failures.push({
      method: 'listWorkflowRuns',
      repo: repo.fullName,
      error: quote(http(500, {}, `Bad credentials ${TOKEN} at ${SIGNED}`)),
    });
    gh.finished(other.fullName, 130, [{ slug: 'o' }]);
    gh.failures.push({
      method: 'downloadArtifact',
      error: quote(new Error(`connect failed ${TOKEN} ${SIGNED}`)),
    });
    const res = await refresh(app);
    expect(res.statusCode).toBe(200);
    expect((res.json() as Answer).errors).toHaveLength(2);
    const everything = [res.body, JSON.stringify(logged)].join('\n');
    expect(everything).not.toContain(TOKEN);
    expect(everything).not.toContain('SECRETSIGNATURE');
  });

  // ------------------------------------------------------------------ NFR-4
  describe('NFR-4: requests', () => {
    it('a workflow that was never registered -> 1 request, no error, no rows, again 1 on the next refresh', async () => {
      const { app, gh, repo } = await setup();
      gh.state(repo.fullName).workflow = false;
      const res = await answer(app);
      expect(res.errors).toEqual([]);
      expect(rowsOf(res, repo.fullName)).toHaveLength(0);
      expect(gh.log.map((c) => c.method)).toEqual(['hasWorkflow']);
      gh.resetLog();
      await answer(app);
      expect(gh.log.map((c) => c.method)).toEqual(['hasWorkflow']);
    });

    it('only filtered runs -> 1 request (the runs) on the refresh after the first', async () => {
      const { app, gh, repo } = await setup();
      gh.finished(repo.fullName, 140, [{}], { headRepo: 'evil/fork' });
      gh.finished(repo.fullName, 141, [{}], { event: 'push' });
      await answer(app);
      expect(gh.log.map((c) => c.method)).toEqual(['hasWorkflow', 'listWorkflowRuns']); // the first refresh that sees the workflow: 2
      gh.resetLog();
      await answer(app);
      expect(gh.log.map((c) => c.method)).toEqual(['listWorkflowRuns']);
    });

    it('stored `failed` rows (no result, invalid result) are not read again: 1 request', async () => {
      const { app, gh, repo } = await setup();
      gh.finished(repo.fullName, 150, null, { conclusion: 'failure' });
      gh.finished(repo.fullName, 151, [], {}, zipOf('nope'));
      gh.finished(repo.fullName, 152, null, { conclusion: 'cancelled' });
      await answer(app);
      gh.resetLog();
      const res = await answer(app);
      expect(gh.log.map((c) => c.method)).toEqual(['listWorkflowRuns']);
      expect(rowsOf(res, repo.fullName)).toHaveLength(3);
    });

    it('2 repositories with 3 installations, the second refresh -> 2 requests', async () => {
      const { app, gh, repo, agent } = await setup();
      const b = await newAgent(app);
      await installAgent(pg, b.id, repo, 'b');
      const repo2 = await newRepo(pg, ws);
      await installAgent(pg, agent.id, repo2, 'general');
      gh.finished(repo.fullName, 160, [{ slug: 'general' }, { slug: 'b', agent: 'B' }]);
      gh.finished(repo2.fullName, 161, [{}]);
      gh.running(repo2.fullName, 162);
      await answer(app);
      expect(gh.calls('hasWorkflow')).toHaveLength(2); // the flag is set once per repository
      gh.resetLog();
      const res = await answer(app);
      expect(gh.log.map((c) => c.method)).toEqual(['listWorkflowRuns', 'listWorkflowRuns']);
      expect(gh.log.map((c) => c.repo).sort()).toEqual([repo.fullName, repo2.fullName].sort());
      expect(res.runs.length).toBeGreaterThanOrEqual(4);
    });

    it('a run that finished since the last refresh is read once (artifact + download), then not again', async () => {
      const { app, gh, repo } = await setup();
      gh.running(repo.fullName, 170);
      await answer(app);
      gh.resetLog();
      gh.finished(repo.fullName, 170, [{}]);
      await answer(app);
      expect(gh.log.map((c) => c.method)).toEqual(['listWorkflowRuns', 'findRunArtifact', 'downloadArtifact']);
      gh.resetLog();
      await answer(app);
      expect(gh.log.map((c) => c.method)).toEqual(['listWorkflowRuns']);
    });
  });
});

