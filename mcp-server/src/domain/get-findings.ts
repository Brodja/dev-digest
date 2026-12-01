import type { Severity } from '@devdigest/shared';
import type { DevDigestApi } from '../api/port.js';
import { formatFindings, reviewForRun, type FindingsView } from './findings.js';
import { resolveAgent, resolvePull, resolveRepo, selectRun } from './resolve.js';

/** repo/pr (+ run_id or agent) → the chosen finished run → its findings. */
export async function readFindings(
  api: DevDigestApi,
  input: {
    repo: string;
    pr: number;
    runId?: string | undefined;
    agent?: string | undefined;
    minSeverity: Severity;
    limit: number;
  },
): Promise<FindingsView> {
  const repo = await resolveRepo(api, input.repo);
  const pr = await resolvePull(api, repo, input.pr);
  const agent = input.agent !== undefined ? await resolveAgent(api, input.agent) : undefined;
  const runs = await api.listRuns(pr.id);
  const run = selectRun(runs, { runId: input.runId, agentId: agent?.id });
  const review = reviewForRun(await api.listReviews(pr.id), run.run_id);
  return formatFindings(run, review, { minSeverity: input.minSeverity, limit: input.limit });
}
