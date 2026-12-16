import { AppError } from '../../platform/errors.js';
import { TimeoutError } from '../../platform/resilience.js';

export type ExportStep = 'read' | 'commit' | 'pr' | 'runs';

/** AC-13: the permission of the failed step, for a fine-grained and for a classic token. */
const PERMISSION = {
  read: { fine: 'Contents: read', classic: 'repo' },
  pr: { fine: 'Pull requests: write', classic: 'repo' },
  runs: { fine: 'Actions: read', classic: 'repo' },
} as const;

function statusOf(err: unknown): number | null {
  const status =
    (err as { status?: unknown })?.status ??
    (err as { statusCode?: unknown })?.statusCode ??
    (err as { response?: { status?: unknown } })?.response?.status;
  return typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
    ? status
    : null;
}

function headerOf(err: unknown, name: string): string | null {
  const headers = (err as { response?: { headers?: Record<string, unknown> } })?.response?.headers;
  const value = headers?.[name];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : '';
}

function isRateLimit(err: unknown, status: number): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  return (
    headerOf(err, 'x-ratelimit-remaining') === '0' ||
    headerOf(err, 'retry-after') !== null ||
    /rate limit/i.test(messageOf(err))
  );
}

function unavailable(reason: string): AppError {
  return new AppError('github_unavailable', `GitHub is unavailable: ${reason}`, 502);
}

function permissionMissing(step: ExportStep, err: unknown): AppError {
  let fine: string;
  let classic: string;
  if (step === 'commit') {
    // Only the choice depends on GitHub's text; the text itself is never sent on.
    if (/workflow/i.test(messageOf(err))) {
      fine = 'Workflows: write';
      classic = 'workflow';
    } else {
      fine = 'Contents: write and Workflows: write';
      classic = 'repo and workflow';
    }
  } else {
    ({ fine, classic } = PERMISSION[step]);
  }
  return new AppError(
    'github_permission_missing',
    `The GitHub token lacks a permission. Fine-grained token: ${fine}. Classic token: ${classic}.`,
    403,
  );
}

/**
 * AC-13 — map an error of one GitHub step to an `AppError` with a fixed text and
 * no `details`. GitHub's own text is never forwarded: it can quote the token.
 */
export function toExportError(step: ExportStep, err: unknown): AppError {
  if (err instanceof TimeoutError || (err as { name?: unknown })?.name === 'TimeoutError') {
    return unavailable('timeout');
  }
  const status = statusOf(err);
  if (status === null) return unavailable('network error');
  // Octokit turns a network error into status 500 with a `cause` and no `response`.
  if (
    status === 500 &&
    (err as { cause?: unknown })?.cause !== undefined &&
    (err as { response?: unknown })?.response === undefined
  ) {
    return unavailable('network error');
  }
  if (status === 401) {
    return new AppError('github_token_missing', 'The GitHub token is invalid or expired', 409);
  }
  if (isRateLimit(err, status)) return unavailable('rate limit');
  if (status === 403 || status === 404) return permissionMissing(step, err);
  return unavailable(`GitHub answered ${status}`);
}
