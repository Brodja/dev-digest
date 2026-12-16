import type { Container } from '../../platform/container.js';
import type { PrIntentRecord, Provider, Review, RunTrace, TraceSkill, UnifiedDiff } from '@devdigest/shared';
import {
  reviewPullRequest,
  countBlockers,
  renderSkillBlock,
  renderIntentBlock,
  type IntentBlock,
  type SkillBlock,
} from '@devdigest/reviewer-core';
import { AppError } from '../../platform/errors.js';
import { RunLogger } from '../../platform/run-logger.js';
import { isTrustedSkillSource } from '../../platform/skill-trust.js';
import * as schema from '../../db/schema.js';
import type { AgentRow } from '../../db/rows.js';
import type { ReviewRepository, FindingRow, PullRow, ReviewRow } from './repository.js';
import { inheritedDocs } from '../_shared/context-lists.js';
import { REVIEW_STRATEGY } from './constants.js';
import { taskLine } from './helpers.js';
import { loadDiff, loadLaunchDiff } from './diff-loader.js';
import { buildPromptLog, isPromptLogVerbose } from './prompt-log.js';

/** The documents one run takes from the clone (`container.context.forRun`). */
type ProjectContextRun = Awaited<ReturnType<Container['context']['forRun']>>;

/** Thrown by a run when the user cancels it mid-flight (between map files). */
export class RunCancelledError extends Error {
  constructor() {
    super('Run cancelled');
    this.name = 'RunCancelledError';
  }
}

/** Minimal structured logger (pino-compatible: (obj, msg)) for runtime logs. */
export type Logger = {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
  debug: (obj: unknown, msg?: string) => void;
};

// A reduced "Review per file" — same schema as Review (the model returns a small
// Review per file; we merge findings + take the worst verdict / mean score).
export type RunOutcome = {
  review: ReviewRow;
  findings: FindingRow[];
  grounding: string;
  raw: Review;
  /** USD for the whole run (sum of its LLM calls); null = model has no price. */
  costUsd: number | null;
};

/**
 * Owns the background execution of queued agent runs (extracted from
 * ReviewService; behaviour unchanged). Loads the diff + intent once, then
 * map-reduces each agent, streaming events over the runBus and persisting each
 * review. Per-agent failures are isolated.
 */
export class ReviewRunExecutor {
  constructor(
    private container: Container,
    private repo: ReviewRepository,
    private agents: Container['agentsRepo'],
  ) {}

  /**
   * Background execution of the queued agent runs (NOT awaited by the route).
   * Loads the diff + intent once, then map-reduces each agent, streaming events
   * over the runBus and persisting each review. Per-agent failures are isolated.
   */
  async executeRuns(
    workspaceId: string,
    pullIn: PullRow,
    repo: typeof schema.repos.$inferSelect,
    jobs: { agent: AgentRow; runId: string }[],
    logger?: Logger,
    multiAgent = false,
  ): Promise<void> {
    // The multi-agent loader may return the PR with its fetched description.
    let pull = pullIn;
    // ONE logger fanned out over every queued run: shared pre-work (diff +
    // intent) is streamed into each target agent's Live Log and persisted into
    // each run's trace. Per-agent work below narrows it to a single run.
    const runLog = new RunLogger(
      this.container.runBus,
      jobs.map((j) => j.runId),
      logger,
      { prId: pull.id },
    );

    // Pre-work failure (e.g. diff load) fails EVERY queued run. The error was
    // already emitted via runLog (fanned out → in each run's buffer); here we
    // mark the rows failed and persist the buffered log so it survives a reload.
    const failAll = async (msg: string) => {
      for (const { runId, agent } of jobs) {
        await this.repo
          .completeAgentRun(runId, {
            status: 'failed',
            durationMs: 0,
            tokensIn: 0,
            tokensOut: 0,
            costUsd: null,
            findingsCount: 0,
            grounding: '0/0 passed',
            error: msg,
          })
          .catch(() => undefined);
        await this.repo
          .saveRunTrace(runId, this.traceFromBuffer(runId, pull, agent, '0/0 passed'))
          .catch(() => undefined);
        this.container.runBus.complete(runId);
      }
    };

    let diff: UnifiedDiff;
    try {
      if (multiAgent) {
        // Multi-agent launch: when neither the clone nor the stored files give a
        // changed file, fetch the files and description from GitHub (AC-6).
        const loaded = await runLog.step(
          'Loading PR diff',
          () => loadLaunchDiff(this.container, this.repo, workspaceId, pull, repo),
          { kind: 'tool' },
        );
        diff = loaded.diff;
        pull = loaded.pull;
      } else {
        diff = await runLog.step('Loading PR diff', () => loadDiff(this.container, this.repo, workspaceId, pull, repo), {
          kind: 'tool',
        });
      }
    } catch (err) {
      runLog.error(`Failed to load PR diff: ${(err as Error).message}`);
      await failAll(`Failed to load PR diff: ${(err as Error).message}`);
      return;
    }
    runLog.info(`Diff ready — ${diff.files.length} changed file(s); starting ${jobs.length} agent run(s)`);

    const intent = await this.resolveIntent(workspaceId, pull.id, jobs[0]?.runId, runLog, logger);

    // Every agent starts at once; each job catches its own errors, so one
    // failure or cancel never stops the others. diff, pull and intent are read-only.
    const launchPull = pull;
    await Promise.all(
      jobs.map((job) => this.runJob(workspaceId, launchPull, repo, diff, job, runLog, intent, logger)),
    );
  }

