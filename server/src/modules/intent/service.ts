import type {
  FeatureModelChoice,
  FeatureModelId,
  GitClient,
  GitHubClient,
  IntentSource,
  LLMProvider,
  PrIntentRecord,
  RepoRef,
  StructuredResult,
  Tokenizer,
  WebFetchClient,
} from '@devdigest/shared';
import type { PrIntentRow, PrIntentWrite, PullRow } from '../../db/rows.js';
import { AppError, ConfigError, NotFoundError } from '../../platform/errors.js';
import {
  FETCH_MAX_BYTES,
  FETCH_TIMEOUT_MS,
  LLM_MAX_RETRIES,
  LLM_TIMEOUT_MS,
  MAX_BODY_CHARS,
  MAX_HUNKS_PER_FILE,
  MAX_REF_CHARS,
  MAX_REF_LABEL_CHARS,
  MAX_REFS_TOTAL_CHARS,
} from './constants.js';
import {
  buildMissingContext,
  capConfidence,
  cleanClassification,
  displayUrl,
  toIntentRecord,
} from './helpers.js';
import {
  IntentClassification,
  buildIntentMessages,
  describeSections,
  type IntentPromptInput,
  type IntentPromptRef,
} from './prompt.js';
import { hunkHeaders, normalizeRepoPath, parseReferences, type ParsedRef } from './references.js';

/** Error codes the client maps to card states (client IntentCard helpers.intentErrorKind). */
export const INTENT_ERR = {
  notComputed: 'intent_not_computed',
  modelUnconfigured: 'intent_model_unconfigured',
  failed: 'intent_failed',
  badOutput: 'intent_bad_output',
} as const;

/** Minimal pino-compatible logger: (obj, msg). Fastify's `req.log` and the run logger both fit. */
export interface IntentLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface IntentCallContext {
  correlationId: string;
  log?: IntentLogger;
}

/** The slice of the review repository this service uses (structural; no module import). */
interface IntentRepo {
  getPull(workspaceId: string, prId: string): Promise<PullRow | undefined>;
  getRepo(repoId: string): Promise<{ id: string; owner: string; name: string } | undefined>;
  getPrFiles(
    prId: string,
  ): Promise<{ path: string; additions: number; deletions: number; patch: string | null }[]>;
  getIntent(prId: string): Promise<PrIntentRow | undefined>;
  upsertIntent(prId: string, values: PrIntentWrite): Promise<void>;
}

/**
 * What the service needs. Structural on purpose (as SkillsDeps): the composition
 * root passes itself, and this file never imports `Container`.
 */
export interface IntentDeps {
  readonly reviewRepo: IntentRepo;
  readonly git: GitClient;
  readonly web: WebFetchClient;
  readonly tokenizer: Tokenizer;
  readonly config: { readonly intentAutoCompute: boolean };
  github(): Promise<GitHubClient>;
  llm(id: 'openai' | 'anthropic' | 'openrouter'): Promise<LLMProvider>;
  featureModel(workspaceId: string, id: FeatureModelId): Promise<FeatureModelChoice>;
}

export interface ForRunResult {
  record: PrIntentRecord;
  /** true when this call ran the classifier (false: stored, or shared an in-flight compute) */
  computed: boolean;
}

const NOOP_LOG: IntentLogger = { info: () => undefined, warn: () => undefined };

interface Resolved {
  source: IntentSource;
  ref?: IntentPromptRef;
  /** One line for the classifier's "unavailable-refs" section: reason codes only. */
  unavailable?: string;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function statusOf(err: unknown): number | undefined {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : undefined;
}

function unavailable(kind: IntentSource['kind'], ref: string, reason: string): Resolved {
  return {
    source: { kind, ref, status: 'unavailable', reason, chars: 0, tokens: 0 },
    unavailable: `${kind} ${ref}: ${reason}`,
  };
}

export class IntentService {
  private inFlight = new Map<string, Promise<ForRunResult>>();

  constructor(private deps: IntentDeps) {}

