import { z } from 'zod';
import type {
  PrMeta,
  PrDetail,
  IssueMeta,
  PrReviewComment,
} from './contracts/platform.js';

/**
 * Adapter interfaces. ALL external calls go behind these interfaces.
 * Real implementations live in `apps/api/src/adapters/*`; mock implementations
 * live alongside for tests/dev (Services depend on the interface, not the impl).
 */

// ---------- LLM ----------
export const ModelInfo = z.object({
  id: z.string(),
  provider: z.enum(['openai', 'anthropic', 'openrouter']),
  label: z.string().nullish(),
  created: z.number().int().nullish(),
  /** Pricing in USD per 1M tokens (when the provider exposes it, e.g. OpenRouter). */
  pricing: z
    .object({ promptPerM: z.number(), completionPerM: z.number() })
    .nullish(),
  /** Max context window in tokens (when the provider exposes it). */
  contextLength: z.number().int().nullish(),
});
export type ModelInfo = z.infer<typeof ModelInfo>;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

export interface CompletionResult {
  text: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
}

/**
 * Structured-output request. `schema` is a Zod schema; `schemaName` names the
 * tool / json_schema. `maxRetries` controls reprompt-on-error.
 */
export interface StructuredRequest<T> {
  model: string;
  schema: z.ZodType<T>;
  schemaName: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  maxRetries?: number;
  /**
   * OpenRouter session id — groups related generations (e.g. all map-reduce
   * chunks of one review) into a session in the OpenRouter dashboard. Sent as
   * the `session_id` body field; ignored by providers that don't support it.
   */
  sessionId?: string;
}

export interface StructuredResult<T> {
  data: T;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
  raw: string;
  attempts: number;
}

export interface LLMProvider {
  readonly id: 'openai' | 'anthropic' | 'openrouter';
  listModels(): Promise<ModelInfo[]>;
  complete(req: CompletionRequest): Promise<CompletionResult>;
  completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>>;
  embed(texts: string[]): Promise<number[][]>;
}

// ---------- Embedder ----------
export interface Embedder {
  /** OpenAI text-embedding-3-small → 1536 dims. */
  embed(texts: string[]): Promise<number[][]>;
  readonly dims: number;
}

// ---------- Tokenizer ----------
/**
 * Prompt token counter (in-process). Used by the repo-map budget search and by
 * the review run to attribute tokens to prompt sections (skills). Must never
 * throw: implementations fall back to a chars/4 estimate.
 */
export interface Tokenizer {
  count(text: string): number;
}

// ---------- Archive (zip) ----------
/** One file of an archive, as listed in its central directory. */
export interface ArchiveEntry {
  /** Path inside the archive, "/"-separated. Directories are not listed. */
  path: string;
  /** Size the entry DECLARES once unpacked (from the header, not verified). */
  uncompressedSize: number;
}

export type ArchiveReadResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: 'too_large' | 'missing' };

/**
 * Read-only, in-memory access to a zip archive (skill import). Nothing is ever
 * written to disk and no entry is ever executed.
 */
export interface ArchiveReader {
  /** List the file entries WITHOUT decompressing any of them. Throws on a corrupt or unsupported archive. */
  entries(bytes: Uint8Array): ArchiveEntry[];
  /**
   * Decompress ONE entry. Refuses before inflating when its declared size is
   * over `maxBytes`, and again after when the real size is (a header can lie).
   */
  read(bytes: Uint8Array, path: string, maxBytes: number): ArchiveReadResult;
}

/** Writes a zip in memory (the CI export download). Nothing touches the disk. */
export interface ArchiveWriter {
  /** One zip entry per file: its path and the UTF-8 bytes of its contents. */
  zip(files: CommitFile[]): Uint8Array;
}

// ---------- GitHub (Octokit REST, thin) ----------
export interface RepoRef {
  owner: string;
  name: string;
}

export interface GitHubReviewPayload {
  body: string;
  event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';
  comments?: { path: string; line: number; body: string }[];
}

/** Create one standalone inline review comment (or a reply to a thread). */
export interface CreateReviewCommentInput {
  /** Head commit the comment pins to (GitHub requires commit_id). */
  commitId: string;
  path: string;
  line: number;
  side?: 'LEFT' | 'RIGHT';
  body: string;
  /** When set, post as a reply to that comment's thread instead of a new one. */
  inReplyTo?: number;
}

export interface OpenPrPayload {
  title: string;
  head: string;
  base: string;
  body: string;
}

/** A single file to write in a commit (path relative to repo root + UTF-8 text). */
export interface CommitFile {
  path: string;
  contents: string;
}

