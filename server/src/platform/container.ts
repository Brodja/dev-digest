import type {
  ArchiveReader,
  AuthProvider,
  SecretsProvider,
  GitHubClient,
  WebFetchClient,
  GitClient,
  CodeIndex,
  Embedder,
  FeatureModelChoice,
  FeatureModelId,
  LLMProvider,
  Tokenizer,
  CloneFiles,
  UnifiedDiff,
  ArchiveWriter,
} from '@devdigest/shared';
import type { AppConfig } from './config.js';
import type { Db } from '../db/client.js';
import { JobRunner } from './jobs.js';
import { runBus, type RunBus } from './sse.js';
import { LocalSecretsProvider } from '../adapters/secrets/local.js';
import { LocalNoAuthProvider } from '../adapters/auth/local.js';
import { OctokitGitHubClient } from '../adapters/github/octokit.js';
import { SimpleGitClient } from '../adapters/git/simple-git.js';
import { PublicWebFetchClient } from '../adapters/web/public-fetch.js';
import { RipgrepCodeIndex } from '../adapters/codeindex/ripgrep.js';
import { OpenAIProvider } from '../adapters/llm/openai.js';
import { AnthropicProvider } from '../adapters/llm/anthropic.js';
import { OpenAIEmbedder } from '../adapters/embedder/openai.js';
import { OpenRouterProvider } from '@devdigest/reviewer-core';
import { estimateCost } from '../adapters/llm/pricing.js';
import { PriceBook } from './price-book.js';
import { ConfigError } from './errors.js';
import { AgentsRepository } from '../modules/agents/repository.js';
import { ReviewRepository } from '../modules/reviews/repository.js';
import type { RepoIntel } from '../modules/repo-intel/types.js';
import { RepoIntelService } from '../modules/repo-intel/service.js';
import { MAX_CALLERS_PER_SYMBOL } from '../modules/repo-intel/constants.js';
import { SkillsService } from '../modules/skills/service.js';
import { SkillsRepository } from '../modules/skills/repository.js';
import { IntentService } from '../modules/intent/service.js';
import { BriefService } from '../modules/brief/service.js';
import { BlastService } from '../modules/blast/service.js';
import { SmartDiffService } from '../modules/smart-diff/service.js';
import { ContextService } from '../modules/context/service.js';
import { EvalService } from '../modules/eval/service.js';
import { parseUnifiedDiff } from '../adapters/git/diff-parser.js';
import { resolveFeatureModel } from '../modules/settings/feature-models.js';
import { type DepGraph, DepCruiseGraph } from '../adapters/depgraph/index.js';
import { TiktokenTokenizer } from '../adapters/tokenizer/index.js';
import { FflateArchiveReader } from '../adapters/archive/fflate.js';
import { FsCloneFiles } from '../adapters/clone-files/index.js';
import { FflateArchiveWriter } from '../adapters/archive/fflate.js';

/**
 * DI container. One per app instance. Holds config, db, the JobRunner,
 * the SSE bus, and lazily-constructed adapters resolved through SecretsProvider.
 *
 * Tests construct a container with `overrides` to inject mock adapters; the
 * Services depend on these interfaces, not the concrete classes.
 */
export interface ContainerOverrides {
  secrets?: SecretsProvider;
  auth?: AuthProvider;
  github?: GitHubClient;
  git?: GitClient;
  /** SSRF-guarded fetcher for URLs found in PR bodies (intent layer). */
  web?: WebFetchClient;
  codeIndex?: CodeIndex;
  embedder?: Embedder;
  /** Pre-built providers by id (skip key lookup). */
  llm?: Partial<Record<'openai' | 'anthropic' | 'openrouter', LLMProvider>>;
  /** repo-intel facade (T1.1+) — tests inject mock RepoIntel implementations. */
  repoIntel?: RepoIntel;
  /** repo-intel T3 adapter — only the indexer pipeline reads it. */
  depgraph?: DepGraph;
  /** Token counter: repo-map budget (repo-intel) + skills tokens in the run trace. */
  tokenizer?: Tokenizer;
  /** In-memory zip reader for skill import. */
  archive?: ArchiveReader;
  /** Read-only clone file access (Project Context). */
  cloneFiles?: CloneFiles;
  /** In-memory zip writer for the CI export download. */
  archiveWriter?: ArchiveWriter;
}

