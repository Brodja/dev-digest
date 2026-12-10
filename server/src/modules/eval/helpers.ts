import type {
  EvalRunDetail,
  EvalRunFinding,
  EvalRunRecord,
  EvalRunResult,
  EvalRunSkill,
  ExpectedRange,
  Provider,
  ReviewStrategy,
  SkillSource,
  UnifiedDiff,
} from '@devdigest/shared';
import { AppError } from '../../platform/errors.js';
import { isTrustedSkillSource } from '../../platform/skill-trust.js';
import type { RunScore } from './scoring.js';
import { EVAL_ERROR, MAX_NAME_LENGTH, MAX_PATCH_BYTES, MAX_RANGES } from './constants.js';

/** The case diff: the three header lines of `diff-loader.ts`, then the stored patch. */
export function caseDiff(path: string, patch: string): string {
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, patch].join('\n');
}

/** AC-16: the limit applies to the UTF-8 size of the patch, not the header. */
export function patchTooLarge(patch: string): boolean {
  return Buffer.byteLength(patch, 'utf8') > MAX_PATCH_BYTES;
}

/** AC-13: `must-find-<file>-<start>[-<end>]`, `-2`, `-3`, ... while taken, <= 80 characters. */
export function draftName(
  kind: 'must_find' | 'must_not_flag',
  file: string,
  startLine: number,
  endLine: number,
  taken: ReadonlySet<string>,
): string {
  const prefix = kind === 'must_find' ? 'must-find-' : 'no-';
  const base = (file.split('/').pop() ?? file)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  const lines = endLine > startLine ? `-${startLine}-${endLine}` : `-${startLine}`;
  const build = (suffix: string): string => {
    const room = MAX_NAME_LENGTH - prefix.length - lines.length - suffix.length;
    return `${prefix}${base.slice(0, Math.max(room, 0))}${lines}${suffix}`;
  };
  let name = build('');
  for (let n = 2; taken.has(name); n += 1) name = build(`-${n}`);
  return name;
}

function invalid(message: string): AppError {
  return new AppError(EVAL_ERROR.invalid.code, message, EVAL_ERROR.invalid.status);
}

/** AC-18: trim, then 1-80 code points. */
export function checkName(name: string): string {
  const trimmed = name.trim();
  const length = [...trimmed].length;
  if (length < 1 || length > MAX_NAME_LENGTH) throw invalid(`name: 1 to ${MAX_NAME_LENGTH} characters`);
  return trimmed;
}

export interface RangeInput {
  file: string;
  start_line: number;
  end_line?: number | undefined;
  severity?: 'CRITICAL' | 'WARNING' | 'SUGGESTION' | undefined;
  category?: string | undefined;
  title?: string | undefined;
}

/** New-side line set per file, as in `grounding.ts` `buildLineIndex`. */
function newSideLines(diff: UnifiedDiff): Map<string, Set<number>> {
  const idx = new Map<string, Set<number>>();
  for (const f of diff.files) {
    const set = new Set<number>();
    for (const h of f.hunks) {
      if (h.newLineNumbers && h.newLineNumbers.length > 0) {
        for (const n of h.newLineNumbers) set.add(n);
      } else {
        for (let n = h.newStart; n < h.newStart + Math.max(h.newLines, 1); n++) set.add(n);
      }
    }
    idx.set(f.path, set);
  }
  return idx;
}

/** AC-20: validate ranges against the case diff; a missing `end_line` becomes `start_line`. */
export function checkRanges<R extends RangeInput>(
  ranges: R[],
  diff: UnifiedDiff,
): Array<R & { end_line: number }> {
  if (ranges.length < 1 || ranges.length > MAX_RANGES) {
    throw invalid(`expected_output: 1 to ${MAX_RANGES} ranges`);
  }
  const lines = newSideLines(diff);
  return ranges.map((r, i) => {
    const at = `expected_output[${i}]`;
    const end = r.end_line ?? r.start_line;
    if (r.start_line < 1) throw invalid(`${at}: start_line must be 1 or more`);
    if (end < r.start_line) throw invalid(`${at}: end_line is before start_line`);
    const fileLines = lines.get(r.file);
    if (!fileLines) throw invalid(`${at}: file is not in the case diff`);
    // Walk the file's new-side lines (bounded by the patch), never start..end: a client may send 1e300.
    let overlaps = false;
    for (const n of fileLines) {
      if (n >= r.start_line && n <= end) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) throw invalid(`${at}: lines ${r.start_line}-${end} are outside the diff hunks of ${r.file}`);
    return { ...r, end_line: end };
  });
}