  /** One agent's run inside a launch. Never throws: the outcome is logged. */
  private async runJob(
    workspaceId: string,
    pull: PullRow,
    repo: typeof schema.repos.$inferSelect,
    diff: UnifiedDiff,
    { agent, runId }: { agent: AgentRow; runId: string },
    runLog: RunLogger,
    intent: PrIntentRecord | null,
    logger?: Logger,
  ): Promise<void> {
    const agentStart = Date.now();
    logger?.info(
      { runId, agent: agent.name, provider: agent.provider, model: agent.model, prId: pull.id },
      `review: agent "${agent.name}" started (${agent.provider}/${agent.model})`,
    );
    try {
      const outcome = await this.runOneAgent(workspaceId, pull, repo, diff, agent, runId, runLog, intent, logger);
      logger?.info(
        {
          runId,
          agent: agent.name,
          findings: outcome.findings.length,
          grounding: outcome.grounding,
          costUsd: outcome.costUsd,
          durationMs: Date.now() - agentStart,
        },
        `review: agent "${agent.name}" done — ${outcome.findings.length} finding(s)`,
      );
    } catch (err) {
      // runOneAgent already persisted the failure/cancel (status + error +
      // trace) and completed the bus; here we only log at the run level.
      const cancelled = err instanceof RunCancelledError;
      logger?.[cancelled ? 'info' : 'error'](
        { runId, agent: agent.name, err: (err as Error).message, durationMs: Date.now() - agentStart },
        `review: agent "${agent.name}" ${cancelled ? 'cancelled' : 'failed'}`,
      );
    }
  }

