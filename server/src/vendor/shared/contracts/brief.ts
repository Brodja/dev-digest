import { z } from 'zod';
import { Provider } from './knowledge.js';

/**
 * PR Brief building blocks: Intent, Blast radius, Risks, PR History,
 * Smart Diff. Composed into PrBrief.
 */

// ---- Intent ----
export const Intent = z.object({
  intent: z.string(),
  in_scope: z.array(z.string()),
  out_of_scope: z.array(z.string()),
});
export type Intent = z.infer<typeof Intent>;

/** How sure the classifier is about the PR's purpose (code can only lower it). */
export const IntentConfidence = z.enum(['high', 'medium', 'low']);
export type IntentConfidence = z.infer<typeof IntentConfidence>;

export const IntentSourceKind = z.enum(['title', 'body', 'file_list', 'repo_file', 'github_ref', 'url']);
export type IntentSourceKind = z.infer<typeof IntentSourceKind>;

export const IntentSourceStatus = z.enum(['used', 'truncated', 'unavailable', 'skipped']);
export type IntentSourceStatus = z.infer<typeof IntentSourceStatus>;

/** One input the classifier saw (or could not read); metadata only, never text. */
export const IntentSource = z.object({
  kind: IntentSourceKind,
  ref: z.string(),
  status: IntentSourceStatus,
  reason: z.string().nullable(),
  chars: z.number().int(),
  tokens: z.number().int(),
});
export type IntentSource = z.infer<typeof IntentSource>;

// ---- Blast radius ----
export const ChangedSymbol = z.object({
  name: z.string(),
  file: z.string(),
  kind: z.string(),
});
export type ChangedSymbol = z.infer<typeof ChangedSymbol>;

export const BlastCaller = z.object({
  name: z.string(),
  file: z.string(),
  line: z.number().int(),
});
export type BlastCaller = z.infer<typeof BlastCaller>;

export const DownstreamImpact = z.object({
  symbol: z.string(),
  callers: z.array(BlastCaller),
  endpoints_affected: z.array(z.string()),
  crons_affected: z.array(z.string()),
});
export type DownstreamImpact = z.infer<typeof DownstreamImpact>;

export const BlastRadius = z.object({
  changed_symbols: z.array(ChangedSymbol),
  downstream: z.array(DownstreamImpact),
  summary: z.string(),
});
export type BlastRadius = z.infer<typeof BlastRadius>;

/** Why a blast-radius answer is incomplete (mirrors repo-intel's DegradedReason). */
export const BlastDegradedReason = z.enum([
  'flag_off',
  'index_failed',
  'index_partial',
  'repo_too_large',
  'no_data',
]);
export type BlastDegradedReason = z.infer<typeof BlastDegradedReason>;

/** repo-intel index status as seen by the blast endpoint. */
export const BlastIndexStatus = z.enum(['full', 'partial', 'degraded', 'failed']);
export type BlastIndexStatus = z.infer<typeof BlastIndexStatus>;

export const BlastCounts = z.object({
  symbols: z.number().int(),
  callers: z.number().int(),
  endpoints: z.number().int(),
  crons: z.number().int(),
});
export type BlastCounts = z.infer<typeof BlastCounts>;

// ---- Risks ----
export const RiskSeverity = z.enum(['high', 'medium', 'low']);
export type RiskSeverity = z.infer<typeof RiskSeverity>;

export const Risk = z.object({
  kind: z.string(),
  title: z.string(),
  explanation: z.string(),
  severity: RiskSeverity,
  /** Repo-relative paths, each a changed file of the PR or a blast radius file. At least one. */
  file_refs: z.array(z.string()).min(1),
});
export type Risk = z.infer<typeof Risk>;

export const Risks = z.object({
  risks: z.array(Risk),
});
export type Risks = z.infer<typeof Risks>;

// ---- PR History ----
export const PrHistoryItem = z.object({
  pr_number: z.number().int(),
  title: z.string(),
  merged_at: z.string(),
  author: z.string(),
  files_overlap: z.array(z.string()),
  notes: z.string(),
});
export type PrHistoryItem = z.infer<typeof PrHistoryItem>;

export const PrHistory = z.object({
  history: z.array(PrHistoryItem),
});
export type PrHistory = z.infer<typeof PrHistory>;

