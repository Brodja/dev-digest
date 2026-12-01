import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import { U, agent, blastRes, fakeApi, fakeClock, finding, review, run } from './helpers.js';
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

describe('MCP tool level', () => {
  it('lists exactly five tools in order with the plan annotations', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      'list_agents',
      'run_agent_on_pr',
      'get_findings',
      'get_conventions',
      'get_blast_radius',
    ]);
    const by = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    for (const n of ['list_agents', 'get_findings', 'get_conventions', 'get_blast_radius']) {
      expect(by[n]).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    }
    expect(by['run_agent_on_pr']).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it('success: structuredContent equals the JSON text (list_agents, get_findings)', async () => {
    const { client } = await connect({
      listAgents: async () => [agent(100, 'General')],
      listRuns: async () => [run('r1', 'done')],
      listReviews: async () => [review('r1', [finding('CRITICAL', 'a.ts', 1)])],
    });
    const a = await client.callTool({ name: 'list_agents', arguments: {} });
    expect(a.isError).toBeFalsy();
    expect(JSON.parse(text(a))).toEqual(a.structuredContent);
    expect((a.structuredContent as { agents: unknown[] }).agents).toHaveLength(1);

    const f = await client.callTool({ name: 'get_findings', arguments: { repo: 'acme/shop', pr: 3 } });
    expect(f.isError).toBeFalsy();
    expect(JSON.parse(text(f))).toEqual(f.structuredContent);
    expect(f.structuredContent).toMatchObject({ run_id: 'r1', total: 1, returned: 1 });
  });

  it('run_agent_on_pr returns a done result through the protocol', async () => {
    const RID = U(500);
    const { client } = await connect({
      listRuns: async () => [run(RID, 'done', { score: 90 })],
      listReviews: async () => [review(RID, [], { verdict: 'approve', score: 90 })],
    });
    const r = await client.callTool({
      name: 'run_agent_on_pr',
      arguments: { repo: 'acme/shop', pr: 3, agent: 'general' },
    });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(text(r))).toEqual(r.structuredContent);
    expect(r.structuredContent).toMatchObject({ status: 'done', verdict: 'approve', run_id: RID });
  });

  it('get_blast_radius passes outputSchema validation after listTools and mirrors the text', async () => {
    const { client } = await connect({
      getBlast: async () =>
        blastRes({ degraded: true, reason: 'index_partial', index_status: 'partial', blob_ref: 'main' }),
    });
    await client.listTools(); // the SDK validates structuredContent only for tools it cached
    const r = await client.callTool({ name: 'get_blast_radius', arguments: { repo: 'acme/shop', pr: 3 } });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(text(r))).toEqual(r.structuredContent);
    expect(r.structuredContent).toMatchObject({
      degraded: true,
      reason: 'index_partial',
      counts: { symbols: 1, callers: 1, endpoints: 1, crons: 0 },
      omitted: { changed_symbols: 0, downstream: 0, callers: 0 },
    });
  });

  it('get_blast_radius output that violates the schema is an error, not a silent success', async () => {
    const { client } = await connect({ getBlast: async () => blastRes({ counts: 'many' }) });
    await client.listTools();
    const r = await client.callTool({ name: 'get_blast_radius', arguments: { repo: 'acme/shop', pr: 3 } });
    expect(r.isError).toBe(true);
  });

  it('expected failures are isError text with Valid/Next; unknown tool and bad args are isError too', async () => {
    const { client } = await connect();
    const bad = await client.callTool({ name: 'get_findings', arguments: { repo: 'nope/x', pr: 3 } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('Valid: Acme/Shop');
    expect(text(bad)).toContain('Next:');
    const invalid = await client.callTool({ name: 'get_findings', arguments: { repo: 'acme/shop', pr: 0 } });
    expect(invalid.isError).toBe(true);
    const unknown = await client.callTool({ name: 'nope', arguments: {} });
    expect(unknown.isError).toBe(true);
  });

  it('get_conventions with no scan and no candidates is an error pointing to Extract', async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: 'get_conventions', arguments: { repo: 'acme/shop' } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/Next: .*Extract/);
  });
});
