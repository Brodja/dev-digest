import type { EvalRunFinding, LLMProvider, Provider, UnifiedDiff } from '@devdigest/shared';
import { reviewPullRequest, type SkillBlock } from '@devdigest/reviewer-core';
import { TimeoutError, withTimeout } from '../../platform/resilience.js';
import { CASE_TIMEOUT_MESSAGE, EVAL_TASK_LINE, STORE_ERROR_MESSAGE } from './constants.js';
import {
  expectedCount,
  type CaseResultWrite,
  type LoadedRun,
  type RunFinish,
  type RunProgress,
} from './helpers.js';
import { scoreCase, scoreRun, type CaseOutcome } from './scoring.js';

/** The runner's storage port. The eval repository implements it; the snapshot unit test fakes it. */
export interface EvalRunStore {
  load(runId: string): Promise<LoadedRun | undefined>;
  markRunning(runId: string): Promise<void>;
  saveCaseResult(runId: string, position: number, result: CaseResultWrite, progress: RunProgress): Promise<void>;
  finishRun(runId: string, fin: RunFinish): Promise<void>;
  /** A queued or running run becomes `failed` with `message`; its pending results become `error`. */
  failRun(runId: string, message: string): Promise<void>;
}

export interface RunnerDeps {
  store: EvalRunStore;
  /** Resolved per case, so a key removed during a run gives a case error (AC-43). */
  llm: (provider: Provider) => Promise<LLMProvider>;
  parseDiff: (raw: string) => UnifiedDiff;
  caseTimeoutMs: number;
  /** Receives a store error; `execute` never rejects. */
  onError?: (message: string, err: unknown) => void;
}

/**
 * Executes one eval run from its recorded snapshot (AC-30...AC-35, AC-43, AC-44).
 * One engine call per case, in snapshot order (NFR-1). It reads no agent, case or skill row.
 */
export class EvalRunner {
  constructor(private readonly deps: RunnerDeps) {}

  async execute(runId: string): Promise<void> {
    try {
      await this.run(runId);
    } catch (err) {
      this.deps.onError?.(`eval run ${runId} stopped: store error`, err);
      // Best effort: without this the run stays queued/running until the next restart, so the
      // agent answers 409 eval_run_in_progress and the UI keeps polling.
      try {
        await this.deps.store.failRun(runId, STORE_ERROR_MESSAGE);
      } catch (failErr) {
        this.deps.onError?.(`eval run ${runId}: could not mark it failed`, failErr);
      }
    }
  }

  private async run(runId: string): Promise<void> {
    const { store } = this.deps;
    const run = await store.load(runId);
    if (!run) return;

    const skills: SkillBlock[] = run.skills.map((s) => ({
      name: s.name,
      description: s.description,
      body: s.body,
      trusted: s.trusted,
    }));
    const progress: RunProgress = {
      casesDone: 0,
      casesPassed: 0,
      casesFailed: 0,
      casesErrored: 0,
      tokensIn: 0,
      tokensOut: 0,
      costUsd: 0,
    };
    const outcomes: CaseOutcome[] = [];
    let durationMs = 0;
    let started = false;

    for (const c of run.results) {
      if (!started) {
        started = true;
        await store.markRunning(runId);
      }
      const t0 = Date.now();
      let write: CaseResultWrite;
      try {
        const llm = await this.deps.llm(run.provider);
        const diff = this.deps.parseDiff(c.inputDiff);
        const { title, body } = c.inputMeta;
        const { review, dropped, tokensIn, tokensOut, costUsd } = await withTimeout(
          reviewPullRequest({
            systemPrompt: run.systemPrompt,
            model: run.model,
            strategy: run.strategy,
            ...(skills.length > 0 ? { skills } : {}),
            diff,
            llm,
            prDescription: body ? `${title}\n${body}` : title,
            task: EVAL_TASK_LINE,
          }),
          this.deps.caseTimeoutMs,
        );
        const score = scoreCase({
          kind: c.kind,
          ranges: c.expectedOutput,
          kept: review.findings,
          dropped: dropped.length,
        });
        const findings: EvalRunFinding[] = review.findings.map((f, i) => ({
          file: f.file,
          start_line: f.start_line,
          end_line: f.end_line,
          severity: f.severity,
          category: f.category,
          title: f.title,
          match: score.labels[i] ?? 'none',
        }));
        const took = Date.now() - t0;
        write = {
          status: score.status,
          expectedCount: score.expected_count,
          gotCount: score.got_count,
          findings,
          candidateFindings: score.candidate_findings,
          invalidCitations: score.invalid_citations,
          tokensIn,
          tokensOut,
          costUsd,
          durationMs: took,
          error: null,
        };
        const { labels: _labels, status: _status, ...counts } = score;
        outcomes.push({ status: score.status, ...counts });
        durationMs += took;
        progress.tokensIn += tokensIn;
        progress.tokensOut += tokensOut;
        progress.costUsd = progress.costUsd === null || costUsd === null ? null : progress.costUsd + costUsd;
      } catch (err) {
        // A provider error, an invalid answer, a removed key or a timeout: this case only (AC-43, AC-44).
        write = {
          status: 'error',
          expectedCount: expectedCount(c),
          gotCount: 0,
          findings: [],
          candidateFindings: 0,
          invalidCitations: 0,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: null,
          durationMs: null,
          error: err instanceof TimeoutError ? CASE_TIMEOUT_MESSAGE : errorMessage(err),
        };
        outcomes.push({ status: 'error' });
      }
      progress.casesDone += 1;
      if (write.status === 'pass') progress.casesPassed += 1;
      else if (write.status === 'fail') progress.casesFailed += 1;
      else progress.casesErrored += 1;
      await store.saveCaseResult(runId, c.position, write, { ...progress });
    }

    const completed = progress.casesPassed + progress.casesFailed;
    const status = progress.casesErrored === 0 ? 'done' : completed > 0 ? 'partial' : 'failed';
    await store.finishRun(runId, {
      status,
      metrics: status === 'failed' ? null : scoreRun(outcomes),
      finishedAt: new Date(),
      durationMs,
    });
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : String(err);
}
