import type {
  BlastRadius,
  BlastRadiusResponse,
  FeatureModelChoice,
  FeatureModelId,
  LLMProvider,
  PrBriefRecord,
  PrBriefStored,
  SmartDiff,
  StructuredResult,
} from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import type { PrIntentRow, PullRow } from '../../db/rows.js';
import { AppError, ConfigError, NotFoundError } from '../../platform/errors.js';
import { withTimeout } from '../../platform/resilience.js';
import { BAD_OUTPUT_MESSAGE, BRIEF_ERR, LLM_MAX_RETRIES, LLM_TIMEOUT_MS } from './constants.js';
import {
  blastCallerLines,
  blastFiles,
  checkOutput,
  hunkRanges,
  latestReviewLines,
  mergeAnchors,
  missingInputs,
  rangesByPath,
  type ReviewWithFindings,
} from './helpers.js';
import {
  BriefOutput,
  buildBriefMessages,
  type BriefPromptFile,
  type BriefPromptInput,
} from './prompt.js';
import { BriefRepository } from './repository.js';

/** The slice of the review repository this service uses (structural; no module import). */
interface BriefReviewRepo {
  getPull(workspaceId: string, prId: string): Promise<PullRow | undefined>;
  getPrFiles(
    prId: string,
  ): Promise<{ path: string; additions: number; deletions: number; patch: string | null }[]>;
  reviewsForPull(prId: string): Promise<ReviewWithFindings[]>;
  getIntent(prId: string): Promise<PrIntentRow | undefined>;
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
  llm(id: 'openai' | 'anthropic' | 'openrouter'): Promise<LLMProvider>;
  featureModel(workspaceId: string, id: FeatureModelId): Promise<FeatureModelChoice>;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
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
    const [files, reviews, intentRow, smart] = await Promise.all([
      reviewRepo.getPrFiles(prId),
      reviewRepo.reviewsForPull(prId),
      reviewRepo.getIntent(prId),
      this.deps.smartDiff.get(workspaceId, prId),
    ]);
    let blastRes: BlastRadiusResponse | null = null;
    try {
      blastRes = await this.deps.blast.get(workspaceId, prId, log);
    } catch {
      // The brief goes on without it and lists `blast` / `failed`.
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
    const input: BriefPromptInput = {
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
      issue: null,
      specs: [],
    };

    // 4. One model call, re-asked at most once on a bad answer; 60 s for all of it (AC-4, AC-28).
    let res: StructuredResult<BriefOutput>;
    try {
      res = await withTimeout(
        llm.completeStructured({
          model: choice.model,
          schema: BriefOutput,
          schemaName: 'pr_brief',
          messages: buildBriefMessages(input),
          timeoutMs: this.timeoutMs,
          maxRetries: LLM_MAX_RETRIES,
        }),
        this.timeoutMs,
      );
    } catch (err) {
      // The adapters give no error type for "still invalid after the re-ask": the text is matched.
      // Checked before the AppError pass-through: the OpenAI and Anthropic adapters throw it as an
      // ExternalServiceError, whose `details` hold the model's raw answer (never sent to the client).
      if (BAD_OUTPUT_MESSAGE.test(errorMessage(err))) {
        throw new AppError(BRIEF_ERR.badOutput, 'The model returned an invalid brief; try again', 502);
      }
      // Other domain errors keep their code, message and status, without the adapter's `details`.
      if (err instanceof AppError) throw new AppError(err.code, err.message, err.statusCode);
      throw new AppError(BRIEF_ERR.failed, `The model call failed: ${errorMessage(err)}`, 502);
    }

    // 5. Code decides what is kept (AC-20 … AC-26).
    const summary = res.data.summary.trim();
    if (summary === '') {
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

    // 6. Stored only now; a failing store propagates (500) and leaves the previous brief.
    const stored: PrBriefStored = {
      pr_id: prId,
      head_sha: headSha,
      generated_at: new Date().toISOString(),
      provider: choice.provider,
      model: res.model || choice.model,
      summary: checked.summary,
      risks: { risks: checked.risks },
      review_focus: checked.review_focus,
      intent,
      blast,
      history: null,
      missing_inputs: missing,
      specs_used: [],
      specs_skipped: [],
      dropped: checked.dropped,
      tokens_in: res.tokensIn,
      tokens_out: res.tokensOut,
      cost_usd: res.costUsd,
    };
    await this.repo.upsert(prId, stored);
    return { ...stored, stale: false };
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
