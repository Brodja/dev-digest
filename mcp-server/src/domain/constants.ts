import type { Severity } from '@devdigest/shared';

export const SEVERITIES: readonly Severity[] = ['CRITICAL', 'WARNING', 'SUGGESTION'];

export const MAX_RATIONALE = 200;
export const MAX_TITLE = 150;
export const MAX_FILE = 200;
export const MAX_DESCRIPTION = 100;
export const MAX_RULE = 200;
export const MAX_CONVENTIONS = 30;
export const MAX_VALID_SHOWN = 10;
/**
 * get_blast_radius output limits: changed symbols and downstream groups. Callers per
 * group are not capped here: the server already caps them at `max_callers` (its
 * MAX_CALLERS_PER_SYMBOL), and formatBlast keeps exactly that, so the map matches the UI.
 */
export const MAX_BLAST_SYMBOLS = 30;
export const MAX_BLAST_GROUPS = 20;
/** Endpoints and crons kept per downstream group, and the length of each. */
export const MAX_BLAST_FACTS = 50;
export const MAX_BLAST_FACT_LEN = 120;

export const POLL_INTERVAL_MS = 2_000;
export const WAIT_DEADLINE_MS = 90_000;
export const RETRY_AFTER_S = 30;
export const HTTP_TIMEOUT_MS = 30_000;
/** One get_blast_radius call: resolvers, warm-up and the blast request. */
export const BLAST_BUDGET_MS = 60_000;
export const WARMUP_TIMEOUT_MS = 15_000;
/** Floor for the requests made after the review started, so the last poll can still answer. */
export const MIN_POLL_TIMEOUT_MS = 2_000;

export function truncate(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}
