import { z } from 'zod';
import type { BlastView } from '../domain/blast.js';
import type { AgentsView } from '../domain/agents.js';
import type { ConventionsView } from '../domain/conventions.js';
import type { FindingsView } from '../domain/findings.js';
import type { RunReviewResult } from '../domain/run-review.js';

// ---- Inputs (descriptions are part of the tool contract) ----
export const Repo = z.string().max(200).describe('owner/name, as added in DevDigest');
export const Pr = z.number().int().positive().describe('PR number, e.g. 3');
export const Agent = z.string().max(200).describe('Agent name (any case) or id from list_agents');
export const Sev = z.enum(['CRITICAL', 'WARNING', 'SUGGESTION']);

const Counts = z.object({
  critical: z.number().int(),
  warning: z.number().int(),
  suggestion: z.number().int(),
});

// ---- Outputs ----
export const ListAgentsOut = {
  agents: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      enabled: z.boolean(),
      model: z.string(),
      description: z.string(),
      skills: z.number().int(),
    }),
  ),
};

export const RunAgentOut = {
  run_id: z.string(),
  status: z.enum(['done', 'running']),
  agent: z.string(),
  verdict: z.enum(['request_changes', 'approve', 'comment']).nullable(),
  score: z.number().int().nullable(),
  counts: Counts.nullable(),
  elapsed_s: z.number().int(),
  next: z.string(),
};

export const GetFindingsOut = {
  run_id: z.string(),
  agent: z.string().nullable(),
  ran_at: z.string().nullable(),
  verdict: z.enum(['request_changes', 'approve', 'comment']).nullable(),
  score: z.number().int().nullable(),
  counts: Counts,
  total: z.number().int(),
  returned: z.number().int(),
  findings: z.array(
    z.object({
      severity: Sev,
      title: z.string(),
      file: z.string(),
      start_line: z.number().int(),
      end_line: z.number().int(),
      rationale: z.string(),
    }),
  ),
};

export const GetConventionsOut = {
  scanned_at: z.string().nullable(),
  commit_sha: z.string().nullable(),
  counts: z.object({
    accepted: z.number().int(),
    pending: z.number().int(),
    rejected: z.number().int(),
  }),
  conventions: z.array(
    z.object({
      rule: z.string(),
      status: z.enum(['pending', 'accepted', 'rejected']),
      file: z.string(),
      start_line: z.number().int(),
      end_line: z.number().int(),
    }),
  ),
};

/** Mirrors BlastRadiusResponse (server/src/vendor/shared/contracts/{brief,review-api}.ts) + `omitted`. */
export const GetBlastRadiusOut = {
  changed_symbols: z.array(z.object({ name: z.string(), file: z.string(), kind: z.string() })),
  downstream: z.array(
    z.object({
      symbol: z.string(),
      callers: z.array(z.object({ name: z.string(), file: z.string(), line: z.number().int() })),
      endpoints_affected: z.array(z.string()),
      crons_affected: z.array(z.string()),
    }),
  ),
  summary: z.string(),
  counts: z.object({
    symbols: z.number().int(),
    callers: z.number().int(),
    endpoints: z.number().int(),
    crons: z.number().int(),
  }),
  degraded: z.boolean(),
  reason: z
    .enum(['flag_off', 'index_failed', 'index_partial', 'repo_too_large', 'no_data'])
    .nullable(),
  index_status: z.enum(['full', 'partial', 'degraded', 'failed']),
  blob_ref: z.string().min(1),
  max_callers: z.number().int().positive(),
  callers_truncated: z.boolean(),
  omitted: z.object({
    changed_symbols: z.number().int(),
    downstream: z.number().int(),
    callers: z.number().int(),
    endpoints: z.number().int(),
    crons: z.number().int(),
  }),
};

// ---- Compile-time check: each output schema and its domain view type describe the same shape ----
type Shape<S extends z.ZodRawShape> = z.infer<z.ZodObject<S>>;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

export const OUTPUT_SHAPES_MATCH_DOMAIN: [
  Same<Shape<typeof ListAgentsOut>, AgentsView>,
  Same<Shape<typeof RunAgentOut>, RunReviewResult>,
  Same<Shape<typeof GetFindingsOut>, FindingsView>,
  Same<Shape<typeof GetConventionsOut>, ConventionsView>,
  Same<Shape<typeof GetBlastRadiusOut>, BlastView>,
] = [true, true, true, true, true];
