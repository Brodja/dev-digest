import type {
  BlastRadius,
  BlastRadiusResponse,
  Dropped,
  FeatureModelChoice,
  FeatureModelId,
  GitHubClient,
  InheritedDoc,
  LLMProvider,
  PrBriefRecord,
  PrBriefStored,
  SmartDiff,
  SpecSkipped,
  StructuredResult,
  Tokenizer,
} from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import type { PrIntentRow, PullRow } from '../../db/rows.js';
import { AppError, ConfigError, NotFoundError } from '../../platform/errors.js';
import { withTimeout } from '../../platform/resilience.js';
import { fitFacts, fitSpecs, messagesTokens, specsSkipped, type SizeOf } from './budget.js';
import { BAD_OUTPUT_MESSAGE, BRIEF_ERR, LLM_MAX_RETRIES, LLM_TIMEOUT_MS } from './constants.js';
import {
  blastCallerLines,
  blastFiles,
  checkOutput,
  hunkRanges,
  issueErrorReason,
  latestReviewLines,
  linkedIssueNumber,
  mergeAnchors,
  missingInputs,
  rangesByPath,
  type IssueMissingReason,
  type ReviewWithFindings,
} from './helpers.js';
import {
  BriefOutput,
  buildBriefMessages,
  describeSections,
  type BriefPromptFile,
  type BriefPromptInput,
  type BriefPromptIssue,
} from './prompt.js';
import { BriefRepository } from './repository.js';

/** The slice of the review repository this service uses (structural; no module import). */
interface BriefReviewRepo {
  getPull(workspaceId: string, prId: string): Promise<PullRow | undefined>;
  getRepo(repoId: string): Promise<{ owner: string; name: string; clonePath: string | null } | undefined>;
  getPrFiles(
    prId: string,
  ): Promise<{ path: string; additions: number; deletions: number; patch: string | null }[]>;
  reviewsForPull(prId: string): Promise<ReviewWithFindings[]>;
  getIntent(prId: string): Promise<PrIntentRow | undefined>;
}

/** What `container.context.forRun` hands back, as far as the brief reads it. */
interface SpecRun {
  docs: { path: string; text: string }[];
  /** One entry per sent document, same order as `docs`; `tokens` is the block as a review sends it. */
  read: { path: string; tokens: number }[];
  skipped: { path: string; reason: SpecSkipped['reason'] }[];
}

/** Minimal pino-compatible logger: (obj, msg). Fastify's `req.log` fits. */
export interface BriefLogger {
  info(obj: Record<string, unknown>, msg: string): void;
}

/**
 * What the service needs. Structural on purpose (as IntentDeps): the composition root
 * passes itself, and this file never imports `Container`.
 */
export interface BriefDeps {
  readonly db: Db;
  readonly reviewRepo: BriefReviewRepo;
  readonly blast: {
    get(workspaceId: string, prId: string, log?: BriefLogger): Promise<BlastRadiusResponse>;
  };
  readonly smartDiff: { get(workspaceId: string, prId: string): Promise<SmartDiff> };
  /** Counts the exact strings of the call (cl100k_base). */
  readonly tokenizer: Tokenizer;
  /**
   * The documents of the enabled agents, and their reading from the clone with the Project
   * Context file rules (`container.context`).
   */
  readonly context: {
    /** Paths attached to every enabled agent and their active skills, each once, in the order of AC-14. */
    pathsOfEnabledAgents(workspaceId: string): Promise<string[]>;
    forRun(
      clonePath: string | null,
      paths: readonly string[],
      inherited?: readonly InheritedDoc[],
      budgetTokens?: number,
    ): Promise<SpecRun>;
  };
  github(): Promise<GitHubClient>;
  llm(id: 'openai' | 'anthropic' | 'openrouter'): Promise<LLMProvider>;
  featureModel(workspaceId: string, id: FeatureModelId): Promise<FeatureModelChoice>;
}

