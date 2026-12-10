import { z } from 'zod';
import { Severity } from './findings.js';
import { Provider, ReviewStrategy } from './knowledge.js';

/**
 * Eval pipeline API contracts (spec SPEC-2026-12-10-eval-pipeline, C-1...C-17).
 *
 * The server and client copies of this file are byte-identical. Requests carry
 * no min/max: a body of the wrong type answers 422, the rules of AC-18 and
 * AC-20 answer 400 `eval_case_invalid` from the service.
 */

// ===========================================================================
// Shared small shapes
// ===========================================================================

export const EvalCaseKind = z.enum(['must_find', 'must_not_flag']);
export type EvalCaseKind = z.infer<typeof EvalCaseKind>;

/** C-2 record: a labelled range. */
export const ExpectedRange = z.object({
  file: z.string(),
  start_line: z.number().int().min(1),
  end_line: z.number().int().min(1),
  severity: Severity.optional(),
  category: z.string().optional(),
  title: z.string().optional(),
});
export type ExpectedRange = z.infer<typeof ExpectedRange>;

/** C-2 in requests: `end_line` may be absent; the service applies AC-20. */
export const ExpectedRangeInput = z.object({
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int().optional(),
  severity: Severity.optional(),
  category: z.string().optional(),
  title: z.string().optional(),
});
export type ExpectedRangeInput = z.infer<typeof ExpectedRangeInput>;

export const EvalInputMeta = z.object({
  title: z.string(),
  body: z.string().nullable(),
});
export type EvalInputMeta = z.infer<typeof EvalInputMeta>;

// ===========================================================================
// Cases (C-1, C-3 ... C-7, C-16)
// ===========================================================================

/** C-3 */
export const EvalCaseLastResult = z.object({
  run_id: z.string().uuid(),
  ran_at: z.string(),
  status: z.enum(['pass', 'fail', 'error']),
  expected_count: z.number().int().min(0),
  got_count: z.number().int().min(0),
  duration_ms: z.number().int().nullable(),
  cost_usd: z.number().nullable(),
  error: z.string().nullable(),
});
export type EvalCaseLastResult = z.infer<typeof EvalCaseLastResult>;

/** C-1 */
export const EvalCaseRecord = z.object({
  id: z.string().uuid(),
  owner_kind: z.literal('agent'),
  owner_id: z.string().uuid(),
  name: z.string(),
  kind: EvalCaseKind,
  input_diff: z.string(),
  input_meta: EvalInputMeta,
  expected_output: z.array(ExpectedRange),
  source_finding_id: z.string().uuid().nullable(),
  last_result: EvalCaseLastResult.nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type EvalCaseRecord = z.infer<typeof EvalCaseRecord>;

/** C-4 */
export const EvalCaseList = z.object({
  agent_id: z.string().uuid(),
  dataset_version: z.number().int().min(0),
  cases: z.array(EvalCaseRecord),
});
export type EvalCaseList = z.infer<typeof EvalCaseList>;

/** C-5 */
export const EvalCaseDraft = z.object({
  source_finding_id: z.string().uuid(),
  agent_id: z.string().uuid().nullable(),
  kind: EvalCaseKind,
  name: z.string(),
  input_diff: z.string(),
  input_meta: EvalInputMeta,
  expected_output: z.array(ExpectedRange),
  existing_cases: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      owner_id: z.string().uuid(),
    }),
  ),
});
export type EvalCaseDraft = z.infer<typeof EvalCaseDraft>;

/** C-6: body of `POST /agents/:id/eval-cases`. */
export const EvalCaseInput = z.object({
  source_finding_id: z.string().uuid(),
  name: z.string(),
  expected_output: z.array(ExpectedRangeInput),
});
export type EvalCaseInput = z.infer<typeof EvalCaseInput>;

/** C-7: body of `PUT /eval-cases/:id`; at least one field. */
export const EvalCaseUpdate = z
  .object({
    name: z.string().optional(),
    expected_output: z.array(ExpectedRangeInput).optional(),
  })
  .refine((v) => v.name !== undefined || v.expected_output !== undefined, {
    message: 'name or expected_output is required',
  });
export type EvalCaseUpdate = z.infer<typeof EvalCaseUpdate>;

/** C-16 */
export const EvalOkResult = z.object({ ok: z.literal(true) });
export type EvalOkResult = z.infer<typeof EvalOkResult>;

/** C-17 */
export const EvalErrorCode = z.enum([
  'eval_case_finding_open',
  'eval_case_no_diff',
  'eval_case_diff_too_large',
  'eval_case_invalid',
  'eval_case_exists',
  'eval_case_name_taken',
  'eval_case_limit',
  'eval_no_cases',
  'eval_run_in_progress',
  'eval_model_unconfigured',
]);
export type EvalErrorCode = z.infer<typeof EvalErrorCode>;

