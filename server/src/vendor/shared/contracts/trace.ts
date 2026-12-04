import { z } from 'zod';
import { IntentConfidence } from './brief.js';
import { ContextDocType } from './context.js';

/**
 * Run trace. The ENTIRE trace of one run is persisted as a SINGLE
 * jsonb document in `run_traces` (not per-row). Live events stream via SSE
 * during the run; the full log is written once on completion.
 */

export const RunEventKind = z.enum(['info', 'tool', 'result', 'error']);
export type RunEventKind = z.infer<typeof RunEventKind>;

/** A single live-log line. `t` = elapsed timestamp string (e.g. "00.31"). */
export const RunLogLine = z.object({
  t: z.string(),
  kind: RunEventKind,
  msg: z.string(),
});
export type RunLogLine = z.infer<typeof RunLogLine>;

/** SSE payload streamed on `/runs/:id/events`. */
export const RunEvent = z.object({
  runId: z.string(),
  seq: z.number().int(),
  kind: RunEventKind,
  msg: z.string(),
  t: z.string(),
  data: z.unknown().optional(),
});
export type RunEvent = z.infer<typeof RunEvent>;

export const ToolCall = z.object({
  tool: z.string(),
  args: z.string(),
  meta: z.string().nullish(),
  ms: z.number().int(),
});
export type ToolCall = z.infer<typeof ToolCall>;

export const PromptAssembly = z.object({
  system: z.string(),
  skills: z.string().nullish(),
  memory: z.string().nullish(),
  specs: z.string().nullish(),
  /** Callers-of-changed-symbols digest (T1.3); null when absent. */
  callers: z.string().nullish(),
  /** Repo skeleton / map (T3); null when absent. Enables per-slot token
      attribution in the run trace. */
  repo_map: z.string().nullish(),
  /** PR author's description/body (truncated); null when absent. */
  pr_description: z.string().nullish(),
  /** Tokens of the whole `skills` block (server tokenizer); null when no skill
      was sent. Nullish: traces stored before skills have no such key. */
  skills_tokens: z.number().int().nullish(),
  /** Rendered `## PR intent` block; null when no intent was sent (or an old trace). */
  intent: z.string().nullish(),
  /** Tokens of the intent block (server tokenizer). */
  intent_tokens: z.number().int().nullish(),
  /** C-11 — tokens of the whole `## Project context` block (server tokenizer);
      null when no document was sent. Nullish: old traces have no such key. */
  specs_tokens: z.number().int().nullish(),
  user: z.string(),
});
export type PromptAssembly = z.infer<typeof PromptAssembly>;

/** C-9 — one project-context document sent with a run (RunTrace.specs_read item), in prompt order. */
export const TraceSpecRead = z.object({
  path: z.string(),
  type: ContextDocType,
  /** Tokens of this document's rendered block. */
  tokens: z.number().int(),
  /** `agent`, or `skill:<skill name>` for an inherited document. */
  via: z.string(),
});
export type TraceSpecRead = z.infer<typeof TraceSpecRead>;

/** C-10 — one project-context document left out of a run (RunTrace.specs_skipped item), in list order. */
export const TraceSpecSkipped = z.object({
  path: z.string(),
  reason: z.enum(['missing', 'unreadable', 'too_large', 'over_budget']),
});
export type TraceSpecSkipped = z.infer<typeof TraceSpecSkipped>;

/** One skill sent with a run, in prompt order (RunTrace.config.skills). */
export const TraceSkill = z.object({
  id: z.string(),
  name: z.string(),
  version: z.number().int(),
  /** false → the block was wrapped as <untrusted source="skill:…">. */
  trusted: z.boolean(),
  /** Tokens of this skill's rendered block. */
  tokens: z.number().int(),
});
export type TraceSkill = z.infer<typeof TraceSkill>;

/** The PR intent used by a run (RunTrace.config.intent). */
export const TraceIntent = z.object({
  confidence: IntentConfidence,
  provider: z.string().nullable(),
  model: z.string().nullable(),
  tokens: z.number().int(),
  stale: z.boolean(),
});
export type TraceIntent = z.infer<typeof TraceIntent>;

export const MemoryPulled = z.object({
  pr: z.number().int().nullish(),
  text: z.string(),
});
export type MemoryPulled = z.infer<typeof MemoryPulled>;

export const RunStats = z.object({
  duration_ms: z.number().int(),
  tokens_in: z.number().int(),
  tokens_out: z.number().int(),
  /** USD for the whole run; null = unknown price. Nullish: traces stored before
      the run-cost feature have no such key (jsonb documents are not migrated). */
  cost_usd: z.number().nullish(),
  findings: z.number().int(),
  grounding: z.string(),
});
export type RunStats = z.infer<typeof RunStats>;

/** The single-document trace stored in `run_traces.trace`. */
export const RunTrace = z.object({
  config: z.object({
    agent: z.string(),
    version: z.string().nullish(),
    provider: z.string().nullish(),
    model: z.string(),
    pr: z.number().int().nullish(),
    source: z.enum(['local', 'ci']).default('local'),
    /** Skills sent with this run, in prompt order; null when none (or an old trace). */
    skills: z.array(TraceSkill).nullish(),
    /** PR intent sent with this run; null when none (or an old trace). */
    intent: TraceIntent.nullish(),
  }),
  stats: RunStats,
  prompt_assembly: PromptAssembly,
  tool_calls: z.array(ToolCall),
  raw_output: z.string(),
  memory_pulled: z.array(MemoryPulled),
  specs_read: z.array(TraceSpecRead),
  /** C-10 — skipped documents, in list order; absent in traces stored before this feature. */
  specs_skipped: z.array(TraceSpecSkipped).nullish(),
  log: z.array(RunLogLine),
});
export type RunTrace = z.infer<typeof RunTrace>;

/**
 * One row of a PR's run history (every agent_runs row, any status). Surfaced on
 * the PR page so runs — including FAILED ones with their error — survive reload.
 */
export const RunSummary = z.object({
  run_id: z.string(),
  agent_id: z.string().nullable(),
  agent_name: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  status: z.string().nullable(), // running | done | failed | cancelled
  error: z.string().nullable(),
  duration_ms: z.number().int().nullable(),
  tokens_in: z.number().int().nullable(),
  tokens_out: z.number().int().nullable(),
  /** USD for the whole run; null unless status='done' and the model has a price. */
  cost_usd: z.number().nullable(),
  findings_count: z.number().int().nullable(),
  grounding: z.string().nullable(),
  ran_at: z.string().nullable(),
  // Review outcome, denormalized onto the run row at completion (the timeline
  // has no FK to the review). score = the review's 0-100 score; blockers =
  // findings that trip the agent's gate. Null on failed/cancelled runs.
  score: z.number().int().nullable(),
  blockers: z.number().int().nullable(),
});
export type RunSummary = z.infer<typeof RunSummary>;
