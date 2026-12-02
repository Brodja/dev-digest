import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import { formatBlast, readBlast } from '../src/domain/blast.js';
import { MAX_BLAST_FACTS, MAX_BLAST_FACT_LEN, MAX_BLAST_GROUPS, MAX_BLAST_SYMBOLS } from '../src/domain/constants.js';
import { U, blastRes, fakeApi, fakeClock, pull, repo } from './helpers.js';
import type { DevDigestApi } from '../src/api/port.js';

const clients: Client[] = [];
afterEach(async () => {
  while (clients.length) await clients.pop()!.close();
});

async function connect(over: Partial<DevDigestApi> = {}) {
  const { api, calls } = fakeApi(over);
  const server = createServer({ api, ...fakeClock() });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 't', version: '0' });
  clients.push(client);
  await Promise.all([server.connect(st), client.connect(ct)]);
  return { client, calls };
}
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

const sym = (i: number) => ({ name: `s${i}`, file: `src/s${i}.ts`, kind: 'function' });
const group = (symbol: string, callerCount: number) => ({
  symbol,
  callers: Array.from({ length: callerCount }, (_, i) => ({ name: `c${i}`, file: `src/${symbol}-${i}.ts`, line: i + 1 })),
  endpoints_affected: [],
  crons_affected: [],
});
/** The server's per-symbol caller cap as the route reports it (MAX_CALLERS_PER_SYMBOL = 20). */
const MAXC = blastRes().max_callers;

describe('readBlast — call order', () => {
  it('resolves repo, then PR, warms up GET /pulls/:id, then reads the blast with the PR id', async () => {
    const seen: string[] = [];
    const { api, calls } = fakeApi({
      listPulls: async () => [pull(3, U(30))],
      getPull: async (id) => {
        seen.push(`getPull:${id}`);
        return {} as never;
      },
      getBlast: async (id) => {
        seen.push(`getBlast:${id}`);
        return blastRes();
      },
    });
    const view = await readBlast({ api, now: fakeClock().now }, { repo: 'acme/shop', pr: 3 });

    expect(calls).toEqual(['listRepos', 'listPulls', 'getPull', 'getBlast']);
    expect(seen).toEqual([`getPull:${U(30)}`, `getBlast:${U(30)}`]);
    expect(view.counts.callers).toBe(1);
  });

  it('a failing warm-up is not fatal: the blast is still read', async () => {
    const { api, calls } = fakeApi({
      getPull: async () => {
        throw new Error('boom');
      },
    });
    const view = await readBlast({ api, now: fakeClock().now }, { repo: 'acme/shop', pr: 3 });
    expect(calls).toEqual(['listRepos', 'listPulls', 'getPull', 'getBlast']);
    expect(view.summary).toContain('changed symbol');
  });
});