/** The linked issue as read for one generation, or why it was not. */
interface IssueRead {
  issue: BriefPromptIssue | null;
  reason: IssueMissingReason | null;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Why a call failed, for a log line, without its message (a message may quote data such as a
 * query or file text): the AppError code, else a system or driver code, else the error class.
 */
function failureReason(err: unknown): string {
  if (err instanceof AppError) return err.code;
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' && code !== '' ? code : err.name;
  }
  return typeof err;
}

/** The brief's blast radius is the three stored fields, without the response's index details. */
function toBlastRadius(res: BlastRadiusResponse): BlastRadius {
  return { changed_symbols: res.changed_symbols, downstream: res.downstream, summary: res.summary };
}

/**
 * PR brief (plan 010): one `risk_brief` model call over stored facts, the answer checked
 * against the PR's files, the result cached per PR with its head SHA. Nothing is
 * stored unless every step succeeded.
 */
export class BriefService {
  /** Whole-call limit in ms (AC-28); public so a test can shorten it. */
  timeoutMs = LLM_TIMEOUT_MS;

  private repo: BriefRepository;
  private inFlight = new Map<string, Promise<PrBriefRecord>>();

  constructor(private deps: BriefDeps) {
    this.repo = new BriefRepository(deps.db);
  }

  /** The stored brief with `stale`; never calls the model (AC-1, AC-2, AC-7). */
  async get(workspaceId: string, prId: string): Promise<PrBriefRecord> {
    const pull = await this.requirePull(workspaceId, prId);
    const stored = await this.repo.get(prId);
    if (!stored) {
      throw new AppError(BRIEF_ERR.notGenerated, 'No brief has been generated for this pull request yet', 404);
    }
    return { ...stored, stale: pull.headSha !== stored.head_sha };
  }

