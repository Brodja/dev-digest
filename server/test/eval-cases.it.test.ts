// Covers:
// - AC-11, AC-12, C-5: draft of an accepted / dismissed finding, field by field; EC-6 null agent
// - AC-14, AC-15, AC-16: open finding, no patch, oversized patch -> 409 on draft and create, no case row
// - AC-17, C-1, C-6: create 201 field by field, stored diff = headers + patch, second agent also 201
// - AC-18, AC-19, AC-20, AC-21, AC-22: name, ranges, exists, name_taken, limit
// - AC-23, C-3, C-4: list order, dataset version, last_result only for a finished run, kept after edit
// - AC-24, C-7: PUT, kind / input_diff in the body are ignored
// - AC-25, C-16: DELETE keeps run results
// - AC-26: deleting the source review nulls source_finding_id
// - AC-27: dataset version 1, 1, 2, 3 for create, same PUT, rename, delete
// - AC-28: unknown id / foreign-workspace id -> 404 on every route; a case of a deleted agent -> 404 on PUT / DELETE
// - C-17: 422 validation_error for bad ids, missing fields, empty PUT body
// - NFR-1 (part): none of the case routes makes a model call
// - NFR-3 (part): all migrations apply to an empty database (startPg)
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const PATCH = '@@ -8,3 +8,5 @@\n ctx\n+a\n+b\n ctx\n ctx';
const header = (p: string) => `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n`;

