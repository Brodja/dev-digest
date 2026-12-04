/** Codes, caps and limits of the PR brief (plan 010 §6, spec C-8). */

/** Error codes the client maps to Overview states (spec C-8). */
export const BRIEF_ERR = {
  notGenerated: 'brief_not_generated',
  modelUnconfigured: 'brief_model_unconfigured',
  failed: 'brief_failed',
  badOutput: 'brief_bad_output',
} as const;

/** What the output check keeps (AC-25). */
export const MAX_RISKS = 6;
export const MAX_REVIEW_FOCUS = 8;
export const MAX_SUMMARY_CHARS = 600;

/** One model call per generation: the whole call, re-ask included, gets 60 s (AC-28). */
export const LLM_TIMEOUT_MS = 60_000;
/** Re-asks when the answer fails the output schema (AC-4). */
export const LLM_MAX_RETRIES = 1;

/** `POST /pulls/:id/brief` is a model call: same tight limit as the intent recompute (AC-9). */
export const GENERATE_RATE_LIMIT = { max: 5, timeWindow: '1 minute' } as const;

/**
 * The adapters throw "...failed schema validation..." when the answer is still invalid
 * after the re-ask. There is no error type to test, so the text is matched (plan 010 §11).
 */
export const BAD_OUTPUT_MESSAGE = /failed schema validation/;
