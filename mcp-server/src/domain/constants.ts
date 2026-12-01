import type { Severity } from '@devdigest/shared';

export const SEVERITIES: readonly Severity[] = ['CRITICAL', 'WARNING', 'SUGGESTION'];

export const MAX_RATIONALE = 200;
export const MAX_TITLE = 150;
export const MAX_FILE = 200;
export const MAX_DESCRIPTION = 100;
export const MAX_RULE = 200;
export const MAX_CONVENTIONS = 30;
export const MAX_VALID_SHOWN = 10;

export const POLL_INTERVAL_MS = 2_000;
export const WAIT_DEADLINE_MS = 90_000;
export const RETRY_AFTER_S = 30;
export const HTTP_TIMEOUT_MS = 30_000;
export const WARMUP_TIMEOUT_MS = 15_000;
/** Floor for the requests made after the review started, so the last poll can still answer. */
export const MIN_POLL_TIMEOUT_MS = 2_000;

export function truncate(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}
