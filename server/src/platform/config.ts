import 'dotenv/config';
import { z } from 'zod';
import { homedir } from 'node:os';
import { join, isAbsolute, resolve } from 'node:path';

/**
 * Central, zod-validated environment config. Loaded once at startup.
 *
 * NOTE: secret keys (OPENAI/ANTHROPIC/OPENROUTER/GITHUB_TOKEN) are deliberately
 * NOT in this schema. Feature code must access secrets through SecretsProvider,
 * never via process.env or AppConfig — the SecretsProvider is the one chokepoint
 * that reads process.env directly (see adapters/secrets/local.ts). Listing them
 * here would be dead config that never reaches AppConfig.
 */
const EnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .default('postgres://devdigest:devdigest@localhost:5432/devdigest'),
  // Memory/RAG embeddings run on OpenAI (text-embedding-3-small, 1536-dim — the
  // pgvector columns are locked to that). Default OFF so the app makes ZERO
  // OpenAI requests; set EMBEDDINGS_ENABLED=true to turn memory retrieval on.
  EMBEDDINGS_ENABLED: z.string().optional(),
  // repo-intel facade (Tier 1). Default ON — reviews get repo skeleton +
  // callers context. Set REPO_INTEL_ENABLED=false to opt out, in which case
  // every consumer degrades to ripgrep-identical behavior (acceptance #10).
  // Note: even when on, sections only populate once the repo is indexed; an
  // unindexed repo degrades gracefully. Per-agent override: agents.repo_intel.
  REPO_INTEL_ENABLED: z.string().optional(),
  // Intent layer: compute the PR intent (one cheap model call) when GET /pulls/:id/intent
  // finds none stored. Default ON; set INTENT_AUTO_COMPUTE=false to compute only on Recompute / review runs.
  INTENT_AUTO_COMPUTE: z.string().optional(),
  // Local debugging aid: the `review.prompt` log adds metadata (per-file diff stats, per-skill
  // tokens, section hashes). Effective only when NODE_ENV=development; never logs text.
  PROMPT_LOG_VERBOSE: z.string().optional(),
  // Project Context: globs (split on ';') that select the documents a repo shows. Unset → defaults
  // (`**/{specs,docs,insights}/**/*.md`, `**/INSIGHTS.md`).
  CONTEXT_DISCOVERY_ROOTS: z.string().optional(),
  // Project Context: token budget for the documents injected into one run.
  CONTEXT_BUDGET_TOKENS: z.coerce.number().int().positive().default(16000),
  // Request context cache (`modules/_shared/context.ts`): how long a resolved workspace+user is
  // reused, in milliseconds. 0 turns the cache off.
  CONTEXT_CACHE_TTL_MS: z.coerce.number().int().nonnegative().default(60000),
  API_PORT: z.coerce.number().int().default(3001),
  // S2 (security hardening) — the API has no authentication, so it
  // binds to loopback by default. Binding anything wider (e.g. 0.0.0.0 inside
  // a container) exposes every route to the network: only do it behind your
  // own access control, and list the hostnames clients will use in
  // API_ALLOWED_HOSTS or the Host check rejects them.
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_ALLOWED_HOSTS: z.string().optional(),
  WEB_PORT: z.coerce.number().int().default(3000),
  DEVDIGEST_CLONE_DIR: z.string().optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // `.env` (and .env.example) ship `LOG_LEVEL=` empty; an empty string is not a
  // valid enum member, so coerce '' → undefined to fall through to the default.
  LOG_LEVEL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  ),
});

export type AppConfig = {
  databaseUrl: string;
  apiPort: number;
  /** Interface the API listens on. Loopback unless API_HOST says otherwise. */
  apiHost: string;
  /**
   * Hostnames (no port, lowercase) accepted in the `Host` header — the
   * DNS-rebinding guard in `platform/local-only.ts`.
   */
  allowedHosts: string[];
  /** Browser origins allowed to call the API (CORS + Origin check). */
  allowedOrigins: string[];
  webPort: number;
  /** Absolute path where repos are cloned (~/.devdigest/workspace by default). */
  cloneDir: string;
  /** Absolute path to the writable secrets store (BYO keys from the UI). */
  secretsPath: string;
  nodeEnv: 'development' | 'test' | 'production';
  logLevel: string;
  /** Allowed CORS origin for the Next.js dev server. */
  webOrigin: string;
  /** Whether memory/RAG embeddings (OpenAI) are enabled. Default false. */
  embeddingsEnabled: boolean;
  /**
   * Whether the repo-intel facade (Tier 1: phantom-gate, callers-in-prompt) is
   * active. Default ON — set REPO_INTEL_ENABLED=false to opt out, in which case
   * every facade method returns its degraded result (`[]`) so consumers behave
   * EXACTLY like the ripgrep-only baseline.
   */
  repoIntelEnabled: boolean;
  /** Whether GET /pulls/:id/intent may call the model when nothing is stored. Default ON. */
  intentAutoCompute: boolean;
  /** Verbose `review.prompt` metadata. Already false unless NODE_ENV=development. */
  promptLogVerbose: boolean;
  /** Project Context discovery globs; empty = use the module defaults. */
  contextRoots: string[];
  /** Token budget for the Project Context block of one run. */
  contextBudgetTokens: number;
  /** How long `getContext` reuses a resolved workspace+user (ms). 0 = no caching. */
  contextCacheTtlMs: number;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(env);
  const cloneDirRaw =
    parsed.DEVDIGEST_CLONE_DIR ?? join(homedir(), '.devdigest', 'workspace');
  const cloneDir = isAbsolute(cloneDirRaw) ? cloneDirRaw : resolve(process.cwd(), cloneDirRaw);
  return {
    databaseUrl: parsed.DATABASE_URL,
    apiPort: parsed.API_PORT,
    apiHost: parsed.API_HOST,
    allowedHosts: [
      'localhost',
      '127.0.0.1',
      '::1',
      ...(parsed.API_ALLOWED_HOSTS ?? '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter((h) => h.length > 0),
    ],
    allowedOrigins: [`http://localhost:${parsed.WEB_PORT}`, `http://127.0.0.1:${parsed.WEB_PORT}`],
    webPort: parsed.WEB_PORT,
    cloneDir,
    secretsPath: join(homedir(), '.devdigest', 'secrets.json'),
    nodeEnv: parsed.NODE_ENV,
    logLevel: parsed.LOG_LEVEL ?? (parsed.NODE_ENV === 'test' ? 'silent' : 'info'),
    webOrigin: `http://localhost:${parsed.WEB_PORT}`,
    embeddingsEnabled: parsed.EMBEDDINGS_ENABLED === 'true',
    repoIntelEnabled: parsed.REPO_INTEL_ENABLED !== 'false',
    intentAutoCompute: parsed.INTENT_AUTO_COMPUTE !== 'false',
    promptLogVerbose: parsed.NODE_ENV === 'development' && parsed.PROMPT_LOG_VERBOSE === 'true',
    contextRoots: (parsed.CONTEXT_DISCOVERY_ROOTS ?? '')
      .split(';')
      .map((g) => g.trim())
      .filter((g) => g.length > 0),
    contextBudgetTokens: parsed.CONTEXT_BUDGET_TOKENS,
    contextCacheTtlMs: parsed.CONTEXT_CACHE_TTL_MS,
  };
}