// ============================================================ Runs (plan 015)

export type RunStatus = 'queued' | 'running' | 'done' | 'partial' | 'failed';
export type ResultStatus = 'pending' | 'pass' | 'fail' | 'error';

/** One active skill as recorded in a run (C-11 shows only name and version). */
export interface RunSkillSnapshot {
  name: string;
  version: number;
  description: string;
  body: string;
  trusted: boolean;
}

export interface CaseSnapshot {
  caseId: string;
  caseName: string;
  kind: 'must_find' | 'must_not_flag';
  inputDiff: string;
  inputMeta: { title: string; body: string | null };
  expectedOutput: ExpectedRange[];
}

export interface RunSnapshot {
  agentName: string;
  agentVersion: number;
  provider: Provider;
  model: string;
  systemPrompt: string;
  strategy: ReviewStrategy;
  skills: RunSkillSnapshot[];
  datasetVersion: number;
  casesTotal: number;
  cases: CaseSnapshot[];
}

export interface SnapshotAgent {
  name: string;
  version: number;
  provider: Provider;
  model: string;
  systemPrompt: string;
  strategy: ReviewStrategy;
}

export interface SnapshotSkill {
  name: string;
  version: number;
  description: string;
  body: string;
  source: SkillSource;
}

export interface SnapshotCase {
  id: string;
  name: string;
  kind: 'must_find' | 'must_not_flag';
  inputDiff: string | null;
  inputMeta: unknown;
  expectedOutput: unknown;
}

/** AC-29, AC-30: deep copies, so a later change to the inputs cannot reach the snapshot. */
export function snapshotRun(
  agent: SnapshotAgent,
  skills: readonly SnapshotSkill[],
  cases: readonly SnapshotCase[],
  datasetVersion: number,
): RunSnapshot {
  return structuredClone({
    agentName: agent.name,
    agentVersion: agent.version,
    provider: agent.provider,
    model: agent.model,
    systemPrompt: agent.systemPrompt,
    strategy: agent.strategy,
    skills: skills.map((s) => ({
      name: s.name,
      version: s.version,
      description: s.description,
      body: s.body,
      trusted: isTrustedSkillSource(s.source),
    })),
    datasetVersion,
    casesTotal: cases.length,
    cases: cases.map((c) => ({
      caseId: c.id,
      caseName: c.name,
      kind: c.kind,
      inputDiff: c.inputDiff ?? '',
      inputMeta: (c.inputMeta ?? { title: '', body: null }) as CaseSnapshot['inputMeta'],
      expectedOutput: (c.expectedOutput ?? []) as ExpectedRange[],
    })),
  });
}

/** AC-8: a must_not_flag case expects nothing. */
export function expectedCount(c: Pick<CaseSnapshot, 'kind' | 'expectedOutput'>): number {
  return c.kind === 'must_find' ? c.expectedOutput.length : 0;
}

/** What the runner reads once at the start. */
export interface LoadedRun {
  id: string;
  provider: Provider;
  model: string;
  systemPrompt: string;
  strategy: ReviewStrategy;
  skills: RunSkillSnapshot[];
  results: Array<CaseSnapshot & { position: number; status: ResultStatus }>;
}

export interface CaseResultWrite {
  status: 'pass' | 'fail' | 'error';
  expectedCount: number;
  gotCount: number;
  findings: EvalRunFinding[];
  candidateFindings: number;
  invalidCitations: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
  durationMs: number | null;
  error: string | null;
}

