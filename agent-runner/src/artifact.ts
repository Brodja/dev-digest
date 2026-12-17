import type { Finding, GitHubReviewPayload } from '@devdigest/shared';
import { CiResultItem } from '@devdigest/shared';
import { RunnerError } from './errors.js';

/** Runner version string embedded in every result item (informational only). */
export const RUNNER_VERSION = '2';

export interface BuildResultItemInput {
  /** File name of the manifest without extension. */
  slug: string;
  /** Agent name; the slug when the manifest is invalid. */
  agent: string;
  agentVersion: number | null;
  model: string | null;
  prNumber: number;
  commitSha: string;
  /** Absent → the item is `failed`: counts, cost, duration and verdict are null. */
  review?: {
    findings: Finding[];
    /** The event of `toReviewPayload` — never the model's own verdict. */
    event: GitHubReviewPayload['event'];
    costUsd: number | null;
    durationMs: number;
  };
}

function severityCounts(findings: Finding[]): { critical: number; warning: number; suggestion: number } {
  const counts = { critical: 0, warning: 0, suggestion: 0 };
  for (const f of findings) {
    if (f.severity === 'CRITICAL') counts.critical++;
    else if (f.severity === 'WARNING') counts.warning++;
    else counts.suggestion++;
  }
  return counts;
}

/**
 * Build + validate one item of `devdigest-result.json`. Validated against the
 * SAME `CiResultItem` contract the studio parses on the way back in, so a
 * malformed item fails loudly here. It holds no finding text and no error text.
 */
export function buildResultItem(input: BuildResultItemInput): CiResultItem {
  const base = {
    slug: input.slug,
    agent: input.agent,
    agent_version: input.agentVersion,
    model: input.model,
    pr_number: input.prNumber,
    commit_sha: input.commitSha,
    runner_version: RUNNER_VERSION,
  };
  const review = input.review;
  const candidate = review
    ? {
        ...base,
        status: 'done' as const,
        verdict: review.event.toLowerCase(),
        findings_count: review.findings.length,
        ...severityCounts(review.findings),
        cost_usd: review.costUsd,
        duration_ms: review.durationMs,
      }
    : {
        ...base,
        status: 'failed' as const,
        verdict: null,
        findings_count: null,
        critical: null,
        warning: null,
        suggestion: null,
        cost_usd: null,
        duration_ms: null,
      };
  const result = CiResultItem.safeParse(candidate);
  if (!result.success) {
    // Should be unreachable — every field above is shaped to the schema. If
    // this ever fires it's a genuine internal bug, not a user/config error.
    throw new RunnerError(
      `Internal error: built result item failed CiResultItem validation: ${result.error.message}`,
    );
  }
  return result.data;
}
