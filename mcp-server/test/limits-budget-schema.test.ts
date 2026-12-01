import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createServer } from '../src/server.js';
import { formatAgents } from '../src/domain/agents.js';
import { formatConventions, readConventions } from '../src/domain/conventions.js';
import { formatFindings } from '../src/domain/findings.js';
import { runAndWait } from '../src/domain/run-review.js';
import { GetConventionsOut, GetFindingsOut, ListAgentsOut, RunAgentOut } from '../src/tools/schemas.js';
import type { DevDigestApi } from '../src/api/port.js';
import { U, agent, fakeApi, fakeClock, finding, review, run } from './helpers.js';

const input = { repo: 'acme/shop', pr: 3, agent: 'general' };
const RID = U(500);
const cand = (rule: string, status: string, path = 'a.ts') =>
  ({
    rule,
    status,
    evidence_path: path,
    evidence_start_line: 1,
    evidence_end_line: 2,
    commit_sha: 'abc',
  }) as never;
const optsAt = (a: unknown[], i: number) => (a[i] as { timeoutMs: number }).timeoutMs;

describe('formatConventions / readConventions success path', () => {
  it('accepted first, at most 30, rule and file cut to 200, rejected only counted', () => {
    const candidates = [
      cand('rej', 'rejected'),
      ...Array.from({ length: 20 }, (_, i) => cand(`pend ${i}`, 'pending')),
      ...Array.from({ length: 20 }, (_, i) => cand(`acc ${i}`, 'accepted')),
      cand('x'.repeat(500), 'accepted', 'p/'.repeat(300)),
    ];
    const v = formatConventions({ scan: null, candidates } as never);
    expect(v.counts).toEqual({ accepted: 21, pending: 20, rejected: 1 });
    expect(v.conventions).toHaveLength(30);
    expect(v.conventions.slice(0, 21).every((c) => c.status === 'accepted')).toBe(true);
    expect(v.conventions.slice(21).every((c) => c.status === 'pending')).toBe(true);
    for (const c of v.conventions) {
      expect(c.rule.length).toBeLessThanOrEqual(200);
      expect(c.file.length).toBeLessThanOrEqual(200);
    }
    const long = v.conventions[20]!;
    expect(long.rule.length).toBe(200);
    expect(long.file.length).toBe(200);
  });

  it('readConventions resolves the repo and formats its state', async () => {
    const { api } = fakeApi({
      getConventions: async () => ({ scan: null, candidates: [cand('r', 'accepted')] }) as never,
    });
    const v = await readConventions(api, 'acme/shop');
    expect(v.conventions).toEqual([{ rule: 'r', status: 'accepted', file: 'a.ts', start_line: 1, end_line: 2 }]);
  });
});

describe('formatAgents', () => {
  it('cuts description to 100 and reports skills as skill_count', () => {
    const v = formatAgents([
      agent(1, 'A', { description: 'd'.repeat(300), skill_count: 7, system_prompt: 'secret' }),
    ] as never);
    expect(v.agents[0]!.description.length).toBeLessThanOrEqual(100);
    expect(v.agents[0]!.description.length).toBeGreaterThan(50);
    expect(v.agents[0]!.skills).toBe(7);
    expect(JSON.stringify(v)).not.toContain('secret');
  });
});

describe('findings field limits', () => {
  it('title is cut to 150 and file to 200', () => {
    const r = review(RID, [finding('CRITICAL', 'f/'.repeat(300), 1, { title: 'T'.repeat(400) })]);
    const v = formatFindings(run(RID, 'done'), r, { minSeverity: 'SUGGESTION', limit: 10 });
    expect(v.findings[0]!.title.length).toBeLessThanOrEqual(150);
    expect(v.findings[0]!.title.length).toBeGreaterThan(100);
    expect(v.findings[0]!.file.length).toBeLessThanOrEqual(200);
    expect(v.findings[0]!.file.length).toBeGreaterThan(150);
  });
});