  /** Execute a single agent's review against a PR, streaming progress. */
  private async runOneAgent(
    workspaceId: string,
    pull: PullRow,
    repo: typeof schema.repos.$inferSelect,
    diff: UnifiedDiff,
    agent: AgentRow,
    runId: string,
    parentLog: RunLogger,
    intentRecord: PrIntentRecord | null,
    logger?: Logger,
  ): Promise<RunOutcome> {
    const start = Date.now();
    // Narrow the fanned-out pre-work logger to THIS run; the shared diff/intent
    // events are already in this run's buffer, so the persisted trace below
    // (built from the buffer) includes them too.
    const runLog = parentLog.forRun(runId, { agent: agent.name });

    runLog.info(`Starting review with agent "${agent.name}" (${agent.provider}/${agent.model})`);

    try {
      // Resolve the agent's LLM provider. (container.llm throws if the provider
      // key is missing — caught below and persisted as a failed run.)
      const llm = await runLog.step(
        `Resolving ${agent.provider} provider`,
        () => this.container.llm(agent.provider as Provider),
        { kind: 'tool' },
      );

      // Per-agent repo-intel toggle (Agent editor). When an agent opts out we
      // skip all enrichment entirely so its prompt is identical to the
      // repo-intel-off baseline — independent of the global REPO_INTEL_ENABLED
      // flag, which still gates the facade internally.
      const repoIntelOn = agent.repoIntel !== false;
      if (!repoIntelOn) runLog.info('Repo intel disabled for this agent — skipping context enrichment');

      // T1.3 — callers-in-prompt. Best-effort: when repo-intel is off the facade
      // returns []; we omit the section and behavior is identical to the
      // pre-T1.3 prompt (acceptance #10).
      const callersDigest = repoIntelOn
        ? await this.buildCallersDigest(pull.repoId, diff, runLog)
        : undefined;

      // T3 — repo skeleton + "changed files are top-5%" framing. Both best-
      // effort: when repo-intel is off / unindexed the facade degrades and the
      // prompt is identical to the pre-T3 shape.
      const repoMap = repoIntelOn ? await this.buildRepoMapDigest(pull.repoId, runLog) : undefined;
      const rankNote = repoIntelOn ? await this.buildRankNote(pull.repoId, diff, runLog) : '';

      const task = taskLine(pull) + rankNote;

      // Skills (server/specs/002-skills.md): the agent's ACTIVE skills (link +
      // skill enabled) in link order. Inside the try, so a DB error fails the
      // run like any other step. No skills → no section, prompt unchanged.
      const skills = await this.loadSkills(agent.id, workspaceId, runLog);

      // Project Context (specs/2026-12-03-project-context.md): the agent's attached
      // documents, read from the clone ONCE here, before the engine — a list saved
      // during the run applies from the next run (AC-37). Inside the try, so a failed
      // list read fails the run like a failed skill load (AC-46). No list → no
      // section and no rule, the prompt is unchanged.
      const projectContext = await this.loadProjectContext(agent.id, workspaceId, repo.clonePath, runLog);

      // PR intent (server/specs plan 002): fetched once per batch by executeRuns;
      // here only mapped to the prompt block and counted. None → prompt unchanged.
      const intentBlock: IntentBlock | undefined = intentRecord
        ? {
            summary: intentRecord.intent,
            inScope: intentRecord.in_scope,
            outOfScope: intentRecord.out_of_scope,
            confidence: intentRecord.confidence,
            missingContext: intentRecord.missing_context,
          }
        : undefined;
      const intentTokens =
        intentRecord && intentBlock
          ? this.container.tokenizer.count(renderIntentBlock(intentBlock))
          : null;

      // ---- Engine: assemble → single-pass → grounding -----------------------
      // The pure review pipeline lives in @devdigest/reviewer-core (shared with
      // the CI runner). The service owns only I/O: repo-intel context resolution
      // above, and persistence + observability below.
      const outcome = await reviewPullRequest({
        systemPrompt: agent.systemPrompt,
        model: agent.model,
        diff,
        llm,
        // Per-agent review strategy (configured in the Agent editor); falls back
        // to the studio default. single-pass = whole diff in one call.
        strategy: agent.strategy ?? REVIEW_STRATEGY,
        // T1.3 — pass the callers digest only when we built one. assemblePrompt
        // omits the section when this is empty/undefined.
        ...(callersDigest ? { callers: callersDigest } : {}),
        // T3 — repo skeleton, same omit-when-empty contract.
        ...(repoMap ? { repoMap } : {}),
        // PR author's description/body — untrusted; assemblePrompt wraps +
        // truncates it. Omitted when the PR has no body.
        ...(pull.body ? { prDescription: pull.body } : {}),
        // Active skills — untrusted (imported) ones are wrapped by assemblePrompt.
        ...(skills.blocks.length > 0 ? { skills: skills.blocks } : {}),
        // PR intent — omitted when none, so the prompt stays byte-identical.
        ...(intentBlock ? { intent: intentBlock } : {}),
        // Project-context documents — each its own untrusted block; omitted when
        // none was sent, so the messages stay byte-identical.
        ...(projectContext.docs.length > 0 ? { specs: projectContext.docs } : {}),
        task,
        sessionId: `${repo.owner}/${repo.name}#${pull.number}:${agent.name}`,
        onEvent: (e) => runLog.event(e.kind, e.msg, e.data),
        checkCancelled: () => {
          if (this.container.runBus.isCancelled(runId)) throw new RunCancelledError();
        },
      });
      const { tokensIn, tokensOut, costUsd, grounding } = outcome;

      // One metadata-only `review.prompt` record per agent run, through the pino
      // logger (not the user-visible Live Log). Sizes and exact tokens, never text.
      const tokenizer = this.container.tokenizer;
      // Tokens of the whole `## Project context` block as sent; null when none was.
      const specsTokens = outcome.assembly.specs ? tokenizer.count(outcome.assembly.specs) : null;
      const hasContextList = projectContext.read.length + projectContext.skipped.length > 0;
      logger?.info(
        buildPromptLog({
          runId,
          prId: pull.id,
          agent: { name: agent.name, provider: agent.provider, model: agent.model },
          assembly: outcome.assembly,
          diff,
          skills: skills.trace,
          ...(hasContextList
            ? {
                projectContext: {
                  sent: projectContext.read.length,
                  skipped: projectContext.skipped.length,
                  tokens: specsTokens ?? 0,
                },
              }
            : {}),
          mode: outcome.mode,
          countTokens: (text) => tokenizer.count(text),
          verbose: isPromptLogVerbose(this.container.config.nodeEnv, this.container.config.promptLogVerbose),
        }),
        'review.prompt',
      );

      const keptFindings = outcome.review.findings;

      const durationMs = Date.now() - start;

      // Deterministic blocker count (severity ≥ the agent's gate) — the signal
      // the timeline colors on, NOT the model's self-reported verdict.
      const blockers = countBlockers(keptFindings, agent.ciFailOn);

      // ---- Persist: run -> done, review + findings, ONE transaction ---------
      // The run row decides (AC-5): after a cancel nothing is stored.
      const finished = await this.repo.finishAgentRun(runId, {
        review: {
          workspaceId,
          prId: pull.id,
          agentId: agent.id,
          runId,
          kind: 'review',
          verdict: outcome.review.verdict,
          summary: outcome.review.summary,
          score: outcome.review.score,
          model: agent.model,
        },
        findings: keptFindings,
        run: {
          durationMs,
          tokensIn,
          tokensOut,
          costUsd,
          findingsCount: keptFindings.length,
          grounding,
          score: outcome.review.score,
          blockers,
        },
      });
      if (!finished) throw new RunCancelledError();
      const { review, findings: findingRows } = finished;
      runLog.result(`Persisted review ${review.id} with ${findingRows.length} finding(s)`);

      // Mark the commit this review ran against so the PR list can tell
      // reviewed / needs-review (head moved) / stale apart.
      await this.repo.markReviewed(pull.id, pull.headSha);

      // Run cost at FULL precision — the UI badge tooltip shows the same raw
      // number, so the two can be compared exactly. Logged before the trace is
      // built so it lands in the persisted log too.
      runLog.result(
        costUsd != null
          ? `Cost: $${costUsd} (${tokensIn}→${tokensOut} tokens)`
          : `Cost: unknown (no price for ${agent.model})`,
      );

      // ---- Observability: ONE run_traces document (agent_runs done above) ----
      const trace: RunTrace = {
        config: {
          agent: agent.name,
          version: String(agent.version),
          provider: agent.provider,
          model: agent.model,
          pr: pull.number,
          source: 'local',
          skills: skills.trace.length > 0 ? skills.trace : null,
          intent:
            intentRecord && intentTokens != null
              ? {
                  confidence: intentRecord.confidence,
                  provider: intentRecord.provider,
                  model: intentRecord.model,
                  tokens: intentTokens,
                  stale: intentRecord.stale,
                }
              : null,
        },
        stats: {
          duration_ms: durationMs,
          tokens_in: tokensIn,
          tokens_out: tokensOut,
          cost_usd: costUsd,
          findings: findingRows.length,
          grounding,
        },
        prompt_assembly: {
          ...outcome.assembly,
          skills_tokens: skills.tokens,
          intent_tokens: intentTokens,
          specs_tokens: specsTokens,
        },
        tool_calls: outcome.chunks.map((c) => ({
          tool: 'review_file',
          args: c.label,
          meta: outcome.mode,
          ms: Math.round(durationMs / Math.max(outcome.chunks.length, 1)),
        })),
        raw_output: outcome.raw,
        memory_pulled: [],
        specs_read: projectContext.read,
        specs_skipped: projectContext.skipped,
        // Persisted log = the run's FULL event buffer (incl. shared pre-work:
        // diff load + intent), not just events recorded inside this method.
        log: runLog.logFor(runId),
      };
      runLog.info('Run complete; trace persisted');
      await this.repo.saveRunTrace(runId, trace);
      this.container.runBus.complete(runId);

      return { review, findings: findingRows, grounding, raw: outcome.review, costUsd };
    } catch (err) {
      // Failure/cancel: persist status + the error text + the log-so-far so the
      // run (and WHY it failed) is visible on the UI after a reload.
      const cancelled = err instanceof RunCancelledError;
      const status = cancelled ? 'cancelled' : 'failed';
      const msg = cancelled ? 'Cancelled by user' : (err as Error).message;
      runLog.error(cancelled ? 'Run cancelled by user' : `Run failed: ${msg}`);
      await this.repo
        .completeAgentRun(runId, {
          status,
          durationMs: Date.now() - start,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: null,
          findingsCount: 0,
          grounding: '0/0 passed',
          error: msg,
        })
        .catch(() => undefined);
      await this.repo
        .saveRunTrace(runId, this.traceFromBuffer(runId, pull, agent, '0/0 passed', Date.now() - start))
        .catch(() => undefined);
      this.container.runBus.complete(runId);
      throw err;
    }
  }

