import type { ConventionsState, ConventionStatus } from '@devdigest/shared';
import { MAX_CONVENTIONS, MAX_FILE, MAX_RULE, truncate } from './constants.js';
import type { DevDigestApi } from '../api/port.js';
import { ToolFailure, resolveRepo } from './resolve.js';

export interface ConventionView {
  rule: string;
  status: ConventionStatus;
  file: string;
  start_line: number;
  end_line: number;
}

export interface ConventionsView {
  scanned_at: string | null;
  commit_sha: string | null;
  counts: { accepted: number; pending: number; rejected: number };
  conventions: ConventionView[];
}

/** Accepted first, then pending (rejected only counted), at most MAX_CONVENTIONS; no snippets. */
export function formatConventions(state: ConventionsState): ConventionsView {
  if (state.scan === null && state.candidates.length === 0) {
    throw new ToolFailure(
      'No conventions have been extracted for this repository yet',
      [],
      'open the repository in DevDigest and run Extract on the Conventions page, then retry',
    );
  }
  const counts = { accepted: 0, pending: 0, rejected: 0 };
  for (const c of state.candidates) counts[c.status]++;

  const toView = (c: ConventionsState['candidates'][number]): ConventionView => ({
    rule: truncate(c.rule, MAX_RULE),
    status: c.status,
    file: truncate(c.evidence_path, MAX_FILE),
    start_line: c.evidence_start_line,
    end_line: c.evidence_end_line,
  });
  const accepted = state.candidates.filter((c) => c.status === 'accepted').map(toView);
  const pending = state.candidates.filter((c) => c.status === 'pending').map(toView);

  return {
    scanned_at: state.scan?.finished_at ?? null,
    commit_sha: state.scan?.commit_sha ?? state.candidates[0]?.commit_sha ?? null,
    counts,
    conventions: [...accepted, ...pending].slice(0, MAX_CONVENTIONS),
  };
}

/** repo → its conventions, formatted. */
export async function readConventions(api: DevDigestApi, repoInput: string): Promise<ConventionsView> {
  const repo = await resolveRepo(api, repoInput);
  return formatConventions(await api.getConventions(repo.id));
}