  /** Stored intent, or compute it when none is stored and INTENT_AUTO_COMPUTE is on. */
  async get(workspaceId: string, prId: string, ctx: IntentCallContext): Promise<PrIntentRecord> {
    const pull = await this.requirePull(workspaceId, prId);
    const row = await this.deps.reviewRepo.getIntent(prId);
    if (row) return toIntentRecord(row, pull.headSha);
    if (!this.deps.config.intentAutoCompute) {
      throw new AppError(INTENT_ERR.notComputed, 'The intent of this pull request has not been computed yet', 404);
    }
    return (await this.shared(workspaceId, prId, ctx)).record;
  }

  /** Always runs the classifier (or joins one already running). */
  async recompute(workspaceId: string, prId: string, ctx: IntentCallContext): Promise<PrIntentRecord> {
    await this.requirePull(workspaceId, prId);
    return (await this.shared(workspaceId, prId, ctx)).record;
  }

  /** For a review run: stored → as is; none → compute (ignores INTENT_AUTO_COMPUTE). */
  async forRun(workspaceId: string, prId: string, ctx: IntentCallContext): Promise<ForRunResult> {
    const pull = await this.requirePull(workspaceId, prId);
    const row = await this.deps.reviewRepo.getIntent(prId);
    if (row) return { record: toIntentRecord(row, pull.headSha), computed: false };
    return this.shared(workspaceId, prId, ctx);
  }

  private async requirePull(workspaceId: string, prId: string): Promise<PullRow> {
    const pull = await this.deps.reviewRepo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    return pull;
  }

  /** One compute per PR at a time; concurrent callers share it. */
  private shared(workspaceId: string, prId: string, ctx: IntentCallContext): Promise<ForRunResult> {
    const key = `${workspaceId}:${prId}`;
    const running = this.inFlight.get(key);
    if (running) return running.then((r) => ({ record: r.record, computed: false }));
    const p = this.compute(workspaceId, prId, ctx).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, p);
    return p;
  }

  private async compute(workspaceId: string, prId: string, ctx: IntentCallContext): Promise<ForRunResult> {
    const log = ctx.log ?? NOOP_LOG;
    try {
      return { record: await this.classify(workspaceId, prId, ctx.correlationId, log), computed: true };
    } catch (err) {
      const code = err instanceof AppError ? err.code : 'internal_error';
      log.warn({ correlationId: ctx.correlationId, prId, code, message: errorMessage(err) }, 'intent.failed');
      throw err;
    }
  }