  /**
   * Get-or-compute the PR intent ONCE for the whole batch. Never throws: a
   * failure is a plain info line (not `step`, whose failure is an `error` event
   * the client toasts) and the review continues without intent. Logs carry
   * codes/labels only — no PR text.
   */
  private async resolveIntent(
    workspaceId: string,
    prId: string,
    firstRunId: string | undefined,
    runLog: RunLogger,
    logger?: Logger,
  ): Promise<PrIntentRecord | null> {
    try {
      const { record, computed } = await this.container.intent.forRun(workspaceId, prId, {
        correlationId: `run:${firstRunId ?? prId}`,
        ...(logger ? { log: logger } : {}),
      });
      const model = record.provider && record.model ? `${record.provider}/${record.model}` : 'unknown model';
      const tokens = this.container.tokenizer.count(
        renderIntentBlock({
          summary: record.intent,
          inScope: record.in_scope,
          outOfScope: record.out_of_scope,
          confidence: record.confidence,
          missingContext: record.missing_context,
        }),
      );
      runLog.info(
        `Intent: ${computed ? 'computed' : 'cached'} · ${record.confidence} · ${model} · ${tokens} tokens${record.stale ? ' · stale' : ''}`,
      );
      return record;
    } catch (err) {
      const code = err instanceof AppError ? err.code : 'unknown';
      runLog.info(`Intent unavailable — reviewing without it: ${code}`);
      return null;
    }
  }

