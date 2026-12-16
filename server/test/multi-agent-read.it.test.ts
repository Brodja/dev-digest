// Covers:
// - C-3 (H17): GET /multi-agent-runs/:id field by field (id, pr_id, pr_number, pr_title, ran_at ISO, agent_count, totals, columns, groups); null totals
// - C-4 (H18): every AgentColumn field for a done and a failed column, columns in the requested order; a deleted agent -> null id / name, column stays
// - C-5 (H19): column findings equal the items of GET /pulls/:id/reviews, ordered by severity, file, start line
// - C-6 / C-7 (H20, H21): FindingGroup and GroupTake fields through the API (conflict, takes, finding_ids)
// - C-8 / AC-11 (H11, H22): GET /multi-agent/estimates item per workspace agent (also disabled); mean over `done` runs, unknown cost / duration left out, null without runs
// - C-9 (H23): GET /repos/:id/multi-agent-runs field by field; 21 runs -> 20 newest first; a run with no agent run left is skipped
// - C-10 (H24): 404 not_found for unknown / foreign / emptied run and unknown / foreign repo; 422 for a non-uuid id; 400 invalid_run_request for `{}`
// - NFR-1 (H12, part): every read route makes 0 model calls
// - AC-7 (H7, part): two runs on one PR each return only their own columns, findings, totals and groups
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { StubLLM } from './helpers/eval-stub.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { intentMocks } from './setup/intent-mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

type Obj = Record<string, unknown>;
/** key -> `typeof`, `null` for null, `array` for arrays: the shape of a contract object. */
const shape = (o: Obj) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v]));

interface FindingSpec {
  file: string;
  start: number;
  end: number;
  severity?: 'CRITICAL' | 'WARNING' | 'SUGGESTION';
  title?: string;
}
interface ColumnSpec {
  agentId: string | null;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  durationMs?: number | null;
  costUsd?: number | null;
  error?: string | null;
  findings?: FindingSpec[];
  summary?: string;
  verdict?: string;
  score?: number;
}