  private async classify(
    workspaceId: string,
    prId: string,
    correlationId: string,
    log: IntentLogger,
  ): Promise<PrIntentRecord> {
    const { reviewRepo } = this.deps;
    const pull = await this.requirePull(workspaceId, prId);
    const repo = await reviewRepo.getRepo(pull.repoId);
    if (!repo) throw new NotFoundError('Repository not found');
    const files = await reviewRepo.getPrFiles(prId);
    const coords: RepoRef = { owner: repo.owner, name: repo.name };

    // 1. References: parsed by code, resolved within caps, never trusted.
    const parsed = parseReferences(pull.body, coords);
    const resolved = await Promise.all(parsed.refs.map((r) => this.resolveRef(r, coords, pull.headSha)));
    const budgeted = this.applyBudget(resolved);

    const sources: IntentSource[] = [
      ...this.baseSources(pull, files.length),
      ...parsed.skipped,
      ...budgeted.map((r) => r.source),
    ];
    const unavailableLines = [
      ...parsed.skipped.map((s) => `${s.kind} ${s.ref}: ${s.reason ?? 'skipped'}`),
      ...budgeted.flatMap((r) => (r.unavailable ? [r.unavailable] : [])),
    ];

    // 2. The prompt. Only `@@` header lines of a patch are passed on.
    const input: IntentPromptInput = {
      title: pull.title,
      body: pull.body,
      files: files.map((f) => ({
        path: f.path,
        additions: f.additions,
        deletions: f.deletions,
        hunks: hunkHeaders(f.patch, MAX_HUNKS_PER_FILE),
      })),
      refs: budgeted.flatMap((r) => (r.ref ? [r.ref] : [])),
      unavailable: unavailableLines,
    };
    const messages = buildIntentMessages(input);
    const { tokenizer } = this.deps;
    const totalTokens = messages.reduce((n, m) => n + tokenizer.count(m.content), 0);

    // 3. The model: the workspace's `review_intent` choice.
    const choice = await this.deps.featureModel(workspaceId, 'review_intent');
    const llm = await this.llmFor(choice.provider);

    // Names, sizes and exact tokens of each rendered section; one entry per reference
    // that was not (fully) read. No body, reference or patch text goes into a log.
    const sections = describeSections(input, (text) => tokenizer.count(text));
    const refs = sources
      .filter((s) => s.status === 'unavailable' || s.status === 'skipped')
      .filter((s) => !(s.kind === 'file_list' || s.kind === 'title' || s.kind === 'body'))
      .map((s) => ({ kind: s.kind, ref: s.ref, status: s.status, reason: s.reason }));
    log.info(
      {
        correlationId,
        prId,
        provider: choice.provider,
        model: choice.model,
        sections,
        refs,
        total_tokens: totalTokens,
      },
      'intent.prompt',
    );
    this.fillFileListTokens(sources, sections);

    const started = Date.now();
    let res: StructuredResult<IntentClassification>;
    try {
      res = await llm.completeStructured({
        model: choice.model,
        schema: IntentClassification,
        schemaName: 'pr_intent',
        messages,
        timeoutMs: LLM_TIMEOUT_MS,
        maxRetries: LLM_MAX_RETRIES,
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(INTENT_ERR.failed, `The model call failed: ${errorMessage(err)}`, 502);
    }

    // 4. Code decides what is kept: clean, cap the confidence, merge missing context.
    const clean = cleanClassification(res.data);
    if (clean.intent === '') {
      throw new AppError(INTENT_ERR.badOutput, 'The model returned an empty intent; try Recompute', 502);
    }
    const ctxFlags = { bodyEmpty: !(pull.body ?? '').trim(), filesEmpty: files.length === 0 };
    const confidence = capConfidence(clean.confidence, sources, ctxFlags);
    const missingContext = buildMissingContext(sources, ctxFlags, clean.missing_context);

    await reviewRepo.upsertIntent(prId, {
      intent: clean.intent,
      inScope: clean.in_scope,
      outOfScope: clean.out_of_scope,
      confidence,
      missingContext,
      sources,
      headSha: pull.headSha,
      provider: choice.provider,
      model: res.model || choice.model,
    });
    log.info(
      {
        correlationId,
        prId,
        provider: choice.provider,
        model: res.model || choice.model,
        tokens_in: res.tokensIn,
        tokens_out: res.tokensOut,
        cost_usd: res.costUsd,
        duration_ms: Date.now() - started,
        confidence,
        missing: missingContext.length,
      },
      'intent.classified',
    );

    const stored = await reviewRepo.getIntent(prId);
    if (!stored) throw new AppError(INTENT_ERR.failed, 'The intent could not be stored', 502);
    return toIntentRecord(stored, pull.headSha);
  }

  private async llmFor(provider: 'openai' | 'anthropic' | 'openrouter'): Promise<LLMProvider> {
    try {
      return await this.deps.llm(provider);
    } catch (err) {
      if (err instanceof ConfigError) {
        throw new AppError(INTENT_ERR.modelUnconfigured, err.message, 409);
      }
      throw err;
    }
  }

  private baseSources(pull: PullRow, fileCount: number): IntentSource[] {
    const { tokenizer } = this.deps;
    const out: IntentSource[] = [
      { kind: 'title', ref: 'title', status: 'used', reason: null, chars: pull.title.length, tokens: tokenizer.count(pull.title) },
    ];
    const body = (pull.body ?? '').trim().slice(0, MAX_BODY_CHARS);
    if (body) {
      out.push({ kind: 'body', ref: 'body', status: 'used', reason: null, chars: body.length, tokens: tokenizer.count(body) });
    }
    out.push(
      fileCount > 0
        ? { kind: 'file_list', ref: 'changed-files', status: 'used', reason: null, chars: 0, tokens: 0 }
        : { kind: 'file_list', ref: 'changed-files', status: 'unavailable', reason: 'not_found', chars: 0, tokens: 0 },
    );
    return out;
  }

  /** File-list chars/tokens come from the prompt sections; refs were counted when resolved. */
  private fillFileListTokens(
    sources: IntentSource[],
    sections: readonly { name: string; chars: number; tokens: number }[],
  ): void {
    const list = sections.find((s) => s.name === 'file_list');
    const src = sources.find((s) => s.kind === 'file_list' && s.status === 'used');
    if (list && src) {
      src.chars = list.chars;
      src.tokens = list.tokens;
    }
  }

  /** Total text budget over all refs: later refs are cut or skipped, in order. */
  private applyBudget(resolved: Resolved[]): Resolved[] {
    let left = MAX_REFS_TOTAL_CHARS;
    const { tokenizer } = this.deps;
    return resolved.map((r) => {
      if (!r.ref) return r;
      if (left <= 0) {
        return {
          source: { ...r.source, status: 'skipped', reason: 'budget_exceeded', chars: 0, tokens: 0 },
          unavailable: `${r.source.kind} ${r.source.ref}: budget_exceeded`,
        };
      }
      let text = r.ref.text;
      let truncated = r.ref.truncated ?? false;
      if (text.length > left) {
        text = text.slice(0, left);
        truncated = true;
      }
      left -= text.length;
      return {
        source: {
          ...r.source,
          status: truncated ? 'truncated' : 'used',
          chars: text.length,
          tokens: tokenizer.count(text),
        },
        ref: { ...r.ref, text, truncated },
      };
    });
  }

  private async resolveRef(
    ref: ParsedRef,
    coords: RepoRef,
    headSha: string,
  ): Promise<Resolved> {
    switch (ref.kind) {
      case 'repo_file':
        return this.resolveFile(ref.path, coords, headSha);
      case 'github_ref':
        return this.resolveIssue(ref.number, coords);
      case 'url':
        return this.resolveUrl(ref.url);
    }
  }

  private found(kind: IntentSource['kind'], label: string, raw: string): Resolved {
    const text = raw.slice(0, MAX_REF_CHARS);
    return {
      source: { kind, ref: label, status: 'used', reason: null, chars: text.length, tokens: 0 },
      ref: { kind: kind as IntentPromptRef['kind'], label, text, truncated: raw.length > MAX_REF_CHARS },
    };
  }

  private async resolveFile(rawPath: string, coords: RepoRef, headSha: string): Promise<Resolved> {
    const path = normalizeRepoPath(rawPath);
    if (!path) return unavailable('repo_file', rawPath.slice(0, MAX_REF_LABEL_CHARS), 'unsupported_type');
    // 1. The PR head on GitHub (a plan the PR itself adds is not in the clone).
    try {
      const gh = await this.deps.github();
      const text = await gh.getFileContent(coords, path, headSha, FETCH_MAX_BYTES);
      if (text !== null && text.trim() !== '') return this.found('repo_file', path, text);
    } catch {
      // no token / GitHub error → fall back to the clone
    }
    // 2. The clone's working tree (default branch).
    try {
      const text = await this.deps.git.readFile(coords, path);
      if (text.length > FETCH_MAX_BYTES) return unavailable('repo_file', path, 'too_large');
      if (text.trim() !== '') return this.found('repo_file', path, text);
    } catch {
      // unreadable → not found
    }
    return unavailable('repo_file', path, 'not_found');
  }

  private async resolveIssue(n: number, coords: RepoRef): Promise<Resolved> {
    const label = `#${n}`;
    let gh: GitHubClient;
    try {
      gh = await this.deps.github();
    } catch {
      return unavailable('github_ref', label, 'no_github');
    }
    try {
      const issue = await gh.getIssue(coords, n);
      return this.found('github_ref', label, `${issue.title}\n\n${issue.body ?? ''}`.trim());
    } catch (err) {
      return unavailable('github_ref', label, statusOf(err) === 404 ? 'not_found' : 'fetch_failed');
    }
  }

  private async resolveUrl(url: string): Promise<Resolved> {
    const label = displayUrl(url);
    const res = await this.deps.web.fetchText(url, { maxBytes: FETCH_MAX_BYTES, timeoutMs: FETCH_TIMEOUT_MS });
    if (!res.ok) {
      const reason =
        res.reason === 'insecure_scheme' || res.reason === 'unsupported_type'
          ? res.reason
          : res.reason === 'blocked_host' || res.reason === 'invalid_url'
            ? 'blocked_host'
            : 'fetch_failed';
      return unavailable('url', label, reason);
    }
    if (res.text.trim() === '') return unavailable('url', label, 'not_found');
    const r = this.found('url', label, res.text);
    if (res.truncated && r.ref) r.ref.truncated = true;
    return r;
  }
}
