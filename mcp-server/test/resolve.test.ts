import { describe, expect, it } from 'vitest';
import { formatFailure, resolveAgent, resolvePull, resolveRepo, selectRun, ToolFailure } from '../src/domain/resolve.js';
import { U, agent, fakeApi, pull, repo, run } from './helpers.js';

async function failure(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    expect(e).toBeInstanceOf(ToolFailure);
    return formatFailure(e as ToolFailure);
  }
  throw new Error('expected a ToolFailure');
}

describe('resolveRepo', () => {
  it('matches full_name case-insensitively or by uuid; unknown lists valid names with Next', async () => {
    const { api } = fakeApi({ listRepos: async () => [repo(1, 'Acme/Shop'), repo(2, 'acme/api')] });
    expect((await resolveRepo(api, 'ACME/shop')).id).toBe(U(1));
    expect((await resolveRepo(api, U(2))).id).toBe(U(2));
    const msg = await failure(resolveRepo(api, 'nope/x'));
    expect(msg).toContain('Valid: Acme/Shop, acme/api.');
    expect(msg).toMatch(/Next: .+\.$/);
  });
});

describe('resolvePull', () => {
  it('finds by number, skips id:null entries, and suggests gh pr list', async () => {
    const { api } = fakeApi({ listPulls: async () => [pull(1, null), pull(2, undefined), pull(3, U(30))] });
    const r = repo(1, 'Acme/Shop') as { id: string; full_name: string };
    expect((await resolvePull(api, r as never, 3)).id).toBe(U(30));
    const msg = await failure(resolvePull(api, r as never, 1));
    expect(msg).toContain('Valid: #3.');
    expect(msg).toContain('gh pr list');
  });
});

describe('resolveAgent', () => {
  it('matches by name (any case) or uuid; duplicates list ids; unknown caps Valid at 10 with (+N more)', async () => {
    const { api } = fakeApi({ listAgents: async () => [agent(1, 'General'), agent(2, 'Dup'), agent(3, 'dup')] });
    expect((await resolveAgent(api, 'GENERAL')).id).toBe(U(1));
    expect((await resolveAgent(api, U(3))).id).toBe(U(3));
    const dup = await failure(resolveAgent(api, 'DUP'));
    expect(dup).toContain(U(2));
    expect(dup).toContain(U(3));
    expect(dup).toContain('Next:');

    const many = fakeApi({ listAgents: async () => Array.from({ length: 13 }, (_, i) => agent(i + 1, `a${i + 1}`)) });
    const msg = await failure(resolveAgent(many.api, 'zzz'));
    expect(msg).toContain('Valid: a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, … (+3 more).');
    expect(msg).not.toContain('a11');
    expect(msg).toContain('Next:');
  });
});

describe('selectRun', () => {
  const runs = [
    run('r-new-other', 'done', { agent_id: U(2) }),
    run('r-running', 'running', { agent_id: U(1) }),
    run('r-old-a', 'done', { agent_id: U(1) }),
  ];
  it('uses run_id; else newest done run (of the agent, or any)', () => {
    expect(selectRun(runs, { runId: 'r-old-a' }).run_id).toBe('r-old-a');
    expect(selectRun(runs, {}).run_id).toBe('r-new-other');
    expect(selectRun(runs, { agentId: U(1) }).run_id).toBe('r-old-a');
  });
  it('errors: no done run points to run_agent_on_pr; foreign run_id; non-done run_id', async () => {
    const none = await failure(() => selectRun([run('x', 'running')], {}));
    expect(none).toContain('Next:');
    expect(none).toContain('run_agent_on_pr');
    const foreign = await failure(() => selectRun(runs, { runId: 'someone-elses' }));
    expect(foreign).toContain('does not belong');
    expect(foreign).toContain('Next:');
    expect(await failure(() => selectRun(runs, { agentId: U(9) }))).toContain('run_agent_on_pr');
    expect(await failure(() => selectRun(runs, { runId: 'r-running' }))).toContain('still running');
  });
});