  /**
   * Resolve the agent's active skills into prompt blocks + their trace record.
   * Tokens are counted with the server tokenizer on the exact rendered text:
   * per skill (renderSkillBlock) and for the whole block (the same join
   * assemblePrompt puts under `## Skills / rules`). Logs one line only when the
   * agent has at least one active skill.
   */
  private async loadSkills(
    agentId: string,
    workspaceId: string,
    runLog: RunLogger,
  ): Promise<{ blocks: SkillBlock[]; trace: TraceSkill[]; tokens: number | null }> {
    const rows = await this.agents.activeSkillsForAgent(agentId, workspaceId);
    if (rows.length === 0) return { blocks: [], trace: [], tokens: null };

    const tokenizer = this.container.tokenizer;
    const blocks: SkillBlock[] = rows.map((r) => ({
      name: r.name,
      description: r.description,
      body: r.body,
      trusted: isTrustedSkillSource(r.source),
    }));
    const rendered = blocks.map(renderSkillBlock);
    const trace: TraceSkill[] = rows.map((r, i) => ({
      id: r.id,
      name: r.name,
      version: r.version,
      trusted: blocks[i]!.trusted,
      tokens: tokenizer.count(rendered[i]!),
    }));
    const tokens = tokenizer.count(rendered.join('\n\n'));
    runLog.info(`Loaded ${rows.length} skill(s) (${tokens} tokens)`);
    return { blocks, trace, tokens };
  }

  /**
   * Read the agent's attached documents (its list, in order) from the PR repo's clone,
   * apply the token budget, and log ONE line when the list is not empty. An empty list
   * costs no clone read and no log line. The line holds counts only — no path and
   * no document text. A failing list read throws: the caller's catch fails the run (AC-46).
   */
  private async loadProjectContext(
    agentId: string,
    workspaceId: string,
    clonePath: string | null,
    runLog: RunLogger,
  ): Promise<ProjectContextRun> {
    const paths = await this.agents.contextPaths(agentId);
    const links = await this.agents.enabledSkillLinks(agentId);
    const skillDocs = await this.container.skillsRepo.activeContextDocs(
      workspaceId,
      links.map((l) => l.skillId),
    );
    const inherited = inheritedDocs(paths, links, skillDocs);
    if (paths.length === 0 && inherited.length === 0) return { docs: [], read: [], skipped: [] };
    const run = await this.container.context.forRun(clonePath, paths, inherited);
    const tokens = run.read.reduce((n, d) => n + d.tokens, 0);
    runLog.info(`Project context: ${run.read.length} document(s), ${tokens} tokens, ${run.skipped.length} skipped`);
    return run;
  }