d('multi-agent read API (Testcontainers pg)', () => {
  let pg: PgFixture;
  let db: PgFixture['handle']['db'];
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ws: string;
  let otherWs: string;
  let openai: StubLLM;
  let intent: ReturnType<typeof intentMocks>;
  let seq = 0;

  const newAgent = async (o: { workspaceId?: string; enabled?: boolean; name?: string } = {}) => {
    const [a] = await db
      .insert(t.agents)
      .values({
        workspaceId: o.workspaceId ?? ws,
        name: o.name ?? `read-agent-${seq++}`,
        provider: 'openai',
        model: 'model-x',
        systemPrompt: 'p',
        enabled: o.enabled ?? true,
      })
      .returning();
    return a!;
  };

  const newPr = async (workspaceId = ws, repoId?: string) => {
    const n = seq++;
    let repo = repoId;
    if (!repo) {
      const [r] = await db
        .insert(t.repos)
        .values({ workspaceId, owner: 'acme', name: `rd-${n}`, fullName: `acme/rd-${n}` })
        .returning();
      repo = r!.id;
    }
    const [pr] = await db
      .insert(t.pullRequests)
      .values({ workspaceId, repoId: repo, number: 100 + n, title: `PR title ${n}`, author: 'a', branch: 'b', base: 'main', headSha: 'x' })
      .returning();
    return pr!;
  };

  /** A multi-agent run with its agent runs (by position), reviews and findings, written straight to the tables. */
  async function newRun(
    pr: { id: string; workspaceId: string },
    columns: ColumnSpec[],
    o: { ranAt?: Date } = {},
  ) {
    const [parent] = await db
      .insert(t.multiAgentRuns)
      .values({ workspaceId: pr.workspaceId, prId: pr.id, ...(o.ranAt ? { ranAt: o.ranAt } : {}) })
      .returning();
    const runIds: string[] = [];
    const reviewIds: (string | null)[] = [];
    const findingIds: string[][] = [];
    for (const [i, c] of columns.entries()) {
      const [run] = await db
        .insert(t.agentRuns)
        .values({
          workspaceId: pr.workspaceId,
          agentId: c.agentId,
          prId: pr.id,
          provider: 'openai',
          model: 'model-x',
          status: c.status,
          durationMs: c.durationMs === undefined ? (c.status === 'running' ? null : 1000) : c.durationMs,
          costUsd: c.costUsd === undefined ? (c.status === 'done' ? 0.01 : null) : c.costUsd,
          error: c.error ?? null,
          score: c.status === 'done' ? (c.score ?? 61) : null,
          source: 'local',
          multiAgentRunId: parent!.id,
          multiAgentPosition: i,
        })
        .returning();
      runIds.push(run!.id);
      const ids: string[] = [];
      if (c.status === 'done') {
        const [review] = await db
          .insert(t.reviews)
          .values({ workspaceId: pr.workspaceId, prId: pr.id, agentId: c.agentId, runId: run!.id, kind: 'review', verdict: c.verdict ?? 'comment', summary: c.summary ?? `summary ${i}`, score: c.score ?? 61, model: 'model-x' })
          .returning();
        reviewIds.push(review!.id);
        for (const f of c.findings ?? []) {
          const [row] = await db
            .insert(t.findings)
            .values({ reviewId: review!.id, file: f.file, startLine: f.start, endLine: f.end, severity: f.severity ?? 'WARNING', category: 'bug', title: f.title ?? `t-${seq++}`, rationale: 'because', suggestion: 'fix it', confidence: 0.8 })
            .returning();
          ids.push(row!.id);
        }
      } else reviewIds.push(null);
      findingIds.push(ids);
    }
    return { id: parent!.id, runIds, reviewIds, findingIds, prId: pr.id };
  }

  const getRun = (id: string) => app.inject({ method: 'GET', url: `/multi-agent-runs/${id}` });

  beforeAll(async () => {
    pg = await startPg();
    db = pg.handle.db;
    await seed(db);
    const [w] = await db.select().from(t.workspaces).where(eq(t.workspaces.name, 'Default'));
    ws = (w ?? (await db.select().from(t.workspaces))[0]!).id;
    const [o] = await db.insert(t.workspaces).values({ name: 'other-ws-read' }).returning();
    otherWs = o!.id;
    openai = new StubLLM();
    intent = intentMocks();
    app = await buildApp({
      config: config(),
      db,
      overrides: { llm: { openai, openrouter: intent.openrouter }, github: intent.github, web: intent.web, secrets: { get: async () => undefined } },
    });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  it('C-3 / C-4 / C-6 / C-7 / AC-9: one run read field by field, columns in the requested order', async () => {
    const a = await newAgent({ name: 'Zed' });
    const b = await newAgent({ name: 'Alpha' });
    const c = await newAgent({ name: 'Mid' });
    const pr = await newPr();
    // positions: Zed (done), Alpha (failed), Mid (done, nothing at the shared place)
    const run = await newRun(pr, [
      {
        agentId: a.id, status: 'done', durationMs: 6000, costUsd: 0.04, summary: 'zed summary', verdict: 'request_changes', score: 42,
        findings: [
          { file: 'a.ts', start: 10, end: 12, severity: 'SUGGESTION', title: 'minor' },
          { file: 'a.ts', start: 11, end: 15, severity: 'CRITICAL', title: 'major' },
          { file: 'b.ts', start: 1, end: 1, severity: 'WARNING', title: 'b warn' },
        ],
      },
      { agentId: b.id, status: 'failed', error: 'LLM exploded', durationMs: 300 },
      { agentId: c.id, status: 'done', durationMs: 8000, costUsd: 0.01, findings: [{ file: 'zz.ts', start: 5, end: 5, severity: 'WARNING', title: 'elsewhere' }] },
    ]);

    const res = await getRun(run.id);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    const body = res.json();

    // C-3
    expect(shape(body)).toEqual({
      id: 'string', pr_id: 'string', pr_number: 'number', pr_title: 'string', ran_at: 'string', agent_count: 'number',
      total_duration_ms: 'number', total_cost_usd: 'number', columns: 'array', groups: 'array',
    });
    expect(body).toMatchObject({ id: run.id, pr_id: pr.id, pr_number: pr.number, pr_title: pr.title, agent_count: 3, total_duration_ms: 8000 });
    expect(body.total_cost_usd).toBeCloseTo(0.05, 10);
    expect(new Date(body.ran_at).toISOString()).toBe(body.ran_at);

    // C-4: the requested order, not the name order
    expect(body.columns.map((x: Obj) => x.run_id)).toEqual(run.runIds);
    const [colA, colB, colC] = body.columns;
    const colKeys = ['run_id', 'agent_id', 'agent_name', 'provider', 'model', 'status', 'error', 'verdict', 'score', 'summary', 'duration_ms', 'cost_usd', 'findings'];
    for (const col of body.columns) expect(Object.keys(col).sort()).toEqual([...colKeys].sort());
    expect(shape(colA)).toEqual({
      run_id: 'string', agent_id: 'string', agent_name: 'string', provider: 'string', model: 'string', status: 'string', error: 'null',
      verdict: 'string', score: 'number', summary: 'string', duration_ms: 'number', cost_usd: 'number', findings: 'array',
    });
    expect(colA).toMatchObject({
      run_id: run.runIds[0], agent_id: a.id, agent_name: 'Zed', provider: 'openai', model: 'model-x', status: 'done', error: null,
      verdict: 'request_changes', score: 42, summary: 'zed summary', duration_ms: 6000, cost_usd: 0.04,
    });
    expect(colB).toEqual({
      run_id: run.runIds[1], agent_id: b.id, agent_name: 'Alpha', provider: 'openai', model: 'model-x', status: 'failed', error: 'LLM exploded',
      verdict: null, score: null, summary: null, duration_ms: 300, cost_usd: null, findings: [],
    });
    expect(colC.agent_name).toBe('Mid');

    // C-5 order: severity, then file, then start line
    expect(colA.findings.map((f: Obj) => f.title)).toEqual(['major', 'b warn', 'minor']);
    expect(colA.findings.map((f: Obj) => f.id).sort()).toEqual([...run.findingIds[0]!].sort());

    // C-6: groups by file, then start line
    expect(body.groups.map((g: Obj) => [g.file, g.start_line, g.end_line])).toEqual([
      ['a.ts', 10, 15], ['b.ts', 1, 1], ['zz.ts', 5, 5],
    ]);
    const g0 = body.groups[0];
    expect(shape(g0)).toEqual({ file: 'string', start_line: 'number', end_line: 'number', title: 'string', conflict: 'boolean', takes: 'array' });
    expect(g0.title).toBe('major');
    expect(g0.conflict).toBe(true); // CRITICAL vs ignored (Mid)
    // C-7: one take per done column, in column order; none for the failed one
    expect(g0.takes.map((x: Obj) => x.run_id)).toEqual([run.runIds[0], run.runIds[2]]);
    for (const take of g0.takes) expect(Object.keys(take).sort()).toEqual(['agent_id', 'finding_ids', 'run_id', 'verdict']);
    expect(g0.takes[0]).toMatchObject({ run_id: run.runIds[0], agent_id: a.id, verdict: 'CRITICAL' });
    expect([...g0.takes[0].finding_ids].sort()).toEqual([run.findingIds[0]![0], run.findingIds[0]![1]].sort());
    expect(g0.takes[1]).toEqual({ run_id: run.runIds[2], agent_id: c.id, verdict: 'ignored', finding_ids: [] });
    const gz = body.groups[2];
    expect(gz.takes.map((x: Obj) => x.verdict)).toEqual(['ignored', 'WARNING']);
  });

  it('C-3: totals are null without a done column and when a done cost is unknown; a running column has null score and no findings', async () => {
    const a = await newAgent();
    const b = await newAgent();
    const none = await newRun(await newPr(), [{ agentId: a.id, status: 'running' }, { agentId: b.id, status: 'cancelled', error: 'Cancelled by user' }]);
    const r1 = (await getRun(none.id)).json();
    expect(r1.total_duration_ms).toBeNull();
    expect(r1.total_cost_usd).toBeNull();
    expect(r1.groups).toEqual([]);
    expect(r1.columns.map((c: Obj) => c.status)).toEqual(['running', 'cancelled']);
    expect(r1.columns[0]).toMatchObject({ verdict: null, score: null, summary: null, cost_usd: null, findings: [] });

    const unknown = await newRun(await newPr(), [
      { agentId: a.id, status: 'done', durationMs: 4000, costUsd: 0.02 },
      { agentId: b.id, status: 'done', durationMs: 9000, costUsd: null },
    ]);
    const r2 = (await getRun(unknown.id)).json();
    expect(r2.total_duration_ms).toBe(9000);
    expect(r2.total_cost_usd).toBeNull();
  });

  it('C-4: a deleted agent leaves its column with null agent_id and agent_name; its findings stay', async () => {
    const a = await newAgent();
    const gone = await newAgent();
    const run = await newRun(await newPr(), [
      { agentId: a.id, status: 'done', findings: [{ file: 'a.ts', start: 1, end: 2 }] },
      { agentId: gone.id, status: 'done', findings: [{ file: 'a.ts', start: 2, end: 3 }] },
    ]);
    await db.delete(t.agents).where(eq(t.agents.id, gone.id));
    const body = (await getRun(run.id)).json();
    expect(body.agent_count).toBe(2);
    expect(body.columns[1]).toMatchObject({ run_id: run.runIds[1], agent_id: null, agent_name: null, status: 'done' });
    expect(body.columns[1].findings).toHaveLength(1);
    expect(body.groups[0].takes[1]).toMatchObject({ run_id: run.runIds[1], agent_id: null, verdict: 'WARNING' });
  });

  it('C-5 (H19): the column findings equal the items of GET /pulls/:id/reviews, accepted / dismissed state included', async () => {
    const a = await newAgent();
    const pr = await newPr();
    const run = await newRun(pr, [
      { agentId: a.id, status: 'done', findings: [
        { file: 'a.ts', start: 1, end: 2, severity: 'WARNING' },
        { file: 'a.ts', start: 9, end: 9, severity: 'CRITICAL' },
      ] },
    ]);
    await db.update(t.findings).set({ dismissedAt: new Date('2026-12-16T10:00:00Z') }).where(eq(t.findings.id, run.findingIds[0]![0]!));
    await db.update(t.findings).set({ acceptedAt: new Date('2026-12-16T11:00:00Z') }).where(eq(t.findings.id, run.findingIds[0]![1]!));

    const reviews = (await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` })).json() as { id: string; findings: Obj[] }[];
    const fromReviews = reviews.find((r) => r.id === run.reviewIds[0])!.findings;
    const col = (await getRun(run.id)).json().columns[0].findings as Obj[];
    expect(col).toHaveLength(2);
    const byId = (xs: Obj[]) => Object.fromEntries(xs.map((f) => [f.id as string, f]));
    expect(byId(col)).toEqual(byId(fromReviews));
    const keys = ['id', 'severity', 'category', 'title', 'file', 'start_line', 'end_line', 'rationale', 'suggestion', 'confidence', 'kind', 'trifecta_components', 'evidence', 'review_id', 'accepted_at', 'dismissed_at'];
    for (const f of col) expect(Object.keys(f).sort()).toEqual([...keys].sort());
    expect(col[0]).toMatchObject({ severity: 'CRITICAL', accepted_at: '2026-12-16T11:00:00.000Z', review_id: run.reviewIds[0] });
    expect(col[1]!.dismissed_at).toBe('2026-12-16T10:00:00.000Z');

    // accepting / dismissing changes no group
    const groups = (await getRun(run.id)).json().groups;
    expect(groups).toHaveLength(2);
  });

  it('AC-7 (H7): two runs on one PR each return only their own columns, findings, totals and groups', async () => {
    const a = await newAgent();
    const b = await newAgent();
    const pr = await newPr();
    const first = await newRun(pr, [{ agentId: a.id, status: 'done', durationMs: 1000, costUsd: 0.1, findings: [{ file: 'a.ts', start: 1, end: 1 }] }]);
    const before = (await getRun(first.id)).json();
    const second = await newRun(pr, [
      { agentId: a.id, status: 'done', durationMs: 5000, costUsd: 0.2, findings: [{ file: 'q.ts', start: 7, end: 8 }] },
      { agentId: b.id, status: 'running' },
    ]);
    const s = (await getRun(second.id)).json();
    expect(s.columns.map((c: Obj) => c.run_id)).toEqual(second.runIds);
    expect(s.total_duration_ms).toBe(5000);
    expect(s.groups.map((g: Obj) => g.file)).toEqual(['q.ts']);
    expect(await (await getRun(first.id)).json()).toEqual(before);
    expect(before.columns.map((c: Obj) => c.run_id)).toEqual(first.runIds);
    expect(before.groups.map((g: Obj) => g.file)).toEqual(['a.ts']);
  });

  it('C-8 / AC-11 (H11, H22): means over done runs, unknown values left out, null without runs, disabled agent listed', async () => {
    const avg = await newAgent();
    const none = await newAgent({ enabled: false });
    const foreign = await newAgent({ workspaceId: otherWs });
    const pr = await newPr();
    await newRun(pr, [
      { agentId: avg.id, status: 'done', durationMs: 6000, costUsd: 0.04 },
      { agentId: avg.id, status: 'done', durationMs: 8000, costUsd: null },
      { agentId: avg.id, status: 'failed', durationMs: 99000, error: 'x' },
      { agentId: none.id, status: 'failed', error: 'x' },
    ]);
    const res = await app.inject({ method: 'GET', url: '/multi-agent/estimates' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    const body = res.json() as { estimates: Obj[] };
    expect(Object.keys(body)).toEqual(['estimates']);
    const item = (id: string) => body.estimates.find((e) => e.agent_id === id);
    expect(item(avg.id)).toEqual({ agent_id: avg.id, runs: 2, avg_duration_ms: 7000, avg_cost_usd: 0.04 });
    expect(item(none.id)).toEqual({ agent_id: none.id, runs: 0, avg_duration_ms: null, avg_cost_usd: null });
    expect(item(foreign.id)).toBeUndefined();
    // one item per agent of the workspace
    const wsAgents = await db.select().from(t.agents).where(eq(t.agents.workspaceId, ws));
    expect(body.estimates.map((e) => e.agent_id).sort()).toEqual(wsAgents.map((x) => x.id).sort());
    for (const e of body.estimates) expect(Object.keys(e).sort()).toEqual(['agent_id', 'avg_cost_usd', 'avg_duration_ms', 'runs']);
  });

  it('C-9 (H23): 21 runs -> 20, newest first; a run with no agent run left is skipped; another repo is not listed', async () => {
    const a = await newAgent();
    const pr = await newPr();
    const other = await newPr();
    const base = Date.UTC(2026, 11, 1);
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) {
      const r = await newRun(pr, [{ agentId: a.id, status: 'done' }, { agentId: a.id, status: 'failed', error: 'x' }], { ranAt: new Date(base + i * 60_000) });
      ids.push(r.id);
    }
    // a newer run whose agent runs are all deleted -> skipped
    const emptied = await newRun(pr, [{ agentId: a.id, status: 'done' }], { ranAt: new Date(base + 99 * 60_000) });
    await db.delete(t.agentRuns).where(eq(t.agentRuns.multiAgentRunId, emptied.id));
    await newRun(other, [{ agentId: a.id, status: 'done' }], { ranAt: new Date(base + 200 * 60_000) });

    const repoId = pr.repoId;
    const res = await app.inject({ method: 'GET', url: `/repos/${repoId}/multi-agent-runs` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    const body = res.json() as { runs: Obj[] };
    expect(Object.keys(body)).toEqual(['runs']);
    expect(body.runs).toHaveLength(20);
    expect(body.runs.map((r) => r.id)).toEqual([...ids].reverse().slice(0, 20));
    expect(body.runs.map((r) => r.id)).not.toContain(emptied.id);
    expect(shape(body.runs[0]!)).toEqual({ id: 'string', pr_id: 'string', pr_number: 'number', pr_title: 'string', ran_at: 'string', agent_count: 'number' });
    expect(body.runs[0]).toEqual({
      id: ids[20], pr_id: pr.id, pr_number: pr.number, pr_title: pr.title, ran_at: new Date(base + 20 * 60_000).toISOString(), agent_count: 2,
    });
    // the 21st (oldest) run is the one cut off
    expect(body.runs.map((r) => r.id)).not.toContain(ids[0]);
  });

  it('C-10 (H24): 404 not_found for an unknown, foreign or emptied run and for an unknown or foreign repo', async () => {
    const a = await newAgent();
    const foreignAgent = await newAgent({ workspaceId: otherWs });
    const foreignPr = await newPr(otherWs);
    const foreign = await newRun(foreignPr, [{ agentId: foreignAgent.id, status: 'done' }]);
    const emptied = await newRun(await newPr(), [{ agentId: a.id, status: 'done' }]);
    await db.delete(t.agentRuns).where(eq(t.agentRuns.multiAgentRunId, emptied.id));

    for (const id of [randomUUID(), foreign.id, emptied.id]) {
      const res = await getRun(id);
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
    for (const id of [randomUUID(), foreignPr.repoId]) {
      const res = await app.inject({ method: 'GET', url: `/repos/${id}/multi-agent-runs` });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
  });

  it('C-10 (H24): 422 validation_error for a non-uuid id on each route; 400 invalid_run_request for an empty launch body', async () => {
    for (const url of ['/multi-agent-runs/not-a-uuid', '/repos/not-a-uuid/multi-agent-runs']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('validation_error');
    }
    const pr = await newPr();
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: {} });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('invalid_run_request');
  });

  it('NFR-1 (H12, part): every read route makes 0 model calls', async () => {
    const a = await newAgent();
    const pr = await newPr();
    const run = await newRun(pr, [{ agentId: a.id, status: 'done', findings: [{ file: 'a.ts', start: 1, end: 1 }] }]);
    const before = [openai.total, intent.openrouter.calls.length, intent.github.posted.length];
    expect((await getRun(run.id)).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/repos/${pr.repoId}/multi-agent-runs` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/multi-agent/estimates' })).statusCode).toBe(200);
    expect([openai.total, intent.openrouter.calls.length, intent.github.posted.length]).toEqual(before);
  });
});