// ---- Smart Diff ----
export const SmartDiffRole = z.enum(['core', 'tests', 'wiring', 'docs', 'boilerplate']);
export type SmartDiffRole = z.infer<typeof SmartDiffRole>;

export const SmartDiffFile = z.object({
  path: z.string(),
  pseudocode_summary: z.string().nullish(),
  additions: z.number().int(),
  deletions: z.number().int(),
  finding_lines: z.array(z.number().int()),
});
export type SmartDiffFile = z.infer<typeof SmartDiffFile>;

export const SmartDiffGroup = z.object({
  role: SmartDiffRole,
  files: z.array(SmartDiffFile),
});
export type SmartDiffGroup = z.infer<typeof SmartDiffGroup>;

export const ProposedSplit = z.object({
  name: z.string(),
  files: z.array(z.string()),
});
export type ProposedSplit = z.infer<typeof ProposedSplit>;

export const SmartDiff = z.object({
  groups: z.array(SmartDiffGroup),
  split_suggestion: z.object({
    too_big: z.boolean(),
    total_lines: z.number().int(),
    proposed_splits: z.array(ProposedSplit),
  }),
});
export type SmartDiff = z.infer<typeof SmartDiff>;

// ---- PR Brief (pr_brief.json) ----

/** Where to start reading (C-3): a changed file and a new-side line; 0 = the whole file. */
export const ReviewFocusItem = z.object({
  file: z.string(),
  line: z.number().int().min(0),
  reason: z.string(),
});
export type ReviewFocusItem = z.infer<typeof ReviewFocusItem>;

/** An input the generation had to do without, or only in part (C-4). */
export const MissingInput = z.object({
  input: z.enum(['intent', 'blast', 'diff', 'pr_description', 'linked_issue', 'specs']),
  reason: z.enum([
    'not_computed',
    'stale',
    'flag_off',
    'index_failed',
    'index_partial',
    'repo_too_large',
    'no_data',
    'failed',
    'not_loaded',
    'empty',
    'not_referenced',
    'github_unavailable',
    'not_found',
    'truncated',
    'none_attached',
  ]),
});
export type MissingInput = z.infer<typeof MissingInput>;

/** A specification document that went into the prompt (C-5). */
export const SpecUsed = z.object({
  path: z.string(),
  tokens: z.number().int(),
});
export type SpecUsed = z.infer<typeof SpecUsed>;

/** A specification document that was left out, and why (C-6). */
export const SpecSkipped = z.object({
  path: z.string(),
  reason: z.enum(['missing', 'unreadable', 'too_large', 'over_budget']),
});
export type SpecSkipped = z.infer<typeof SpecSkipped>;

/** What the output check removed (C-7). */
export const Dropped = z.object({
  risks: z.number().int().min(0),
  review_focus: z.number().int().min(0),
});
export type Dropped = z.infer<typeof Dropped>;

/** The brief itself: what the model said, plus the facts it was given. */
export const PrBrief = z.object({
  summary: z.string().min(1).max(600),
  risks: Risks,
  review_focus: z.array(ReviewFocusItem),
  intent: Intent.nullable(),
  blast: BlastRadius.nullable(),
  history: z.null(),
});
export type PrBrief = z.infer<typeof PrBrief>;

/** What `pr_brief.json` holds: the brief with the facts of its generation. */
export const PrBriefStored = PrBrief.extend({
  pr_id: z.string().uuid(),
  head_sha: z.string(),
  generated_at: z.string().datetime(),
  provider: Provider,
  model: z.string(),
  missing_inputs: z.array(MissingInput),
  specs_used: z.array(SpecUsed),
  specs_skipped: z.array(SpecSkipped),
  dropped: Dropped,
  tokens_in: z.number().int(),
  tokens_out: z.number().int(),
  cost_usd: z.number().nullable(),
});
export type PrBriefStored = z.infer<typeof PrBriefStored>;

/** The body of `GET` and `POST /pulls/:id/brief` (C-1). */
export const PrBriefRecord = PrBriefStored.extend({
  stale: z.boolean(),
});
export type PrBriefRecord = z.infer<typeof PrBriefRecord>;
