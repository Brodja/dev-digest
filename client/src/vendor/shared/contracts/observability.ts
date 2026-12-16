import { z } from 'zod';
import { Severity, Verdict } from './findings.js';
import { FindingRecord } from './review-api.js';

/**
 * A5 — Observability / Multi-agent contracts (L07).
 *
 * These are NEW contracts (A5 owns this file; the barrel re-exports it). They
 * sit alongside A2's `review-api.ts`:
 *   - MultiAgentRun        GET /multi-agent-runs/:id (the id comes from POST /pulls/:id/review)
 *   - AgentColumn          one agent's column in the multi-agent view
 *   - FindingGroup / GroupTake  where agents flag or ignore the same file and lines
 *   - AgentEstimates / MultiAgentRunList  GET /multi-agent/estimates, GET /repos/:id/multi-agent-runs
 *   - AgentStats          per-agent quality aggregates (GET /agents/:id/stats)
 *   - CuratorResult        the cross-session memory curator outcome
 *
 * The single-document run trace itself stays in `contracts/trace.ts` (RunTrace).
 */

// ---------------------------------------------------------------------------
// Multi-Agent Review
// ---------------------------------------------------------------------------

/** A finding in a multi-agent column: the original finding record, unchanged. */
export const ColumnFinding = FindingRecord;
export type ColumnFinding = z.infer<typeof ColumnFinding>;

/** One agent's result column in the multi-agent review. */
export const AgentColumn = z.object({
  run_id: z.string(),
  agent_id: z.string().nullable(),
  agent_name: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  status: z.enum(['running', 'done', 'failed', 'cancelled']),
  error: z.string().nullable(),
  verdict: Verdict.nullable(),
  score: z.number().int().min(0).max(100).nullable(),
  summary: z.string().nullable(),
  duration_ms: z.number().int().nullable(),
  cost_usd: z.number().nullable(),
  findings: z.array(ColumnFinding),
});
export type AgentColumn = z.infer<typeof AgentColumn>;

/** One finished agent's stance on a group of findings. */
export const GroupTake = z.object({
  run_id: z.string(),
  agent_id: z.string().nullable(),
  /** Highest severity of the agent's findings in the group, or 'ignored' when it has none. */
  verdict: z.union([Severity, z.literal('ignored')]),
  finding_ids: z.array(z.string()),
});
export type GroupTake = z.infer<typeof GroupTake>;

/**
 * A group = findings of one file whose line ranges overlap (directly or by a
 * chain). Computed from persisted findings; not stored.
 */
export const FindingGroup = z.object({
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  title: z.string(),
  conflict: z.boolean(),
  takes: z.array(GroupTake),
});
export type FindingGroup = z.infer<typeof FindingGroup>;

/** Response of GET /multi-agent-runs/:id. */
export const MultiAgentRun = z.object({
  id: z.string(),
  pr_id: z.string(),
  pr_number: z.number().int(),
  pr_title: z.string(),
  ran_at: z.string(),
  agent_count: z.number().int().min(1),
  total_duration_ms: z.number().int().nullable(),
  total_cost_usd: z.number().nullable(),
  columns: z.array(AgentColumn),
  groups: z.array(FindingGroup),
});
export type MultiAgentRun = z.infer<typeof MultiAgentRun>;

/** Response of GET /multi-agent/estimates: mean of the agent's `done` runs. */
export const AgentEstimates = z.object({
  estimates: z.array(
    z.object({
      agent_id: z.string(),
      runs: z.number().int().min(0),
      avg_duration_ms: z.number().int().nullable(),
      avg_cost_usd: z.number().nullable(),
    }),
  ),
});
export type AgentEstimates = z.infer<typeof AgentEstimates>;

/** Response of GET /repos/:id/multi-agent-runs (newest first, at most 20). */
export const MultiAgentRunList = z.object({
  runs: z
    .array(
      z.object({
        id: z.string(),
        pr_id: z.string(),
        pr_number: z.number().int(),
        pr_title: z.string(),
        ran_at: z.string(),
        agent_count: z.number().int().min(1),
      }),
    )
    .max(20),
});
export type MultiAgentRunList = z.infer<typeof MultiAgentRunList>;

// ---------------------------------------------------------------------------
// Per-agent Stats (GET /agents/:id/stats)
// ---------------------------------------------------------------------------

/** A single (date, value) point for a sparkline/trend. */
export const StatPoint = z.object({ label: z.string(), value: z.number() });
export type StatPoint = z.infer<typeof StatPoint>;

export const AgentStats = z.object({
  agent_id: z.string(),
  agent_name: z.string(),
  runs: z.number().int(),
  findings_total: z.number().int(),
  /** accept-rate is the headline quality signal. 0..1 over acted findings. */
  accepted: z.number().int(),
  dismissed: z.number().int(),
  pending: z.number().int(),
  accept_rate: z.number().nullable(),
  dismiss_rate: z.number().nullable(),
  avg_findings_per_run: z.number().nullable(),
  total_cost_usd: z.number().nullable(),
  avg_cost_usd: z.number().nullable(),
  avg_latency_ms: z.number().nullable(),
  findings_by_severity: z.object({
    CRITICAL: z.number().int(),
    WARNING: z.number().int(),
    SUGGESTION: z.number().int(),
  }),
  /** recent runs for a small trend chart (oldest→newest). */
  trend: z.array(StatPoint),
});
export type AgentStats = z.infer<typeof AgentStats>;

// ---------------------------------------------------------------------------
// Cross-session memory curator
// ---------------------------------------------------------------------------

/** A merge the curator performed (or would perform in dry-run). */
export const CuratorMerge = z.object({
  kept_id: z.string(),
  merged_ids: z.array(z.string()),
  content: z.string(),
  similarity: z.number(),
});
export type CuratorMerge = z.infer<typeof CuratorMerge>;

export const CuratorResult = z.object({
  scanned: z.number().int(),
  merges: z.array(CuratorMerge),
  removed: z.number().int(),
  dry_run: z.boolean(),
});
export type CuratorResult = z.infer<typeof CuratorResult>;