  /** Generate and store a brief, or join the generation already running for the PR (AC-8). */
  async generate(workspaceId: string, prId: string, log?: BriefLogger): Promise<PrBriefRecord> {
    const pull = await this.requirePull(workspaceId, prId);
    const key = `${workspaceId}:${prId}`;
    const running = this.inFlight.get(key);
    if (running) return running;
    // Removed whether the run succeeded or not: a failed or timed-out run is never reused.
    const p = this.run(workspaceId, pull, log).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, p);
    return p;
  }

  private async requirePull(workspaceId: string, prId: string): Promise<PullRow> {
    const pull = await this.deps.reviewRepo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    return pull;
  }

  private async run(workspaceId: string, pull: PullRow, log?: BriefLogger): Promise<PrBriefRecord> {
    const { reviewRepo } = this.deps;
    const prId = pull.id;
    // The head SHA this brief is for is the one read now, before any fact.
    const headSha = pull.headSha;

    // 1. The model first: no key, no facts, no call (AC-27).
    const choice = await this.deps.featureModel(workspaceId, 'risk_brief');
    const llm = await this.llmFor(choice.provider);

    // 2. Facts, all stored: nothing is computed here but the blast radius (AC-12, AC-30).
    const [files, reviews, intentRow, smart, repo] = await Promise.all([
      reviewRepo.getPrFiles(prId),
      reviewRepo.reviewsForPull(prId),
      reviewRepo.getIntent(prId),
      this.deps.smartDiff.get(workspaceId, prId),
      reviewRepo.getRepo(pull.repoId),
    ]);
    if (!repo) throw new NotFoundError('Repository not found');
    // The linked issue (GitHub) and the spec documents (the clone as last synced): each one
    // goes on without its input when it cannot be read (AC-15, AC-29).
    const [issueRead, specs] = await Promise.all([
      this.readIssue(repo, pull.body),
      this.readSpecs(workspaceId, repo.clonePath),
    ]);
    let blastRes: BlastRadiusResponse | null = null;
    try {
      blastRes = await this.deps.blast.get(workspaceId, prId, log);
    } catch (err) {
      // The brief goes on without it and lists `blast` / `failed`; the log keeps only the reason.
      log?.info({ prId, reason: failureReason(err) }, 'brief.blast_failed');
    }
    const blast = blastRes ? toBlastRadius(blastRes) : null;
    const intent = intentRow
      ? { intent: intentRow.intent, in_scope: intentRow.inScope, out_of_scope: intentRow.outOfScope }
      : null;
    const missing = missingInputs({
      intent: intentRow ? { headSha: intentRow.headSha } : null,
      prHeadSha: headSha,
      blast: blastRes ? { degraded: blastRes.degraded, reason: blastRes.reason } : null,
      fileCount: files.length,
      body: pull.body,
      issueReason: issueRead.reason,
      noSpecs: specs.paths.length === 0,
    });

    // 3. The prompt: files in Smart Diff order, `@@` numbers only.
    const patches = new Map(files.map((f) => [f.path, f.patch]));
    const findingLines = latestReviewLines(reviews);
    const promptFiles: BriefPromptFile[] = smart.groups.flatMap((g) =>
      g.files.map((f) => ({
        path: f.path,
        role: g.role,
        additions: f.additions,
        deletions: f.deletions,
        hunks: hunkRanges(patches.get(f.path)),
        findingLines: findingLines.get(f.path) ?? [],
      })),
    );
    const facts: BriefPromptInput = {
      title: pull.title,
      body: pull.body,
      intent,
      blast,
      files: promptFiles,
      totals: {
        files: files.length,
        additions: files.reduce((n, f) => n + f.additions, 0),
        deletions: files.reduce((n, f) => n + f.deletions, 0),
      },
      missing,
      issue: issueRead.issue,
      specs: [],
    };

    // The budget (AC-16, AC-17, NFR-2): every size is a count of the exact strings of the call.
    const count = (text: string): number => this.deps.tokenizer.count(text);
    const sizeOf: SizeOf = (i) => messagesTokens(buildBriefMessages(i), count);
    const shortened = fitFacts(facts, sizeOf);
    // Spec documents get what the facts left, in the order of AC-14; `tokens` is the block as sent (C-5).
    const blockTokens = new Map(specs.run.read.map((r) => [r.path, r.tokens]));
    const fitted = fitSpecs(
      specs.run.docs.map((d) => ({ path: d.path, text: d.text, tokens: blockTokens.get(d.path) ?? 0 })),
      (kept) => sizeOf({ ...shortened, specs: kept }),
    );
    const input: BriefPromptInput = { ...shortened, specs: fitted.kept };
    const messages = buildBriefMessages(input);
    log?.info(
      { prId, sections: describeSections(input, count), total_tokens: messagesTokens(messages, count) },
      'brief.prompt',
    );

    // 4. One model call, re-asked at most once on a bad answer; 60 s for all of it (AC-4, AC-28).
    const started = Date.now();
    let res: StructuredResult<BriefOutput>;
    try {
      res = await withTimeout(
        llm.completeStructured({
          model: choice.model,
          schema: BriefOutput,
          schemaName: 'pr_brief',
          messages,
          timeoutMs: this.timeoutMs,
          maxRetries: LLM_MAX_RETRIES,
        }),
        this.timeoutMs,
      );
    } catch (err) {
      const failure = this.callFailure(err);
      // The call failed: what only the answer would tell is unknown (NFR-3).
      log?.info(
        {
          prId,
          provider: choice.provider,
          model: choice.model,
          ok: false,
          error_code: failure.code,
          attempts: null,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          dropped: null,
          duration_ms: Date.now() - started,
        },
        'brief.generated',
      );
      throw failure;
    }
    const { attempts, tokensIn, tokensOut, costUsd } = res;
    const model = res.model || choice.model;
    const duration = Date.now() - started;
    const generated = (dropped: Dropped | null, errorCode: string | null): void =>
      log?.info(
        {
          prId,
          provider: choice.provider,
          model,
          ok: errorCode === null,
          error_code: errorCode,
          attempts,
          tokens_in: tokensIn,
          tokens_out: tokensOut,
          cost_usd: costUsd,
          dropped,
          duration_ms: duration,
        },
        'brief.generated',
      );

    // 5. Code decides what is kept (AC-20 … AC-26).
    const summary = res.data.summary.trim();
    if (summary === '') {
      generated(null, BRIEF_ERR.badOutput);
      throw new AppError(BRIEF_ERR.badOutput, 'The model returned an empty summary; try again', 502);
    }
    const checked = checkOutput(
      { ...res.data, summary },
      {
        files: rangesByPath(files),
        blastFiles: blastFiles(blast),
        anchors: mergeAnchors(findingLines, blastCallerLines(blast)),
      },
    );
    generated(checked.dropped, null);

    // 6. Stored only now; a failing store propagates (500) and leaves the previous brief.
    const stored: PrBriefStored = {
      pr_id: prId,
      head_sha: headSha,
      generated_at: new Date().toISOString(),
      provider: choice.provider,
      model,
      summary: checked.summary,
      risks: { risks: checked.risks },
      review_focus: checked.review_focus,
      intent,
      blast,
      history: null,
      // What the model was told, truncated entries included.
      missing_inputs: [...input.missing],
      specs_used: fitted.kept.map((s) => ({ path: s.path, tokens: s.tokens })),
      specs_skipped: specsSkipped(specs.paths, specs.run.skipped, fitted.overBudget),
      dropped: checked.dropped,
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      cost_usd: costUsd,
    };
    await this.repo.upsert(prId, stored);
    return { ...stored, stale: false };
  }

  /** The error a failed model call becomes (AC-20, AC-28). */
  private callFailure(err: unknown): AppError {
    // The adapters give no error type for "still invalid after the re-ask": the text is matched.
    // Checked before the AppError pass-through: the OpenAI and Anthropic adapters throw it as an
    // ExternalServiceError, whose `details` hold the model's raw answer (never sent to the client).
    if (BAD_OUTPUT_MESSAGE.test(errorMessage(err))) {
      return new AppError(BRIEF_ERR.badOutput, 'The model returned an invalid brief; try again', 502);
    }
    // Other domain errors keep their code, message and status, without the adapter's `details`.
    if (err instanceof AppError) return new AppError(err.code, err.message, err.statusCode);
    return new AppError(BRIEF_ERR.failed, `The model call failed: ${errorMessage(err)}`, 502);
  }

  /**
   * AC-13, AC-29: the first `#N` of the description, read from GitHub in the PR's repository.
   * Never throws: no `#N`, no token, a network error or a 404 only say why there is no issue.
   */
  private async readIssue(repo: { owner: string; name: string }, body: string | null): Promise<IssueRead> {
    const number = linkedIssueNumber(body);
    if (number === null) return { issue: null, reason: 'not_referenced' };
    let github: GitHubClient;
    try {
      github = await this.deps.github();
    } catch {
      return { issue: null, reason: 'github_unavailable' };
    }
    try {
      const found = await github.getIssue({ owner: repo.owner, name: repo.name }, number);
      const text = `${found.title}\n\n${found.body ?? ''}`.trim();
      return { issue: { label: `Issue #${number}`, text }, reason: null };
    } catch (err) {
      return { issue: null, reason: issueErrorReason(err) };
    }
  }

  /**
   * AC-14, AC-15: the documents of every enabled agent and of their active skills, each path
   * once (the context module's list rule), read from the clone. No clone: every document is `missing`.
   */
  private async readSpecs(
    workspaceId: string,
    clonePath: string | null,
  ): Promise<{ paths: string[]; run: SpecRun }> {
    const paths = await this.deps.context.pathsOfEnabledAgents(workspaceId);
    if (paths.length === 0) return { paths, run: { docs: [], read: [], skipped: [] } };
    // The brief fits the documents to its own budget: no budget here.
    return { paths, run: await this.deps.context.forRun(clonePath, paths, [], Infinity) };
  }

  private async llmFor(provider: 'openai' | 'anthropic' | 'openrouter'): Promise<LLMProvider> {
    try {
      return await this.deps.llm(provider);
    } catch (err) {
      if (err instanceof ConfigError) {
        throw new AppError(BRIEF_ERR.modelUnconfigured, err.message, 409);
      }
      throw err;
    }
  }
}
