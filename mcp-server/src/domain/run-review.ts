import type { DevDigestApi } from '../api/port.js';
import { log } from '../log.js';
import { budgetExhausted, createBudget, withBudget } from './budget.js';
import {
  HTTP_TIMEOUT_MS,
  MIN_POLL_TIMEOUT_MS,
  POLL_INTERVAL_MS,
  RETRY_AFTER_S,
  WAIT_DEADLINE_MS,
  WARMUP_TIMEOUT_MS,
} from './constants.js';
import { countReview, reviewForRun, type Counts } from './findings.js';
import {
  ToolFailure,
  apiErrorToFailure,
  assertDone,
  resolveAgent,
  resolvePull,
  resolveRepo,
} from './resolve.js';

export interface RunDeps {
  api: DevDigestApi;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export interface RunReviewResult {
  run_id: string;
  status: 'done' | 'running';
  agent: string;
  verdict: 'request_changes' | 'approve' | 'comment' | null;
  score: number | null;
  counts: Counts | null;
  elapsed_s: number;
  next: string;
}

/** repo/pr/agent → start a review → wait for it within one 90 s budget (counted from the call start). Never returns findings. */
export async function runAndWait(
  deps: RunDeps,
  input: { repo: string; pr: number; agent: string },
): Promise<RunReviewResult> {
  const { api, sleep, now } = deps;
  const started = now();
  const budget = createBudget(now, WAIT_DEADLINE_MS);
  const limited = withBudget(api, budget, 'run_agent_on_pr');
  const repo = await resolveRepo(limited, input.repo);
  const pr = await resolvePull(limited, repo, input.pr);
  const agent = await resolveAgent(limited, input.agent);

  // The API fills pr_files (the fallback diff) only on GET /pulls/:id; without it a fresh PR can be reviewed on an empty diff.
  // A failed warm-up is not fatal: the review still runs, possibly on a thinner diff.
  if (budget.remainingMs() <= 0) throw budgetExhausted('run_agent_on_pr');
  try {
    await api.getPull(pr.id, { timeoutMs: budget.timeout(WARMUP_TIMEOUT_MS) });
  } catch (err) {
    log(`diff warm-up failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // No POST without budget: a started run nobody waits for still costs an LLM call.
  let runId: string;
  try {
    const res = await limited.startReview(pr.id, agent.id);
    const target = res.runs[0];
    if (!target) throw new ToolFailure('DevDigest started no review run', [], 'retry run_agent_on_pr');
    runId = target.run_id;
  } catch (err) {
    throw apiErrorToFailure(err) ?? err;
  }

  // After the POST the run exists: requests keep a small floor so the last poll can still answer.
  const requestOpts = () => ({ timeoutMs: budget.timeout(HTTP_TIMEOUT_MS, MIN_POLL_TIMEOUT_MS) });
  do {
    await sleep(Math.min(POLL_INTERVAL_MS, budget.remainingMs()));
    try {
      const run = (await api.listRuns(pr.id, requestOpts())).find((r) => r.run_id === runId);
      if (run?.status === 'failed' || run?.status === 'cancelled') assertDone(run);
      if (run?.status === 'done') {
        const review = reviewForRun(await api.listReviews(pr.id, requestOpts()), runId);
        return {
          run_id: runId,
          status: 'done',
          agent: agent.name,
          verdict: review?.verdict ?? null,
          score: review?.score ?? run.score,
          counts: review ? countReview(review) : null,
          elapsed_s: elapsedSeconds(started, now()),
          next: `call get_findings with run_id ${runId}`,
        };
      }
    } catch (err) {
      if (err instanceof ToolFailure) throw err;
      // A failed poll must not abort a run that is still going.
      log(`poll failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  } while (budget.remainingMs() > 0);

  return {
    run_id: runId,
    status: 'running',
    agent: agent.name,
    verdict: null,
    score: null,
    counts: null,
    elapsed_s: elapsedSeconds(started, now()),
    next: `still running: call get_findings with run_id ${runId} in about ${RETRY_AFTER_S} s`,
  };
}

function elapsedSeconds(start: number, end: number): number {
  return Math.round((end - start) / 1000);
}