export interface CommitFilesPayload {
  /** Branch to create-or-update with the commit (e.g. "devdigest/ci"). */
  branch: string;
  /** The base branch (e.g. "main"): only read, never written. */
  base: string;
  /**
   * `branch`: add the commit on top of `branch` (it must exist).
   * `base`: rebuild `branch` from the current commit of `base`.
   */
  from: 'branch' | 'base';
  message: string;
  files: CommitFile[];
}

/** One GitHub Actions workflow run, as the list answers it. */
export interface WorkflowRun {
  id: number;
  /** `run_attempt`, 1 when absent. */
  attempt: number;
  /** The run's status is `completed`. */
  finished: boolean;
  conclusion: string | null;
  event: string;
  /** Path of the workflow file (`.github/workflows/x.yml`), without `@ref`. */
  path: string;
  /** `owner/name` of the repository the run belongs to. */
  repo: string;
  /** `owner/name` of the head repository; null when GitHub names none. */
  headRepo: string | null;
  headSha: string;
  /** `run_started_at`, else `created_at`. */
  startedAt: string;
  url: string;
  /** Open PRs GitHub ties to the run (by commit or branch). */
  pullRequests: { number: number; headSha: string }[];
}

export type ArtifactDownload =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: 'too_large' | 'expired' };

export interface GitHubClient {
  listPullRequests(repo: RepoRef): Promise<PrMeta[]>;
  getPullRequest(repo: RepoRef, n: number): Promise<PrDetail>;
  postReview(repo: RepoRef, n: number, review: GitHubReviewPayload): Promise<{ id: string }>;
  /** List inline review comments on a PR (for the "Files changed" tab). */
  listReviewComments(repo: RepoRef, n: number): Promise<PrReviewComment[]>;
  /** Create one inline review comment (or reply) on a PR; returns the new comment. */
  createReviewComment(
    repo: RepoRef,
    n: number,
    input: CreateReviewCommentInput,
  ): Promise<PrReviewComment>;
  openPullRequest(repo: RepoRef, payload: OpenPrPayload): Promise<{ url: string }>;
  /** Default branch of the repository (GET /repos). */
  getDefaultBranch(repo: RepoRef): Promise<string>;
  /**
   * Commit `files` onto `branch` as ONE commit with a single parent (Git Data
   * API: tree → commit → ref); see `CommitFilesPayload.from`. Only
   * `heads/<branch>` is ever written; `branch === base` throws before any
   * request. `committed: false` = the new tree equals the parent's, so no
   * commit was made and no ref was touched.
   */
  commitFiles(
    repo: RepoRef,
    payload: CommitFilesPayload,
  ): Promise<{ branch: string; committed: boolean }>;
  /** The open PR whose head is `branch`, if any (so re-publish reuses it). */
  findOpenPr(repo: RepoRef, branch: string): Promise<{ url: string } | null>;
  getIssue(repo: RepoRef, n: number): Promise<IssueMeta>;
  /**
   * Text of one file at `ref` (a commit sha or branch). `null` when the path is
   * missing, not a regular file, not text, or larger than `maxBytes`.
   */
  getFileContent(repo: RepoRef, path: string, ref: string, maxBytes: number): Promise<string | null>;
  /** GET /user — for "posting as @user". */
  currentLogin(): Promise<string>;
  /** Whether the workflow file at `path` is registered (GET /actions/workflows). */
  hasWorkflow(repo: RepoRef, path: string): Promise<boolean>;
  /** The newest `limit` runs of the workflow file `file`, newest first, unfiltered. */
  listWorkflowRuns(repo: RepoRef, file: string, limit: number): Promise<WorkflowRun[]>;
  /** The artifact called exactly `name` of a run, or null. */
  findRunArtifact(
    repo: RepoRef,
    runId: number,
    name: string,
  ): Promise<{ id: number; sizeBytes: number; expired: boolean } | null>;
  /**
   * The zip of an artifact. Reads at most `maxBytes`: a larger body is cancelled,
   * not read to its end. Throws on a failed request, without the signed address.
   */
  downloadArtifact(repo: RepoRef, id: number, maxBytes: number): Promise<ArtifactDownload>;
}

// ---------- Web fetch (SSRF-guarded, public https only) ----------
export type WebFetchFailure =
  | 'invalid_url'
  | 'insecure_scheme'
  | 'blocked_host'
  | 'too_many_redirects'
  | 'http_error'
  | 'unsupported_type'
  | 'timeout'
  | 'network_error';

export type WebFetchResult =
  | { ok: true; text: string; finalUrl: string; contentType: string; truncated: boolean }
  | { ok: false; reason: WebFetchFailure; status?: number };

