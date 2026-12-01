import type { AgentListItem, PrMeta, Repo, RunSummary } from '@devdigest/shared';
import { ApiError, ApiUnreachableError, type DevDigestApi } from '../api/port.js';
import { MAX_VALID_SHOWN, truncate } from './constants.js';

/** An expected, user-correctable failure; rendered as `<reason>. Valid: … Next: ….` */
export class ToolFailure extends Error {
  constructor(
    readonly reason: string,
    readonly valid: readonly string[],
    readonly next: string,
  ) {
    super(reason);
    this.name = 'ToolFailure';
  }
}

export function formatFailure(f: ToolFailure): string {
  const reason = f.reason.replace(/[.\s]+$/, '');
  let valid = '';
  if (f.valid.length > 0) {
    const shown = f.valid.slice(0, MAX_VALID_SHOWN).join(', ');
    const more = f.valid.length - MAX_VALID_SHOWN;
    valid = ` Valid: ${shown}${more > 0 ? `, … (+${more} more)` : ''}.`;
  }
  return `${reason}.${valid} Next: ${f.next.replace(/[.\s]+$/, '')}.`;
}

/** Maps API transport errors to a ToolFailure; returns undefined for anything else. */
export function apiErrorToFailure(err: unknown): ToolFailure | undefined {
  if (err instanceof ApiUnreachableError) {
    return new ToolFailure(err.message, [], 'start the stack with ./scripts/dev.sh, then retry');
  }
  if (err instanceof ApiError) {
    if (err.status === 429) {
      return new ToolFailure(
        'DevDigest rate limit reached (max 10 review runs per minute)',
        [],
        'wait about 60 s, then call run_agent_on_pr again',
      );
    }
    return new ToolFailure(
      `DevDigest API returned ${err.status} ${err.code}: ${truncate(err.message, 200)}`,
      [],
      'check the arguments, or retry once the API is healthy',
    );
  }
  return undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveRepo(api: DevDigestApi, input: string): Promise<Repo> {
  const repos = await api.listRepos();
  const key = input.trim().toLowerCase();
  const found =
    repos.find((r) => r.full_name.toLowerCase() === key) ??
    (UUID.test(key) ? repos.find((r) => r.id.toLowerCase() === key) : undefined);
  if (found) return found;
  throw new ToolFailure(
    `Repository "${truncate(input, 100)}" is not added to DevDigest`,
    repos.map((r) => r.full_name),
    'use one of the valid repos, or add the repository in the DevDigest app',
  );
}

export type PullWithId = PrMeta & { id: string };

/** PR by number; PRs without a DevDigest id (not persisted yet) are skipped. */
export async function resolvePull(
  api: DevDigestApi,
  repo: Repo,
  number: number,
): Promise<PullWithId> {
  const pulls = await api.listPulls(repo.id);
  const known = pulls.filter((p): p is PullWithId => typeof p.id === 'string' && p.id !== '');
  const found = known.find((p) => p.number === number);
  if (found) return found;
  throw new ToolFailure(
    `PR #${number} is not known to DevDigest in ${repo.full_name}`,
    known.map((p) => `#${p.number}`),
    `pick a valid number, or list PRs with: gh pr list --repo ${repo.full_name}`,
  );
}

export async function resolveAgent(api: DevDigestApi, input: string): Promise<AgentListItem> {
  const agents = await api.listAgents();
  const key = input.trim().toLowerCase();
  const byId = UUID.test(key) ? agents.find((a) => a.id.toLowerCase() === key) : undefined;
  if (byId) return byId;
  const byName = agents.filter((a) => a.name.toLowerCase() === key);
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) {
    throw new ToolFailure(
      `Several agents are named "${truncate(input, 100)}"`,
      byName.map((a) => a.id),
      'pass the agent id instead of the name',
    );
  }
  throw new ToolFailure(
    `Agent "${truncate(input, 100)}" does not exist`,
    agents.map((a) => a.name),
    'call list_agents and pass one of its names or ids',
  );
}

/** Throws a ToolFailure unless the run finished successfully. */
export function assertDone(run: RunSummary): void {
  if (run.status === 'done') return;
  if (run.status === 'failed' || run.status === 'cancelled') {
    throw new ToolFailure(
      `Run ${run.run_id} ${run.status}${run.error ? `: ${truncate(run.error, 200)}` : ''}`,
      [],
      'fix the cause and call run_agent_on_pr again',
    );
  }
  throw new ToolFailure(
    `Run ${run.run_id} is still running`,
    [],
    'retry get_findings with the same run_id in about 30 s',
  );
}

/**
 * The run a read tool should show: the given run_id (must belong to this PR),
 * else the newest `done` run (of one agent, or of any). `runs` is newest first.
 */
export function selectRun(
  runs: readonly RunSummary[],
  opts: { runId?: string | undefined; agentId?: string | undefined },
): RunSummary {
  if (opts.runId) {
    const run = runs.find((r) => r.run_id === opts.runId);
    if (!run) {
      throw new ToolFailure(
        `run_id ${opts.runId} does not belong to this pull request`,
        runs.filter((r) => r.status === 'done').map((r) => r.run_id),
        'use a run_id returned by run_agent_on_pr for this PR, or omit run_id',
      );
    }
    assertDone(run);
    return run;
  }
  const done = runs.find(
    (r) => r.status === 'done' && (opts.agentId === undefined || r.agent_id === opts.agentId),
  );
  if (done) return done;
  throw new ToolFailure(
    'No completed review run found for this pull request',
    [],
    'call run_agent_on_pr first (get_findings needs a finished run)',
  );
}