// ===========================================================================
// Runs (C-8 ... C-15)
// ===========================================================================

/** C-8 */
export const EvalRunRecord = z.object({
  id: z.string().uuid(),
  agent_id: z.string().uuid(),
  agent_name: z.string(),
  status: z.enum(['queued', 'running', 'done', 'partial', 'failed']),
  ran_at: z.string(),
  finished_at: z.string().nullable(),
  agent_version: z.number().int().min(1),
  provider: Provider,
  model: z.string(),
  dataset_version: z.number().int().min(1),
  cases_total: z.number().int().min(1).max(50),
  cases_done: z.number().int().min(0),
  cases_passed: z.number().int().min(0),
  cases_failed: z.number().int().min(0),
  cases_errored: z.number().int().min(0),
  recall: z.number().nullable(),
  precision: z.number().nullable(),
  grounding_pass_rate: z.number().nullable(),
  must_find_total: z.number().int().min(0),
  must_find_matched: z.number().int().min(0),
  true_positives: z.number().int().min(0),
  false_positives: z.number().int().min(0),
  candidate_findings: z.number().int().min(0),
  invalid_citations: z.number().int().min(0),
  tokens_in: z.number().int().min(0),
  tokens_out: z.number().int().min(0),
  cost_usd: z.number().nullable(),
  duration_ms: z.number().int().nullable(),
  error: z.string().nullable(),
});
export type EvalRunRecord = z.infer<typeof EvalRunRecord>;

/** C-9 */
export const EvalRunList = z.object({
  agent_id: z.string().uuid(),
  runs: z.array(EvalRunRecord).max(50),
});
export type EvalRunList = z.infer<typeof EvalRunList>;

/** C-11 */
export const EvalRunSkill = z.object({
  name: z.string(),
  version: z.number().int().min(1),
});
export type EvalRunSkill = z.infer<typeof EvalRunSkill>;

/** C-13 */
export const EvalRunFinding = z.object({
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  severity: Severity,
  category: z.string(),
  title: z.string(),
  match: z.enum(['must_find', 'must_not_flag', 'none']),
});
export type EvalRunFinding = z.infer<typeof EvalRunFinding>;

/** C-12 */
export const EvalRunResult = z.object({
  case_id: z.string().uuid(),
  case_name: z.string(),
  kind: EvalCaseKind,
  status: z.enum(['pending', 'pass', 'fail', 'error']),
  expected_output: z.array(ExpectedRange),
  expected_count: z.number().int().min(0),
  got_count: z.number().int().min(0),
  findings: z.array(EvalRunFinding),
  candidate_findings: z.number().int().min(0),
  invalid_citations: z.number().int().min(0),
  tokens_in: z.number().int().min(0),
  tokens_out: z.number().int().min(0),
  cost_usd: z.number().nullable(),
  duration_ms: z.number().int().nullable(),
  error: z.string().nullable(),
});
export type EvalRunResult = z.infer<typeof EvalRunResult>;

/** C-10 */
export const EvalRunDetail = EvalRunRecord.extend({
  system_prompt: z.string(),
  strategy: ReviewStrategy,
  skills: z.array(EvalRunSkill),
  results: z.array(EvalRunResult),
});
export type EvalRunDetail = z.infer<typeof EvalRunDetail>;

/** C-15 */
export const EvalDashboardAgent = z.object({
  agent_id: z.string().uuid(),
  name: z.string(),
  provider: Provider,
  model: z.string(),
  cases_total: z.number().int().min(0),
  latest_run: EvalRunRecord.nullable(),
  active_run: EvalRunRecord.nullable(),
  recall_series: z.array(z.number()).max(10),
});
export type EvalDashboardAgent = z.infer<typeof EvalDashboardAgent>;

/** C-14 */
export const EvalDashboard = z.object({
  agents: z.array(EvalDashboardAgent),
  recent_runs: z.array(EvalRunRecord).max(20),
});
export type EvalDashboard = z.infer<typeof EvalDashboard>;

/** One chart point built from a C-8 row (P3, client-side). */
export const EvalTrendPoint = z.object({
  ran_at: z.string(),
  recall: z.number().nullable(),
  precision: z.number().nullable(),
  grounding_pass_rate: z.number().nullable(),
  model: z.string(),
  agent_version: z.number().int(),
  dataset_version: z.number().int(),
  cost_usd: z.number().nullable(),
});
export type EvalTrendPoint = z.infer<typeof EvalTrendPoint>;
