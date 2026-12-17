import {
  CiResultFile,
  type ArchiveReader,
  type CiResultItem,
  type CiRunReason,
  type CiRunStatus,
  type Verdict,
  type WorkflowRun,
} from '@devdigest/shared';
import { RESULT_FILE, RESULT_MAX_BYTES, WORKFLOW_PATH } from './constants.js';

/**
 * Pure rules of the refresh (AC-15, AC-16, AC-17): which workflow runs count,
 * which need a read, which result file is accepted, and the rows they make.
 * No I/O: a workflow run and its result file are written by anyone with write
 * access (U-3), so every rule here assumes a forged input.
 */

const INT4_MIN = -2_147_483_648;
const INT4_MAX = 2_147_483_647;

/** What the last refresh stored for a workflow run. */
export interface StoredWorkflowRun {
  attempt: number;
  finished: boolean;
}

/** The workflow run is ours: the workflow file, event `pull_request`, no fork (AC-16, rule 1). */
export function isOwnRun(run: WorkflowRun, repoFullName: string): boolean {
  if (run.event !== 'pull_request' || run.path !== WORKFLOW_PATH) return false;
  if (run.headRepo === null) return false;
  const repo = repoFullName.toLowerCase();
  return run.repo.toLowerCase() === repo && run.headRepo.toLowerCase() === repo;
}

/**
 * S4/S5: `skip` (nothing new), `running` (store an unfinished run), `read` (a
 * finished run to read). Only a new run, a newly finished one or a higher attempt goes on.
 */
export function nextStep(
  stored: StoredWorkflowRun | undefined,
  run: WorkflowRun,
): 'skip' | 'running' | 'read' {
  const fresh = run.finished ? 'read' : 'running';
  if (!stored || run.attempt > stored.attempt) return fresh;
  if (run.attempt < stored.attempt) return 'skip';
  return !stored.finished && run.finished ? 'read' : 'skip';
}

const hasNul = (text: string): boolean => text.includes('\u0000');
const fitsInt4 = (n: number | null): boolean => n === null || (n >= INT4_MIN && n <= INT4_MAX);

/** Postgres cannot store the value: one forged file would fail every refresh. */
function isStorable(item: CiResultItem): boolean {
  const ints = [
    item.agent_version,
    item.findings_count,
    item.critical,
    item.warning,
    item.suggestion,
    item.duration_ms,
    item.pr_number,
  ];
  if (!ints.every(fitsInt4)) return false;
  if (item.cost_usd !== null && !Number.isFinite(item.cost_usd)) return false;
  return ![item.slug, item.agent, item.model ?? '', item.runner_version].some(hasNul);
}

/**
 * The items of an accepted result file, or null (AC-16): one entry
 * `devdigest-result.json` of at most 256 KB, packed and unpacked, matching C-2;
 * every `commit_sha` is the head commit of the run; every `pr_number` is a PR
 * GitHub names for that commit (none named: not checked); no slug twice.
 */
export function parseResult(
  archive: ArchiveReader,
  bytes: Uint8Array,
  run: WorkflowRun,
): CiResultItem[] | null {
  try {
    if (bytes.length > RESULT_MAX_BYTES) return null;
    const entries = archive.entries(bytes);
    if (entries.length !== 1 || entries[0]?.path !== RESULT_FILE) return null;
    const read = archive.read(bytes, RESULT_FILE, RESULT_MAX_BYTES);
    if (!read.ok) return null;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(read.bytes);
    const parsed = CiResultFile.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    const items = parsed.data;

    if (items.some((i) => i.commit_sha !== run.headSha)) return null;

    // Other PRs GitHub names (by branch) are not compared.
    const named = run.pullRequests.filter((p) => p.headSha === run.headSha).map((p) => p.number);
    if (named.length > 0 && items.some((i) => !named.includes(i.pr_number))) return null;

    if (new Set(items.map((i) => i.slug)).size !== items.length) return null;
    if (!items.every(isStorable)) return null;
    return items;
  } catch {
    return null;
  }
}

/** A row to store, before the installation and the agent run are known. */
export interface OutcomeRow {
  /** Null for a row of a whole workflow run. */
  slug: string | null;
  agent: string | null;
  prNumber: number | null;
  status: CiRunStatus;
  reason: CiRunReason | null;
  verdict: Verdict | null;
  findingsCount: number | null;
  costUsd: number | null;
  durationMs: number | null;
  model: string | null;
  agentVersion: number | null;
  runnerVersion: string | null;
  commitSha: string;
}

/** The PR of a whole-run row: the named one with the run's commit, else the only named one. */
function wholeRunPr(run: WorkflowRun): number | null {
  const same = run.pullRequests.find((p) => p.headSha === run.headSha);
  if (same) return same.number;
  return run.pullRequests.length === 1 ? (run.pullRequests[0]?.number ?? null) : null;
}

function wholeRunRow(
  run: WorkflowRun,
  status: CiRunStatus,
  reason: CiRunReason | null,
): OutcomeRow {
  return {
    slug: null,
    agent: null,
    prNumber: wholeRunPr(run),
    status,
    reason,
    verdict: null,
    findingsCount: null,
    costUsd: null,
    durationMs: null,
    model: null,
    agentVersion: null,
    runnerVersion: null,
    commitSha: run.headSha,
  };
}

/**
 * The rows of one workflow run. `items` is the accepted result file, null when
 * none was accepted; `hadArtifact` = an unexpired artifact existed.
 */
export function toOutcome(
  run: WorkflowRun,
  items: CiResultItem[] | null,
  hadArtifact: boolean,
): OutcomeRow[] {
  if (!run.finished) return [wholeRunRow(run, 'running', null)];
  if (items === null) {
    const reason: CiRunReason = hadArtifact
      ? 'invalid_result'
      : run.conclusion === 'cancelled'
        ? 'cancelled'
        : 'no_result';
    return [wholeRunRow(run, 'failed', reason)];
  }
  if (items.length === 0) return [wholeRunRow(run, 'skipped', null)];
  return items.map((i): OutcomeRow => {
    const done = i.status === 'done';
    return {
      slug: i.slug,
      agent: i.agent,
      prNumber: i.pr_number,
      status: done ? 'succeeded' : 'failed',
      reason: done ? null : 'agent_failed',
      verdict: done ? i.verdict : null,
      findingsCount: done ? i.findings_count : null,
      costUsd: i.cost_usd,
      durationMs: i.duration_ms,
      model: i.model,
      agentVersion: i.agent_version,
      runnerVersion: i.runner_version,
      commitSha: i.commit_sha,
    };
  });
}