describe('get_blast_radius — expected failures', () => {
  it('an unknown PR is isError text with Valid and Next, and nothing is read', async () => {
    const { client, calls } = await connect();
    const r = await client.callTool({ name: 'get_blast_radius', arguments: { repo: 'acme/shop', pr: 99 } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('Valid: #3');
    expect(text(r)).toContain('Next:');
    expect(calls).not.toContain('getBlast');
    expect(calls).not.toContain('getPull');
  });

  it('an unknown repo lists the valid repos', async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: 'get_blast_radius', arguments: { repo: 'nope/x', pr: 3 } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('Valid: Acme/Shop');
  });
});

describe('formatBlast — truncation and omitted', () => {
  it('under the limits nothing is cut and omitted is all zero', () => {
    const v = formatBlast(blastRes());
    expect(v.omitted).toEqual({ changed_symbols: 0, downstream: 0, callers: 0, endpoints: 0, crons: 0 });
  });

  it('cuts to 30 symbols / 20 groups / max_callers callers in server order; counts stay full; omitted counts every cut caller', () => {
    const nSym = MAX_BLAST_SYMBOLS + 5;
    const groups = Array.from({ length: MAX_BLAST_GROUPS + 2 }, (_, i) => group(`g${i}`, i === 0 ? MAXC + 4 : 2));
    const total = groups.reduce((n, g) => n + g.callers.length, 0);
    const counts = { symbols: nSym, callers: total, endpoints: 0, crons: 0 };
    const v = formatBlast(
      blastRes({ changed_symbols: Array.from({ length: nSym }, (_, i) => sym(i)), downstream: groups, counts }),
    );

    expect(v.changed_symbols).toHaveLength(30);
    expect(v.changed_symbols[0]!.name).toBe('s0'); // server order, head kept
    expect(v.downstream).toHaveLength(20);
    expect(v.downstream.map((g) => g.symbol)).toEqual(groups.slice(0, 20).map((g) => g.symbol));
    expect(v.downstream[0]!.callers).toHaveLength(MAXC);
    expect(v.downstream[0]!.callers[0]!.file).toBe('src/g0-0.ts');
    expect(v.counts).toEqual(counts);
    // 4 cut inside g0 + 2 groups x 2 callers in the dropped groups
    expect(v.omitted).toEqual({ changed_symbols: 5, downstream: 2, callers: 4 + 4, endpoints: 0, crons: 0 });
  });

  it('through the tool the cut view passes outputSchema and carries omitted', async () => {
    const groups = Array.from({ length: 3 }, (_, i) => group(`g${i}`, MAXC + 1));
    const { client } = await connect({ getBlast: async () => blastRes({ downstream: groups }) });
    await client.listTools();
    const r = await client.callTool({ name: 'get_blast_radius', arguments: { repo: 'acme/shop', pr: 3 } });
    expect(r.isError).toBeFalsy();
    const sc = r.structuredContent as { downstream: { callers: unknown[] }[]; omitted: { callers: number } };
    expect(sc.downstream.every((g) => g.callers.length === MAXC)).toBe(true);
    expect(sc.omitted.callers).toBe(3);
  });

  it('keeps every caller up to the server cap: 12 of 12, as the Overview card shows them', () => {
    const v = formatBlast(blastRes({ downstream: [group('getContext', 12)] }));
    expect(v.downstream[0]!.callers).toHaveLength(12);
    expect(v.omitted.callers).toBe(0);
  });

  it('the caller cap is the max_callers the server reports, not a limit of its own', () => {
    const v = formatBlast(blastRes({ downstream: [group('g0', 8)], max_callers: 5 }));
    expect(v.downstream[0]!.callers.map((c) => c.name)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
    expect(v.omitted.callers).toBe(3);
  });
});

describe('get_blast_radius — registration', () => {
  it('is registered read-only and closed-world', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const t = tools.find((x) => x.name === 'get_blast_radius')!;
    expect(t.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    expect(t.description).not.toMatch(/not implemented/i);
  });
});

describe('formatBlast — endpoints and crons per group', () => {
  const facts = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix} ${i}`);
  const withFacts = (symbol: string, endpoints: string[], crons: string[]) => ({
    ...group(symbol, 1),
    endpoints_affected: endpoints,
    crons_affected: crons,
  });

  it('keeps the first 50 of each in server order, cuts long strings, counts omitted incl. dropped groups; counts unchanged', () => {
    const long = `GET /${'x'.repeat(200)}`;
    // MAX_BLAST_FACTS + 5 endpoints, MAX_BLAST_FACTS + 3 crons
    const big = withFacts('g0', [long, ...facts('GET /e', MAX_BLAST_FACTS + 4)], facts('cron', MAX_BLAST_FACTS + 3));
    const rest = Array.from({ length: MAX_BLAST_GROUPS - 1 }, (_, i) => withFacts(`k${i}`, [], []));
    const dropped = withFacts('dropped', facts('GET /d', 3), facts('dcron', 2)); // group #21 is dropped
    const counts = { symbols: 1, callers: 22, endpoints: MAX_BLAST_FACTS + 8, crons: MAX_BLAST_FACTS + 5 };
    const v = formatBlast(blastRes({ downstream: [big, ...rest, dropped], counts }));

    const g0 = v.downstream[0]!;
    expect(g0.endpoints_affected).toHaveLength(MAX_BLAST_FACTS);
    expect(g0.crons_affected).toEqual(facts('cron', MAX_BLAST_FACTS + 3).slice(0, MAX_BLAST_FACTS));
    expect(g0.endpoints_affected[0]!.length).toBeLessThanOrEqual(MAX_BLAST_FACT_LEN);
    expect(g0.endpoints_affected[0]!.endsWith('…')).toBe(true);
    expect(g0.endpoints_affected.slice(1)).toEqual(facts('GET /e', MAX_BLAST_FACTS + 4).slice(0, MAX_BLAST_FACTS - 1));
    expect(v.omitted.endpoints).toBe(5 + 3); // 5 over the cap in g0, 3 in the dropped group
    expect(v.omitted.crons).toBe(3 + 2);
    expect(v.counts).toEqual(counts);
  });

  it('through the tool the cut facts pass outputSchema (omitted.endpoints / crons included)', async () => {
    const g = withFacts('g0', facts('GET /e', MAX_BLAST_FACTS + 2), facts('cron', MAX_BLAST_FACTS + 1));
    const { client } = await connect({ getBlast: async () => blastRes({ downstream: [g] }) });
    await client.listTools();
    const r = await client.callTool({ name: 'get_blast_radius', arguments: { repo: 'acme/shop', pr: 3 } });
    expect(r.isError).toBeFalsy();
    const sc = r.structuredContent as { downstream: { endpoints_affected: string[] }[]; omitted: Record<string, number> };
    expect(sc.downstream[0]!.endpoints_affected).toHaveLength(MAX_BLAST_FACTS);
    expect(sc.omitted).toMatchObject({ endpoints: 2, crons: 1 });
  });

  it('keeps all 36 endpoints of a group (well under the cap of 50), nothing omitted', () => {
    const v = formatBlast(blastRes({ downstream: [withFacts('getContext', facts('GET /e', 36), facts('cron', 2))] }));
    expect(v.downstream[0]!.endpoints_affected).toEqual(facts('GET /e', 36));
    expect(v.downstream[0]!.crons_affected).toHaveLength(2);
    expect(v.omitted).toMatchObject({ endpoints: 0, crons: 0 });
  });
});

describe('time budget exhausted — error names the tool that ran out', () => {
  async function connectWithClock(make: (clock: ReturnType<typeof fakeClock>) => Partial<DevDigestApi>) {
    const clock = fakeClock();
    const { api } = fakeApi(make(clock));
    const server = createServer({ api, ...clock });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0' });
    clients.push(client);
    await Promise.all([server.connect(st), client.connect(ct)]);
    return client;
  }

  it('get_blast_radius: isError, "retry get_blast_radius", no mention of review or run_agent_on_pr', async () => {
    // listRepos eats the 60 s blast budget, so the next request through withBudget is refused
    const client = await connectWithClock((clock) => ({
      listRepos: async () => (await clock.sleep(61_000), [repo(1, 'Acme/Shop')]),
    }));
    const r = await client.callTool({ name: 'get_blast_radius', arguments: { repo: 'acme/shop', pr: 3 } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('The time budget for this call ran out');
    expect(text(r)).toContain('retry get_blast_radius');
    expect(text(r)).not.toContain('run_agent_on_pr');
    expect(text(r)).not.toMatch(/review/i);
  });

  it('run_agent_on_pr keeps its own text', async () => {
    const client = await connectWithClock((clock) => ({
      listRepos: async () => (await clock.sleep(91_000), [repo(1, 'Acme/Shop')]),
    }));
    const r = await client.callTool({ name: 'run_agent_on_pr', arguments: { repo: 'acme/shop', pr: 3, agent: 'general' } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('The time budget for this call ran out before the review could be started');
    expect(text(r)).toContain('retry run_agent_on_pr');
  });
});