export class Container {
  readonly config: AppConfig;
  readonly db: Db;
  readonly secrets: SecretsProvider;
  readonly auth: AuthProvider;
  readonly jobs: JobRunner;
  readonly runBus: RunBus;

  private _git?: GitClient;
  private _github?: GitHubClient;
  private _web?: WebFetchClient;
  private _codeIndex?: CodeIndex;
  private _embedder?: Embedder;
  private llmCache = new Map<string, LLMProvider>();

  // Shared repositories for cross-cutting entities (agents, reviews/pulls,
  // runs). Constructed here, in the composition root, so consuming modules use
  // `container.agentsRepo` instead of reaching into another module's folder.
  private _agentsRepo?: AgentsRepository;
  private _reviewRepo?: ReviewRepository;
  private _skillsRepo?: SkillsRepository;
  private _skills?: SkillsService;
  private _intent?: IntentService;
  private _brief?: BriefService;
  private _blast?: BlastService;
  private _smartDiff?: SmartDiffService;
  private _context?: ContextService;
  private _evals?: EvalService;
  private _repoIntel?: RepoIntel;
  private _depgraph?: DepGraph;
  private _tokenizer?: Tokenizer;
  private _archive?: ArchiveReader;
  private _cloneFiles?: CloneFiles;
  private _priceBook?: PriceBook;
  private _archiveWriter?: ArchiveWriter;

  constructor(config: AppConfig, db: Db, private overrides: ContainerOverrides = {}) {
    this.config = config;
    this.db = db;
    this.secrets = overrides.secrets ?? new LocalSecretsProvider(config.secretsPath);
    this.auth = overrides.auth ?? new LocalNoAuthProvider(db);
    this.runBus = runBus;
    this.jobs = new JobRunner(db);
  }

  get git(): GitClient {
    if (this.overrides.git) return this.overrides.git;
    this._git ??= new SimpleGitClient(this.config.cloneDir, {
      getToken: () => this.secrets.get('GITHUB_TOKEN'),
    });
    return this._git;
  }

  get web(): WebFetchClient {
    if (this.overrides.web) return this.overrides.web;
    this._web ??= new PublicWebFetchClient();
    return this._web;
  }

  get agentsRepo(): AgentsRepository {
    return (this._agentsRepo ??= new AgentsRepository(this.db));
  }

  /** Shared skills repository: agents/context modules read skill documents through it. */
  get skillsRepo(): SkillsRepository {
    return (this._skillsRepo ??= new SkillsRepository(this.db));
  }

  /** Unified-diff parser (pure); eval cases validate ranges against a stored case diff. */
  parseDiff(raw: string): UnifiedDiff {
    return parseUnifiedDiff(raw);
  }

  /** Eval cases service (plan 014): drafts and case CRUD; makes no model call. */
  get evals(): EvalService {
    return (this._evals ??= new EvalService(this));
  }

  get reviewRepo(): ReviewRepository {
    return (this._reviewRepo ??= new ReviewRepository(this.db));
  }

  /**
   * Skills service (server/specs/002-skills.md). Shared so another feature (the
   * conventions extractor, specs/003) creates skills through the same
   * `create(…, source)` path as POST /skills, without importing the skills module.
   */
  get skills(): SkillsService {
    return (this._skills ??= new SkillsService(this));
  }

  /**
   * PR intent classifier. A singleton on purpose: its in-flight map is shared by
   * the intent routes and the review run, so concurrent callers cost one model call.
   */
  get intent(): IntentService {
    return (this._intent ??= new IntentService(this));
  }

  /**
   * PR brief generator. A singleton on purpose: its in-flight map makes two parallel
   * POSTs for one PR cost one model call (AC-8).
   */
  get brief(): BriefService {
    return (this._brief ??= new BriefService(this));
  }

