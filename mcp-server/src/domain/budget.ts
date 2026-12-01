import type { DevDigestApi } from '../api/port.js';
import { HTTP_TIMEOUT_MS } from './constants.js';
import { ToolFailure } from './resolve.js';

/** A time budget counted from the start of one tool call. */
export interface Budget {
  remainingMs(): number;
  /** Timeout for one request: `min(cap, remaining)`, but at least `floorMs`. */
  timeout(capMs: number, floorMs?: number): number;
}

export function createBudget(now: () => number, totalMs: number): Budget {
  const started = now();
  const remainingMs = () => Math.max(0, started + totalMs - now());
  return {
    remainingMs,
    timeout: (capMs, floorMs = 0) => Math.max(floorMs, Math.min(capMs, remainingMs())),
  };
}

/** The tools that own a time budget; the exhausted-budget error names the one that ran out. */
export type BudgetTool = 'run_agent_on_pr' | 'get_blast_radius';

export function budgetExhausted(tool: BudgetTool): ToolFailure {
  return new ToolFailure(
    tool === 'run_agent_on_pr'
      ? 'The time budget for this call ran out before the review could be started'
      : 'The time budget for this call ran out',
    [],
    `retry ${tool}`,
  );
}

/** The api with every request limited to `min(30 s, remaining)`; refuses new requests once the budget is gone. */
export function withBudget(api: DevDigestApi, budget: Budget, tool: BudgetTool): DevDigestApi {
  const opts = () => {
    if (budget.remainingMs() <= 0) throw budgetExhausted(tool);
    return { timeoutMs: budget.timeout(HTTP_TIMEOUT_MS) };
  };
  return {
    listRepos: () => api.listRepos(opts()),
    listPulls: (repoId) => api.listPulls(repoId, opts()),
    getPull: (prId) => api.getPull(prId, opts()),
    listAgents: () => api.listAgents(opts()),
    listRuns: (prId) => api.listRuns(prId, opts()),
    listReviews: (prId) => api.listReviews(prId, opts()),
    getConventions: (repoId) => api.getConventions(repoId, opts()),
    startReview: (prId, agentId) => api.startReview(prId, agentId, opts()),
    getBlast: (prId) => api.getBlast(prId, opts()),
  };
}