describe('runAndWait time budget', () => {
  it('slow resolvers and warm-up (85 s) leave ~5 s: POST happens, result is running + run_id', async () => {
    const clock = fakeClock();
    const seen: Record<string, number[]> = {};
    const rec = (name: string, idx: number, secs: number, value: unknown) => async (...a: unknown[]) => {
      (seen[name] ??= []).push(optsAt(a, idx));
      await clock.sleep(secs * 1000);
      return value as never;
    };
    const { api, calls } = fakeApi({
      listRepos: rec('listRepos', 0, 30, [{ id: U(1), full_name: 'Acme/Shop' }]),
      listPulls: rec('listPulls', 1, 30, [{ id: U(30), number: 3 }]),
      listAgents: rec('listAgents', 0, 20, [agent(100, 'General')]),
      getPull: rec('getPull', 1, 5, {}),
      listRuns: rec('listRuns', 1, 0, [run(RID, 'running')]),
    });
    const r = await runAndWait({ api, ...clock }, input);
    expect(calls).toContain('startReview');
    expect(r).toMatchObject({ status: 'running', run_id: RID });
    expect(r.elapsed_s).toBeGreaterThanOrEqual(89);
    expect(r.elapsed_s).toBeLessThanOrEqual(92);
    expect(seen['listRepos']![0]).toBe(30_000);
    expect(seen['listPulls']![0]).toBe(30_000); // 60 s left, capped at 30 s
    expect(seen['listAgents']![0]).toBe(30_000);
    expect(seen['getPull']![0]).toBeLessThanOrEqual(15_000);
    expect(seen['getPull']![0]).toBeGreaterThan(0);
    // after POST ~5 s remain: polls never ask for more than that, never below the 2 s floor
    for (const t of seen['listRuns']!) {
      expect(t).toBeGreaterThanOrEqual(2_000);
      expect(t).toBeLessThanOrEqual(5_000);
    }
  });

  it('request timeouts never exceed the remaining budget; warm-up is capped at 15 s', async () => {
    const clock = fakeClock();
    const seen: number[] = [];
    const { api } = fakeApi({
      listRepos: async (...a: unknown[]) => {
        seen.push(optsAt(a, 0));
        await clock.sleep(65_000); // 25 s left
        return [{ id: U(1), full_name: 'Acme/Shop' }] as never;
      },
      listPulls: async (...a: unknown[]) => {
        seen.push(optsAt(a, 1));
        return [{ id: U(30), number: 3 }] as never;
      },
      getPull: async (...a: unknown[]) => {
        seen.push(optsAt(a, 1));
        return {} as never;
      },
    });
    await runAndWait({ api, ...clock }, input);
    expect(seen).toEqual([30_000, 25_000, 15_000]);
  });

  it('a failed warm-up does not stop the review: POST still happens', async () => {
    const { api, calls } = fakeApi({
      getPull: async () => {
        throw new Error('gh down');
      },
      listRuns: async () => [run(RID, 'done', { score: 90 })],
      listReviews: async () => [review(RID, [], { verdict: 'approve', score: 90 })],
    });
    const r = await runAndWait({ api, ...fakeClock() }, input);
    expect(calls).toContain('startReview');
    expect(r).toMatchObject({ status: 'done', run_id: RID });
  });

  it('budget gone during the resolvers: error, no warm-up and no POST', async () => {
    const clock = fakeClock();
    const { api, calls } = fakeApi({
      listAgents: async () => (await clock.sleep(91_000), [agent(100, 'General')] as never),
    });
    await expect(runAndWait({ api, ...clock }, input)).rejects.toThrow();
    expect(calls).not.toContain('startReview');
  });

  it('budget eaten by a slow warm-up: error, no POST', async () => {
    const clock = fakeClock();
    const { api, calls } = fakeApi({
      listAgents: async () => (await clock.sleep(80_000), [agent(100, 'General')] as never),
      getPull: async () => (await clock.sleep(15_000), {} as never),
    });
    await expect(runAndWait({ api, ...clock }, input)).rejects.toThrow();
    expect(calls).toContain('getPull');
    expect(calls).not.toContain('startReview');
  });
});

describe('structuredContent passes outputSchema through Client + InMemoryTransport', () => {
  const clients: Client[] = [];
  afterEach(async () => {
    while (clients.length) await clients.pop()!.close();
  });
  async function connect(over: Partial<DevDigestApi>) {
    const { api } = fakeApi(over);
    const server = createServer({ api, ...fakeClock() });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0' });
    clients.push(client);
    await Promise.all([server.connect(st), client.connect(ct)]);
    await client.listTools(); // the SDK client caches outputSchema validators here
    return client;
  }

  it('guard: the SDK client really validates structuredContent against outputSchema', async () => {
    const server = new Server({ name: 'bad', version: '0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'x',
          inputSchema: { type: 'object' },
          outputSchema: { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] },
        },
      ],
    }));
    server.setRequestHandler(CallToolRequestSchema, async () => ({
      content: [{ type: 'text', text: '{}' }],
      structuredContent: { n: 'not a number' },
    }));
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0' });
    clients.push(client);
    await Promise.all([server.connect(st), client.connect(ct)]);
    await client.listTools();
    await expect(client.callTool({ name: 'x', arguments: {} })).rejects.toThrow(/structured content/i);
  });

  it('list_agents, get_findings, get_conventions and run_agent_on_pr (done, running) match their schema', async () => {
    const client = await connect({
      listAgents: async () => [agent(100, 'General', { description: 'z'.repeat(300) })],
      listRuns: async () => [run(RID, 'done', { score: 55 })],
      listReviews: async () => [review(RID, [finding('CRITICAL', 'a.ts', 1)])],
      getConventions: async () => ({ scan: null, candidates: [cand('r', 'accepted'), cand('q', 'rejected')] }) as never,
    });
    const cases: [string, Record<string, unknown>, z.ZodRawShape][] = [
      ['list_agents', {}, ListAgentsOut],
      ['get_findings', { repo: 'acme/shop', pr: 3 }, GetFindingsOut],
      ['get_conventions', { repo: 'acme/shop' }, GetConventionsOut],
      ['run_agent_on_pr', { ...input }, RunAgentOut],
    ];
    for (const [name, args, shape] of cases) {
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError, name).toBeFalsy();
      expect(z.object(shape).strict().safeParse(r.structuredContent).success, name).toBe(true);
    }
    const done = await client.callTool({ name: 'run_agent_on_pr', arguments: input });
    expect(done.structuredContent).toMatchObject({ status: 'done' });

    const c2 = await connect({ listRuns: async () => [run(RID, 'running')] });
    const running = await c2.callTool({ name: 'run_agent_on_pr', arguments: input });
    expect(running.isError).toBeFalsy();
    expect(running.structuredContent).toMatchObject({ status: 'running', run_id: RID, verdict: null, score: null, counts: null });
    expect(z.object(RunAgentOut).strict().safeParse(running.structuredContent).success).toBe(true);
  });
});