  /** Blast radius from the repo index; the brief reads it through here (no model call). */
  get blast(): BlastService {
    return (this._blast ??= new BlastService(this));
  }

  /** Smart Diff (files grouped by role); the brief reads the reading order through here. */
  get smartDiff(): SmartDiffService {
    return (this._smartDiff ??= new SmartDiffService(this));
  }

  /**
   * Project Context service (specs/2026-12-03-project-context.md). Shared so a review
   * run reads an agent's attached documents (`context.forRun`) without importing the
   * context module.
   */
  get context(): ContextService {
    return (this._context ??= new ContextService(this));
  }

  /**
   * Provider + model for a system LLM feature: the workspace's choice in
   * Settings → Feature Models, else the FEATURE_MODELS registry default.
   */
  featureModel(workspaceId: string, id: FeatureModelId): Promise<FeatureModelChoice> {
    return resolveFeatureModel(this, workspaceId, id);
  }

  get codeIndex(): CodeIndex {
    if (this.overrides.codeIndex) return this.overrides.codeIndex;
    this._codeIndex ??= new RipgrepCodeIndex(this.git);
    return this._codeIndex;
  }

  /**
   * The repo-intel facade (T1.1). All higher-level features (reviews,
   * blast/onboarding migrations, phantom-gate) code against this interface.
   * Tests inject a mock via `ContainerOverrides.repoIntel`.
   */
  get repoIntel(): RepoIntel {
    if (this.overrides.repoIntel) return this.overrides.repoIntel;
    this._repoIntel ??= new RepoIntelService(this);
    return this._repoIntel;
  }

  /** Blast-radius limits: the per-symbol caller cap the index applies (reported to clients). */
  get blastLimits(): { readonly maxCallers: number } {
    return { maxCallers: MAX_CALLERS_PER_SYMBOL };
  }

  /** Import-graph builder (dependency-cruiser). T3 indexer pipeline only. */
  get depgraph(): DepGraph {
    if (this.overrides.depgraph) return this.overrides.depgraph;
    this._depgraph ??= new DepCruiseGraph();
    return this._depgraph;
  }

  /** Token counter (js-tiktoken): repo-map budget search + skills tokens in the run trace. */
  get tokenizer(): Tokenizer {
    if (this.overrides.tokenizer) return this.overrides.tokenizer;
    this._tokenizer ??= new TiktokenTokenizer();
    return this._tokenizer;
  }

  /** In-memory zip reader (fflate) for skill import — never writes to disk. */
  get archive(): ArchiveReader {
    if (this.overrides.archive) return this.overrides.archive;
    this._archive ??= new FflateArchiveReader();
    return this._archive;
  }

  /** Read-only, jailed view of repo clones (Project Context). */
  get cloneFiles(): CloneFiles {
    if (this.overrides.cloneFiles) return this.overrides.cloneFiles;
    this._cloneFiles ??= new FsCloneFiles();
    return this._cloneFiles;
  }

  /**
   * Live OpenRouter pricing for cost attribution. The lister builds a bare
   * OpenRouter provider just for `/models` (no estimator needed) and degrades to
   * `[]` when no key is configured; the static `estimateCost` table is the
   * fallback for OpenAI/Anthropic and a cold/cold-failed cache.
   */
  get priceBook(): PriceBook {
    this._priceBook ??= new PriceBook(async () => {
      try {
        const key = await this.secrets.get('OPENROUTER_API_KEY');
        if (!key) return [];
        return await new OpenRouterProvider(key).listModels();
      } catch {
        return [];
      }
    }, estimateCost);
    return this._priceBook;
  }

  async github(): Promise<GitHubClient> {
    if (this.overrides.github) return this.overrides.github;
    if (this._github) return this._github;
    const token = await this.secrets.get('GITHUB_TOKEN');
    if (!token) throw new ConfigError('GITHUB_TOKEN is not configured');
    this._github = new OctokitGitHubClient(token);
    return this._github;
  }

