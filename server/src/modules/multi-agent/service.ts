import type { AgentEstimates, MultiAgentRun, MultiAgentRunList } from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import { NotFoundError } from '../../platform/errors.js';
import { groupFindings, runTotals, toColumn } from './helpers.js';

const LIST_LIMIT = 20;

/**
 * Multi-agent read side: one run with its columns, totals and groups, the
 * repository's recent runs, and per-agent estimates. Reads only — no model call.
 * Data comes through `container.reviewRepo`.
 */
export class MultiAgentService {
  constructor(private container: Container) {}

  async get(workspaceId: string, id: string): Promise<MultiAgentRun> {
    const found = await this.container.reviewRepo.getMultiAgentRun(workspaceId, id);
    if (!found) throw new NotFoundError('Multi-agent run not found');
    const columns = found.columns.map(toColumn);
    return {
      id: found.run.id,
      pr_id: found.run.prId,
      pr_number: found.run.prNumber,
      pr_title: found.run.prTitle,
      ran_at: found.run.ranAt.toISOString(),
      agent_count: columns.length,
      ...runTotals(columns),
      columns,
      groups: groupFindings(columns),
    };
  }

  async list(workspaceId: string, repoId: string): Promise<MultiAgentRunList> {
    const repo = await this.container.reviewRepo.getRepo(repoId);
    if (!repo || repo.workspaceId !== workspaceId) throw new NotFoundError('Repo not found');
    const rows = await this.container.reviewRepo.listMultiAgentRuns(workspaceId, repoId, LIST_LIMIT);
    return {
      runs: rows.map((r) => ({
        id: r.id,
        pr_id: r.prId,
        pr_number: r.prNumber,
        pr_title: r.prTitle,
        ran_at: r.ranAt.toISOString(),
        agent_count: r.agentCount,
      })),
    };
  }

  async estimates(workspaceId: string): Promise<AgentEstimates> {
    const rows = await this.container.reviewRepo.agentRunAverages(workspaceId);
    return {
      estimates: rows.map((r) => ({
        agent_id: r.agentId,
        runs: r.runs,
        avg_duration_ms: r.avgDurationMs,
        avg_cost_usd: r.avgCostUsd,
      })),
    };
  }
}