export interface WebFetchClient {
  /** GET a user-supplied URL as text. Never throws: failures come back as `{ ok: false }`. */
  fetchText(url: string, opts: { maxBytes: number; timeoutMs: number }): Promise<WebFetchResult>;
}

// ---------- Git (simple-git, heavy) ----------
export interface CloneOptions {
  depth?: number;
  branch?: string;
}

export interface DiffHunk {
  file: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Lines present in the *new* file covered by this hunk (for grounding). */
  newLineNumbers: number[];
}

export interface UnifiedDiff {
  raw: string;
  files: { path: string; additions: number; deletions: number; hunks: DiffHunk[] }[];
}

export interface BlameLine {
  line: number;
  sha: string;
  author: string;
  date: string;
  summary: string;
}

export interface GitCommit {
  sha: string;
  message: string;
  author: string;
  date: string;
}

export interface GitClient {
  clone(repo: RepoRef, url: string, opts?: CloneOptions): Promise<{ path: string }>;
  fetchPullHead(repo: RepoRef, n: number): Promise<void>;
  /**
   * Resync an already-cloned repo to the tip of `branch`: fetch from origin and
   * advance the local working tree to `origin/<branch>`. Unlike `clone`'s bare
   * `fetch` (which only moves remote-tracking refs), this moves local HEAD so a
   * subsequent index reflects the latest code. Returns the new HEAD sha.
   */
  sync(repo: RepoRef, branch: string): Promise<{ head: string }>;
  currentHead(repo: RepoRef): Promise<string>;
  diff(repo: RepoRef, base: string, head: string): Promise<UnifiedDiff>;
  /**
   * Names of files changed between two commits (`git diff --name-only base..head`).
   * Two-dot form is intentional — we want files reachable from `head` but not `base`,
   * matching the incremental indexer's "what moved since last_indexed_sha?" semantics.
   * Returns an empty array when the two refs resolve to the same commit.
   */
  diffNameOnly(repo: RepoRef, base: string, head: string): Promise<string[]>;
  blame(repo: RepoRef, path: string): Promise<BlameLine[]>;
  log(repo: RepoRef, path?: string): Promise<GitCommit[]>;
  readFile(repo: RepoRef, path: string): Promise<string>;
  clonePathFor(repo: RepoRef): string;
}

// ---------- CodeIndex (ripgrep + tree-sitter) ----------
export interface CodeMatch {
  path: string;
  line: number;
  text: string;
}

export interface CodeSymbol {
  path: string;
  name: string;
  kind: string;
  line: number;
}

export interface CodeReference {
  fromPath: string;
  toSymbol: string;
  line: number;
}

export interface CodeIndex {
  grep(repo: RepoRef, pattern: string): Promise<CodeMatch[]>;
  symbols(repo: RepoRef): Promise<CodeSymbol[]>;
  references(repo: RepoRef, symbol: string): Promise<CodeReference[]>;
}

// ---------- Auth (pluggable; MVP = LocalNoAuthProvider) ----------
export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthWorkspace {
  id: string;
  name: string;
}

export interface AuthProvider {
  currentUser(req: unknown): Promise<AuthUser>;
  currentWorkspace(req: unknown): Promise<AuthWorkspace>;
}

// ---------- Secrets (pluggable; MVP = LocalSecretsProvider) ----------
export type SecretKey =
  | 'OPENAI_API_KEY'
  | 'ANTHROPIC_API_KEY'
  | 'GITHUB_TOKEN'
  | 'DATABASE_URL'
  | (string & {});

export interface SecretsProvider {
  get(key: SecretKey): Promise<string | undefined>;
  /**
   * Persist a secret (BYO key entered via the UI). Optional — read-only
   * providers (e.g. the env-only MVP backend) may omit it.
   */
  set?(key: SecretKey, value: string): Promise<void>;
}

// ---------- Clone files (read-only view of a repo clone) ----------
export type CloneFailReason = 'missing' | 'unreadable' | 'too_large';
export interface CloneFail {
  ok: false;
  reason: CloneFailReason;
}
/**
 * Read-only access to the files of a clone. Reads stay inside `root`; symlinks
 * that leave it, special files, oversized or non-UTF-8 files are reported as a
 * `CloneFail`, never thrown.
 */
export interface CloneFiles {
  /** Repo-relative `/`-separated file paths; null when `root` is not a directory. */
  list(root: string, opts: { skipDirs: readonly string[] }): Promise<string[] | null>;
  /** Size check without reading the content. */
  stat(root: string, rel: string, maxBytes: number): Promise<{ ok: true; sizeBytes: number } | CloneFail>;
  readText(
    root: string,
    rel: string,
    maxBytes: number,
  ): Promise<{ ok: true; text: string; sizeBytes: number } | CloneFail>;
}