  /** Resolve an LLM provider by id; constructs from the secret key, cached. */
  async llm(id: 'openai' | 'anthropic' | 'openrouter'): Promise<LLMProvider> {
    const injected = this.overrides.llm?.[id];
    if (injected) return injected;
    const cached = this.llmCache.get(id);
    if (cached) return cached;
    const provider = await this.buildLlm(id);
    this.llmCache.set(id, provider);
    return provider;
  }

  /**
   * S11 (security hardening) — a provider built from a CANDIDATE key,
   * neither read from nor written to the secrets store and not cached. Used
   * by "Test connection" so a typo is verified before it can overwrite a
   * working key.
   */
  async llmWithKey(id: 'openai' | 'anthropic' | 'openrouter', key: string): Promise<LLMProvider> {
    const injected = this.overrides.llm?.[id];
    if (injected) return injected;
    return this.buildLlm(id, key);
  }

  /** S11 — a GitHub client for a candidate token, not persisted or cached. */
  githubWithToken(token: string): GitHubClient {
    return this.overrides.github ?? new OctokitGitHubClient(token);
  }

  private async buildLlm(
    id: 'openai' | 'anthropic' | 'openrouter',
    keyOverride?: string,
  ): Promise<LLMProvider> {
    if (id === 'openai') {
      const key = keyOverride ?? (await this.secrets.get('OPENAI_API_KEY'));
      if (!key) throw new ConfigError('OPENAI_API_KEY is not configured');
      return new OpenAIProvider(key);
    }
    if (id === 'openrouter') {
      // Single OpenRouter provider lives in reviewer-core (shared with the CI
      // runner); inject the PriceBook so cost attribution uses LIVE OpenRouter
      // prices (with the static table as a fallback) rather than a hardcoded one.
      const key = keyOverride ?? (await this.secrets.get('OPENROUTER_API_KEY'));
      if (!key) throw new ConfigError('OPENROUTER_API_KEY is not configured');
      return new OpenRouterProvider(key, {
        estimateCost: (model, tokensIn, tokensOut) =>
          this.priceBook.estimate(model, tokensIn, tokensOut),
      });
    }
    const key = keyOverride ?? (await this.secrets.get('ANTHROPIC_API_KEY'));
    if (!key) throw new ConfigError('ANTHROPIC_API_KEY is not configured');
    return new AnthropicProvider(key);
  }

  async embedder(): Promise<Embedder> {
    // Injected embedders (tests) always win. Otherwise embeddings are gated by
    // config: when disabled we throw BEFORE constructing the OpenAI client, so
    // the app makes ZERO OpenAI requests. All callers wrap this in try/catch and
    // degrade gracefully (memory/RAG simply returns no hits).
    if (this.overrides.embedder) return this.overrides.embedder;
    if (!this.config.embeddingsEnabled) {
      throw new ConfigError('Embeddings are disabled (set EMBEDDINGS_ENABLED=true to enable memory/RAG)');
    }
    if (this._embedder) return this._embedder;
    const openai = await this.llm('openai');
    this._embedder = new OpenAIEmbedder(openai);
    return this._embedder;
  }

  /**
   * Drop cached provider clients so the next resolve picks up changed secrets.
   * Call after persisting a new API key/PAT via SecretsProvider.set.
   */
  invalidateSecretCaches(): void {
    this.llmCache.clear();
    this._github = undefined;
    this._embedder = undefined;
  }

  /** In-memory zip writer (fflate) for the CI export download — never writes to disk. */
  get archiveWriter(): ArchiveWriter {
    if (this.overrides.archiveWriter) return this.overrides.archiveWriter;
    this._archiveWriter ??= new FflateArchiveWriter();
    return this._archiveWriter;
  }

  /**
   * A `ReviewRepository` on the given connection (a transaction), so that
   * `addCiRun` and `deleteAgentRun` run inside the caller's transaction.
   */
  reviewRepoIn(db: Db): ReviewRepository {
    return new ReviewRepository(db);
  }
}