d('eval cases routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let db: PgFixture['handle']['db'];
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ws: string;
  let otherWs: string;
  const llm = { openai: new MockLLMProvider('openai'), anthropic: new MockLLMProvider('anthropic') };
  let seq = 0;

  const newAgent = async (workspaceId = ws) => {
    const [a] = await db
      .insert(t.agents)
      .values({ workspaceId, name: `ev-agent-${seq++}`, provider: 'openai', model: 'm', systemPrompt: 'p' })
      .returning();
    return a!;
  };

  async function newFinding(
    o: {
      state?: 'accepted' | 'dismissed' | 'open';
      patch?: string | null;
      agentId?: string | null;
      workspaceId?: string;
      file?: string;
      start?: number;
      end?: number;
      body?: string | null;
    } = {},
  ) {
    const workspaceId = o.workspaceId ?? ws;
    const file = o.file ?? 'src/config.ts';
    const n = seq++;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: `ev-${n}`, fullName: `acme/ev-${n}` })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({ workspaceId, repoId: repo!.id, number: 1, title: `PR title ${n}`, body: o.body === undefined ? 'PR body' : o.body, author: 'a', branch: 'b', base: 'main', headSha: 'x' })
      .returning();
    const patch = o.patch === undefined ? PATCH : o.patch;
    await db.insert(t.prFiles).values({ prId: pr!.id, path: file, patch });
    await db.insert(t.prFiles).values({ prId: pr!.id, path: 'src/other.ts', patch: '@@ -1,1 +1,1 @@\n-x\n+y' });
    const [review] = await db
      .insert(t.reviews)
      .values({ workspaceId, prId: pr!.id, agentId: o.agentId === undefined ? null : o.agentId, kind: 'review' })
      .returning();
    const state = o.state ?? 'accepted';
    const [finding] = await db
      .insert(t.findings)
      .values({
        reviewId: review!.id,
        file,
        startLine: o.start ?? 9,
        endLine: o.end ?? 10,
        severity: 'WARNING',
        category: 'bug',
        title: 'A finding',
        rationale: 'r',
        confidence: 0.9,
        acceptedAt: state === 'accepted' ? new Date() : null,
        dismissedAt: state === 'dismissed' ? new Date() : null,
      })
      .returning();
    return { finding: finding!, review: review!, pr: pr! };
  }

  const post = (agentId: string, body: unknown) =>
    app.inject({ method: 'POST', url: `/agents/${agentId}/eval-cases`, payload: body as object });
  const range = { file: 'src/config.ts', start_line: 9, end_line: 10 };
  const caseRows = (agentId: string) => db.select().from(t.evalCases).where(eq(t.evalCases.ownerId, agentId));
  const version = async (agentId: string) =>
    ((await app.inject({ method: 'GET', url: `/agents/${agentId}/eval-cases` })).json() as { dataset_version: number })
      .dataset_version;

  beforeAll(async () => {
    pg = await startPg();
    db = pg.handle.db;
    await seed(db);
    const [w] = await db.select().from(t.workspaces).where(eq(t.workspaces.name, 'Default'));
    ws = (w ?? (await db.select().from(t.workspaces))[0]!).id;
    const [o] = await db.insert(t.workspaces).values({ name: 'other-ws' }).returning();
    otherWs = o!.id;
    app = await buildApp({ config: config(), db, overrides: { llm } });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  it('AC-11 / C-5: draft of an accepted finding, field by field', async () => {
    const agent = await newAgent();
    const { finding, pr } = await newFinding({ agentId: agent.id, body: null });
    const res = await app.inject({ method: 'GET', url: `/findings/${finding.id}/eval-case-draft` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.json()).toEqual({
      source_finding_id: finding.id,
      agent_id: agent.id,
      kind: 'must_find',
      name: 'must-find-config-ts-9-10',
      input_diff: header('src/config.ts') + PATCH,
      input_meta: { title: pr.title, body: null },
      expected_output: [{ file: 'src/config.ts', start_line: 9, end_line: 10, severity: 'WARNING', category: 'bug', title: 'A finding' }],
      existing_cases: [],
    });
  });

  it('AC-12 / EC-6: dismissed finding -> must_not_flag; no agent or deleted agent -> agent_id null', async () => {
    const a = await newFinding({ state: 'dismissed', agentId: null });
    const r1 = (await app.inject({ method: 'GET', url: `/findings/${a.finding.id}/eval-case-draft` })).json();
    expect(r1.kind).toBe('must_not_flag');
    expect(r1.name).toBe('no-config-ts-9-10');
    expect(r1.agent_id).toBeNull();
    const b = await newFinding({ agentId: randomUUID() });
    const r2 = (await app.inject({ method: 'GET', url: `/findings/${b.finding.id}/eval-case-draft` })).json();
    expect(r2.agent_id).toBeNull();
  });

  it('AC-13 / AC-60: draft name gets -2 and existing_cases lists the case', async () => {
    const agent = await newAgent();
    const { finding } = await newFinding({ agentId: agent.id });
    const created = await post(agent.id, { source_finding_id: finding.id, name: 'must-find-config-ts-9-10', expected_output: [range] });
    expect(created.statusCode).toBe(201);
    const draft = (await app.inject({ method: 'GET', url: `/findings/${finding.id}/eval-case-draft` })).json();
    expect(draft.name).toBe('must-find-config-ts-9-10-2');
    expect(draft.existing_cases).toEqual([{ id: created.json().id, name: 'must-find-config-ts-9-10', owner_id: agent.id }]);
  });

  it('AC-14 / AC-15 / AC-16: 409 on draft and create, no case row', async () => {
    const agent = await newAgent();
    const cases: Array<[string, Awaited<ReturnType<typeof newFinding>>]> = [
      ['eval_case_finding_open', await newFinding({ state: 'open' })],
      ['eval_case_no_diff', await newFinding({ patch: null })],
      ['eval_case_diff_too_large', await newFinding({ patch: PATCH + '\n+' + 'a'.repeat(70_000) })],
    ];
    for (const [code, { finding }] of cases) {
      const g = await app.inject({ method: 'GET', url: `/findings/${finding.id}/eval-case-draft` });
      expect([g.statusCode, g.json().error.code]).toEqual([409, code]);
      const p = await post(agent.id, { source_finding_id: finding.id, name: 'n', expected_output: [range] });
      expect([p.statusCode, p.json().error.code]).toEqual([409, code]);
    }
    expect(await caseRows(agent.id)).toHaveLength(0);
  });

  it('AC-16: a 65 000-byte patch is accepted', async () => {
    const { finding } = await newFinding({ patch: PATCH + '\n+' + 'a'.repeat(64_900) });
    const g = await app.inject({ method: 'GET', url: `/findings/${finding.id}/eval-case-draft` });
    expect(g.statusCode).toBe(200);
  });

  it('AC-17 / C-1 / C-6: create for a dismissed finding, field by field; same finding for a second agent -> 201', async () => {
    const [a1, a2] = [await newAgent(), await newAgent()];
    const { finding, pr } = await newFinding({ state: 'dismissed' });
    const res = await post(a1.id, { source_finding_id: finding.id, name: ' my case ', expected_output: [{ file: 'src/config.ts', start_line: 9 }] });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(
      ['created_at', 'expected_output', 'id', 'input_diff', 'input_meta', 'kind', 'last_result', 'name', 'owner_id', 'owner_kind', 'source_finding_id', 'updated_at'],
    );
    expect(body).toMatchObject({
      owner_kind: 'agent',
      owner_id: a1.id,
      name: 'my case',
      kind: 'must_not_flag',
      input_diff: header('src/config.ts') + PATCH,
      input_meta: { title: pr.title, body: 'PR body' },
      expected_output: [{ file: 'src/config.ts', start_line: 9, end_line: 9 }],
      source_finding_id: finding.id,
      last_result: null,
    });
    expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(body.created_at).toISOString()).toBe(body.created_at);
    expect(new Date(body.updated_at).toISOString()).toBe(body.updated_at);
    const [row] = await caseRows(a1.id);
    expect(row!.inputDiff).toBe(header('src/config.ts') + PATCH);
    const second = await post(a2.id, { source_finding_id: finding.id, name: 'my case', expected_output: [range] });
    expect(second.statusCode).toBe(201);
  });

  it('AC-18 / AC-19 / AC-20 / AC-21', async () => {
    const [a1, a2] = [await newAgent(), await newAgent()];
    const { finding } = await newFinding();
    const f2 = await newFinding();
    const body = (name: string, eo: unknown[] = [range], id = finding.id) => ({ source_finding_id: id, name, expected_output: eo });
    for (const bad of ['  ', 'a'.repeat(81)]) {
      const r = await post(a1.id, body(bad));
      expect([r.statusCode, r.json().error.code]).toEqual([400, 'eval_case_invalid']);
    }
    const r0 = await post(a1.id, body('x', []));
    expect([r0.statusCode, r0.json().error.message]).toEqual([400, 'expected_output: 1 to 10 ranges']);
    const r1 = await post(a1.id, body('x', [{ ...range, start_line: 40, end_line: 41 }]));
    expect(r1.json().error.message).toBe('expected_output[0]: lines 40-41 are outside the diff hunks of src/config.ts');
    const r2 = await post(a1.id, body('x', [{ file: 'src/other.ts', start_line: 1 }]));
    expect(r2.json().error.message).toBe('expected_output[0]: file is not in the case diff');
    expect(await caseRows(a1.id)).toHaveLength(0);

    const ok = await post(a1.id, body(' a '));
    expect([ok.statusCode, ok.json().name]).toEqual([201, 'a']);
    const dupFinding = await post(a1.id, body('other'));
    expect([dupFinding.statusCode, dupFinding.json().error.code]).toEqual([409, 'eval_case_exists']);
    const dupName = await post(a1.id, body('a', [range], f2.finding.id));
    expect([dupName.statusCode, dupName.json().error.code]).toEqual([409, 'eval_case_name_taken']);
    const otherAgent = await post(a2.id, body('a', [range], f2.finding.id));
    expect(otherAgent.statusCode).toBe(201);
  });

  it('AC-22: the 51st case gets 409 eval_case_limit', async () => {
    const agent = await newAgent();
    const { finding } = await newFinding();
    await db.insert(t.evalCases).values(
      Array.from({ length: 50 }, (_, i) => ({
        workspaceId: ws, ownerKind: 'agent' as const, ownerId: agent.id, name: `c${i}`, kind: 'must_find' as const,
        inputDiff: 'x', inputMeta: { title: 't', body: null }, expectedOutput: [],
      })),
    );
    const r = await post(agent.id, { source_finding_id: finding.id, name: 'c51', expected_output: [range] });
    expect([r.statusCode, r.json().error.code]).toEqual([409, 'eval_case_limit']);
  });

  it('AC-23 / C-3 / C-4: list order, version, last_result only for the finished run, kept after edit', async () => {
    const agent = await newAgent();
    const ids: string[] = [];
    for (const n of ['one', 'two', 'three']) {
      const { finding } = await newFinding();
      const r = await post(agent.id, { source_finding_id: finding.id, name: n, expected_output: [range] });
      ids.push(r.json().id);
    }
    const [run] = await db
      .insert(t.evalRuns)
      .values({
        workspaceId: ws, agentId: agent.id, status: 'done', agentName: 'x', agentVersion: 1, provider: 'openai', model: 'm',
        systemPrompt: 's', strategy: 'single-pass', datasetVersion: 3, casesTotal: 1,
      })
      .returning();
    await db.insert(t.evalRunResults).values({
      runId: run!.id, position: 0, caseId: ids[1]!, caseName: 'two', kind: 'must_find', inputDiff: 'x', inputMeta: {},
      expectedOutput: [], status: 'fail', expectedCount: 1, gotCount: 0, durationMs: 12, costUsd: 0.5,
    });
    const list = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` })).json();
    expect(Object.keys(list).sort()).toEqual(['agent_id', 'cases', 'dataset_version']);
    expect(list.agent_id).toBe(agent.id);
    expect(list.dataset_version).toBe(3);
    expect(list.cases.map((c: { name: string }) => c.name)).toEqual(['one', 'two', 'three']);
    expect(list.cases.map((c: { last_result: unknown }) => c.last_result !== null)).toEqual([false, true, false]);
    expect(list.cases[1].last_result).toEqual({
      run_id: run!.id, ran_at: run!.ranAt.toISOString(), status: 'fail', expected_count: 1, got_count: 0,
      duration_ms: 12, cost_usd: 0.5, error: null,
    });
    const put = await app.inject({ method: 'PUT', url: `/eval-cases/${ids[1]}`, payload: { name: 'two-renamed' } });
    expect(put.statusCode).toBe(200);
    expect(put.json().last_result.status).toBe('fail');
    const after = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` })).json();
    expect(after.cases[1].last_result.status).toBe('fail');
  });

  it('AC-24 / C-7: PUT ignores kind and input_diff; 400 on bad ranges / taken name', async () => {
    const agent = await newAgent();
    const f1 = await newFinding();
    const f2 = await newFinding();
    const c1 = (await post(agent.id, { source_finding_id: f1.finding.id, name: 'p1', expected_output: [range] })).json();
    await post(agent.id, { source_finding_id: f2.finding.id, name: 'p2', expected_output: [range] });
    const put = await app.inject({
      method: 'PUT',
      url: `/eval-cases/${c1.id}`,
      payload: { expected_output: [{ file: 'src/config.ts', start_line: 11, end_line: 12 }], kind: 'must_not_flag', input_diff: 'evil' },
    });
    expect(put.statusCode).toBe(200);
    const body = put.json();
    expect(body.expected_output).toEqual([{ file: 'src/config.ts', start_line: 11, end_line: 12 }]);
    expect(body.kind).toBe('must_find');
    expect(body.input_diff).toBe(c1.input_diff);
    const bad = await app.inject({ method: 'PUT', url: `/eval-cases/${c1.id}`, payload: { expected_output: [{ file: 'src/config.ts', start_line: 90 }] } });
    expect([bad.statusCode, bad.json().error.code]).toEqual([400, 'eval_case_invalid']);
    const taken = await app.inject({ method: 'PUT', url: `/eval-cases/${c1.id}`, payload: { name: 'p2' } });
    expect([taken.statusCode, taken.json().error.code]).toEqual([409, 'eval_case_name_taken']);
  });

  it('AC-27 / AC-25 / C-16: versions 1,1,2,3; delete keeps run results', async () => {
    const agent = await newAgent();
    const { finding } = await newFinding();
    expect(await version(agent.id)).toBe(0);
    const c = (await post(agent.id, { source_finding_id: finding.id, name: 'v', expected_output: [range] })).json();
    expect(await version(agent.id)).toBe(1);
    await app.inject({ method: 'PUT', url: `/eval-cases/${c.id}`, payload: { name: 'v', expected_output: c.expected_output } });
    expect(await version(agent.id)).toBe(1);
    await app.inject({ method: 'PUT', url: `/eval-cases/${c.id}`, payload: { name: 'v2' } });
    expect(await version(agent.id)).toBe(2);
    const [run] = await db
      .insert(t.evalRuns)
      .values({ workspaceId: ws, agentId: agent.id, status: 'done', agentName: 'x', agentVersion: 1, provider: 'openai', model: 'm', systemPrompt: 's', strategy: 'single-pass', datasetVersion: 2, casesTotal: 1 })
      .returning();
    await db.insert(t.evalRunResults).values({ runId: run!.id, position: 0, caseId: c.id, caseName: 'v2', kind: 'must_find', inputDiff: 'x', inputMeta: {}, expectedOutput: [], status: 'pass' });
    const del = await app.inject({ method: 'DELETE', url: `/eval-cases/${c.id}` });
    expect([del.statusCode, del.json()]).toEqual([200, { ok: true }]);
    expect(await version(agent.id)).toBe(3);
    expect(await caseRows(agent.id)).toHaveLength(0);
    const kept = await db.select().from(t.evalRunResults).where(eq(t.evalRunResults.runId, run!.id));
    expect(kept).toHaveLength(1);
    expect(kept[0]!.status).toBe('pass');
  });

  it('AC-26: deleting the source review keeps the case with source_finding_id null', async () => {
    const agent = await newAgent();
    const { finding, review } = await newFinding();
    await post(agent.id, { source_finding_id: finding.id, name: 'orphan', expected_output: [range] });
    await db.delete(t.reviews).where(eq(t.reviews.id, review.id));
    const list = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` })).json();
    expect(list.cases).toHaveLength(1);
    expect(list.cases[0].source_finding_id).toBeNull();
  });

  it('AC-28: unknown and foreign ids -> 404 not_found on each route', async () => {
    const mine = await newAgent();
    const foreignAgent = await newAgent(otherWs);
    const foreign = await newFinding({ workspaceId: otherWs });
    const own = await newFinding();
    const foreignCase = (await db.insert(t.evalCases).values({
      workspaceId: otherWs, ownerKind: 'agent', ownerId: foreignAgent.id, name: 'f', kind: 'must_find',
      inputDiff: header('src/config.ts') + PATCH, inputMeta: { title: 't', body: null }, expectedOutput: [],
    }).returning())[0]!;
    const unknown = randomUUID();
    const reqs: Array<[string, string, object?]> = [];
    for (const id of [unknown, foreign.finding.id]) reqs.push(['GET', `/findings/${id}/eval-case-draft`]);
    for (const id of [unknown, foreignAgent.id]) {
      reqs.push(['GET', `/agents/${id}/eval-cases`]);
      reqs.push(['POST', `/agents/${id}/eval-cases`, { source_finding_id: own.finding.id, name: 'n', expected_output: [range] }]);
    }
    reqs.push(['POST', `/agents/${mine.id}/eval-cases`, { source_finding_id: foreign.finding.id, name: 'n', expected_output: [range] }]);
    reqs.push(['POST', `/agents/${mine.id}/eval-cases`, { source_finding_id: unknown, name: 'n', expected_output: [range] }]);
    for (const id of [unknown, foreignCase.id]) {
      reqs.push(['PUT', `/eval-cases/${id}`, { name: 'z' }]);
      reqs.push(['DELETE', `/eval-cases/${id}`]);
    }
    for (const [method, url, payload] of reqs) {
      const r = await app.inject({ method: method as 'GET', url, ...(payload ? { payload } : {}) });
      expect([method, url, r.statusCode, r.json().error?.code]).toEqual([method, url, 404, 'not_found']);
    }
    expect(await caseRows(foreignAgent.id)).toHaveLength(1);
  });

  it('AC-28: PUT / DELETE on a case whose agent was deleted -> 404 not_found, not 500', async () => {
    const agent = await newAgent();
    const { finding } = await newFinding();
    const c = (await post(agent.id, { source_finding_id: finding.id, name: 'left-behind', expected_output: [range] })).json();
    const gone = await app.inject({ method: 'DELETE', url: `/agents/${agent.id}` });
    expect(gone.statusCode).toBeLessThan(300);
    // owner_id has no FK, so the case row outlives its agent
    expect(await caseRows(agent.id)).toHaveLength(1);
    const put = await app.inject({ method: 'PUT', url: `/eval-cases/${c.id}`, payload: { name: 'z' } });
    expect([put.statusCode, put.json().error?.code]).toEqual([404, 'not_found']);
    const del = await app.inject({ method: 'DELETE', url: `/eval-cases/${c.id}` });
    expect([del.statusCode, del.json().error?.code]).toEqual([404, 'not_found']);
    // no dataset row was re-created for the deleted agent
    expect(await db.select().from(t.evalDatasets).where(eq(t.evalDatasets.agentId, agent.id))).toHaveLength(0);
  });

  it('C-17: 422 validation_error for bad id, missing field, wrong type, empty PUT body', async () => {
    const agent = await newAgent();
    const c = await (async () => {
      const { finding } = await newFinding();
      return (await post(agent.id, { source_finding_id: finding.id, name: 'v422', expected_output: [range] })).json();
    })();
    const calls: Array<[string, string, object?]> = [
      ['GET', '/findings/not-a-uuid/eval-case-draft'],
      ['GET', '/agents/not-a-uuid/eval-cases'],
      ['POST', `/agents/${agent.id}/eval-cases`, { name: 'n', expected_output: [range] }],
      ['POST', `/agents/${agent.id}/eval-cases`, { source_finding_id: randomUUID(), name: 5, expected_output: [range] }],
      ['PUT', `/eval-cases/${c.id}`, {}],
      ['PUT', '/eval-cases/not-a-uuid', { name: 'x' }],
      ['DELETE', '/eval-cases/not-a-uuid'],
    ];
    for (const [method, url, payload] of calls) {
      const r = await app.inject({ method: method as 'GET', url, ...(payload ? { payload } : {}) });
      expect([method, url, r.statusCode, r.json().error.code]).toEqual([method, url, 422, 'validation_error']);
    }
  });

  it('NFR-1: no case route called a model provider', () => {
    expect(llm.openai.calls).toHaveLength(0);
    expect(llm.anthropic.calls).toHaveLength(0);
  });
});