/** Run counters after a case ended (AC-34, AC-38). */
export interface RunProgress {
  casesDone: number;
  casesPassed: number;
  casesFailed: number;
  casesErrored: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
}

export interface RunFinish {
  status: 'done' | 'partial' | 'failed';
  metrics: RunScore | null;
  finishedAt: Date;
  durationMs: number;
}

/** The run columns the mappers read (the repository's `$inferSelect` row fits). */
export interface RunRow {
  id: string;
  agentId: string;
  agentName: string;
  status: RunStatus;
  ranAt: Date;
  finishedAt: Date | null;
  agentVersion: number;
  provider: Provider;
  model: string;
  systemPrompt: string;
  strategy: ReviewStrategy;
  skills: unknown;
  datasetVersion: number;
  casesTotal: number;
  casesDone: number;
  casesPassed: number;
  casesFailed: number;
  casesErrored: number;
  recall: number | null;
  precision: number | null;
  groundingPassRate: number | null;
  mustFindTotal: number;
  mustFindMatched: number;
  truePositives: number;
  falsePositives: number;
  candidateFindings: number;
  invalidCitations: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
  durationMs: number | null;
  error: string | null;
}

/** The result columns the mappers read. */
export interface RunResultRow {
  caseId: string;
  caseName: string;
  kind: 'must_find' | 'must_not_flag';
  status: ResultStatus;
  expectedOutput: unknown;
  expectedCount: number;
  gotCount: number;
  findings: unknown;
  candidateFindings: number;
  invalidCitations: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
  durationMs: number | null;
  error: string | null;
}

/** C-8 */
export function toRunRecord(r: RunRow): EvalRunRecord {
  return {
    id: r.id,
    agent_id: r.agentId,
    agent_name: r.agentName,
    status: r.status,
    ran_at: r.ranAt.toISOString(),
    finished_at: r.finishedAt ? r.finishedAt.toISOString() : null,
    agent_version: r.agentVersion,
    provider: r.provider,
    model: r.model,
    dataset_version: r.datasetVersion,
    cases_total: r.casesTotal,
    cases_done: r.casesDone,
    cases_passed: r.casesPassed,
    cases_failed: r.casesFailed,
    cases_errored: r.casesErrored,
    recall: r.recall,
    precision: r.precision,
    grounding_pass_rate: r.groundingPassRate,
    must_find_total: r.mustFindTotal,
    must_find_matched: r.mustFindMatched,
    true_positives: r.truePositives,
    false_positives: r.falsePositives,
    candidate_findings: r.candidateFindings,
    invalid_citations: r.invalidCitations,
    tokens_in: r.tokensIn,
    tokens_out: r.tokensOut,
    cost_usd: r.costUsd,
    duration_ms: r.durationMs,
    error: r.error,
  };
}

/** C-11: the recorded skills show only name and version. */
export function toRunSkills(skills: unknown): EvalRunSkill[] {
  return (skills as RunSkillSnapshot[]).map((s) => ({ name: s.name, version: s.version }));
}

/** C-12: a pending result has got 0, no findings and no duration. */
export function toRunResult(r: RunResultRow): EvalRunResult {
  const pending = r.status === 'pending';
  return {
    case_id: r.caseId,
    case_name: r.caseName,
    kind: r.kind,
    status: r.status,
    expected_output: r.expectedOutput as ExpectedRange[],
    expected_count: r.expectedCount,
    got_count: pending ? 0 : r.gotCount,
    findings: pending ? [] : (r.findings as EvalRunFinding[]),
    candidate_findings: r.candidateFindings,
    invalid_citations: r.invalidCitations,
    tokens_in: r.tokensIn,
    tokens_out: r.tokensOut,
    cost_usd: r.costUsd,
    duration_ms: pending ? null : r.durationMs,
    error: r.error,
  };
}

/** C-10 */
export function toRunDetail(run: RunRow, results: RunResultRow[]): EvalRunDetail {
  return {
    ...toRunRecord(run),
    system_prompt: run.systemPrompt,
    strategy: run.strategy,
    skills: toRunSkills(run.skills),
    results: results.map(toRunResult),
  };
}