  /**
   * Build a compact "Callers of changed symbols" digest for the prompt.
   *
   * Returns `undefined` when nothing should be added (flag off, no callers
   * found, or repo-intel errors) — `reviewPullRequest` omits the section in
   * that case (acceptance #10: flag off → identical prompt).
   *
   * Compact format: one bullet per caller, grouped by file. Trimmed (limit 10
   * rows per `getCallerSignatures` call) so the section stays under ~600
   * tokens even on heavy PRs.
   */
  private async buildCallersDigest(
    repoId: string,
    diff: UnifiedDiff,
    runLog: RunLogger,
  ): Promise<string | undefined> {
    const changedFiles = diff.files.map((f) => f.path);
    if (changedFiles.length === 0) return undefined;
    let rows;
    try {
      rows = await this.container.repoIntel.getCallerSignatures(repoId, changedFiles, 10);
    } catch (err) {
      // Never let an enrichment break the run — surface only as a Live Log info.
      runLog.info(`callers digest: repoIntel failed — ${(err as Error).message}`);
      return undefined;
    }
    if (rows.length === 0) return undefined;

    const byFile = new Map<string, string[]>();
    for (const r of rows) {
      const lines = byFile.get(r.file) ?? [];
      lines.push(`- \`${r.symbol}\` — ${r.signature}`);
      byFile.set(r.file, lines);
    }
    const out: string[] = [];
    for (const [file, lines] of byFile) {
      out.push(`### ${file}`);
      out.push(...lines);
    }
    runLog.info(`callers digest: ${rows.length} caller signature(s) attached`);
    return out.join('\n');
  }

  /**
   * T3 — fetch the cached repo skeleton for the prompt's `## Repo skeleton`
   * slot. Returns `undefined` when repo-intel is off / the repo isn't indexed
   * (the facade degrades), so the prompt stays identical to the pre-T3 shape.
   */
  private async buildRepoMapDigest(
    repoId: string,
    runLog: RunLogger,
  ): Promise<string | undefined> {
    try {
      const map = await this.container.repoIntel.getRepoMap(repoId);
      if (map.degraded || map.text.trim().length === 0) return undefined;
      runLog.info(`repo map: ${map.tokens} token(s) attached (cached=${map.cached})`);
      return map.text;
    } catch (err) {
      runLog.info(`repo map: repoIntel failed — ${(err as Error).message}`);
      return undefined;
    }
  }

  /**
   * T3 — a one-line "N of M changed files are in the top 5% most-depended-on"
   * note appended to the task framing, so the model prioritises hot core files.
   * Empty string when repo-intel is off / no changed file is hot.
   */
  private async buildRankNote(
    repoId: string,
    diff: UnifiedDiff,
    runLog: RunLogger,
  ): Promise<string> {
    const changedFiles = diff.files.map((f) => f.path);
    if (changedFiles.length === 0) return '';
    try {
      const ranks = await this.container.repoIntel.getFileRank(repoId, changedFiles);
      if (ranks.length === 0) return '';
      const hot = ranks.filter((r) => r.percentile >= 95);
      if (hot.length === 0) return '';
      runLog.info(`file rank: ${hot.length}/${changedFiles.length} changed file(s) in top 5%`);
      return `\n\n${hot.length} of ${changedFiles.length} changed file(s) are in the top 5% most-depended-on (high blast risk) — prioritise their correctness.`;
    } catch {
      return '';
    }
  }

  /**
   * A minimal RunTrace whose `log` is the run's full SSE buffer — persisted on
   * failure/cancel (and pre-work failures) so the events (and WHY it failed)
   * survive a reload, not just the in-memory stream.
   */
  private traceFromBuffer(
    runId: string,
    pull: PullRow,
    agent: AgentRow,
    grounding: string,
    durationMs = 0,
  ): RunTrace {
    return {
      config: {
        agent: agent.name,
        version: String(agent.version),
        provider: agent.provider,
        model: agent.model,
        pr: pull.number,
        source: 'local',
      },
      stats: { duration_ms: durationMs, tokens_in: 0, tokens_out: 0, cost_usd: null, findings: 0, grounding },
      prompt_assembly: { system: agent.systemPrompt, skills: null, memory: null, specs: null, user: '' },
      tool_calls: [],
      raw_output: '',
      memory_pulled: [],
      specs_read: [],
      log: this.container.runBus.buffer(runId).map((e) => ({ t: e.t, kind: e.kind, msg: e.msg })),
    };
  }
}
