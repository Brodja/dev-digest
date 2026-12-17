import { z } from 'zod';
import { Verdict, Finding } from './findings.js';
import { Conformance, Provider, CiFailOn } from './knowledge.js';

/**
 * A4 — Eval / CI / Compose / Conformance API contracts (L06).
 *
 * These EXTEND the barrel; they do not modify existing contract files. The base
 * `EvalRun`, `EvalCase`, `EvalOwnerKind`, `Conformance` live in `knowledge.ts`;
 * here we add the *API-facing* request/response shapes (records persisted in
 * `eval_runs`, `composed_reviews`, `ci_installations`, `ci_runs`,
 * `conformance_checks`) plus the eval-dashboard aggregate.
 */

// ===========================================================================
// Eval — case input + persisted run record + dashboard
// ===========================================================================

// ===========================================================================
// Compose Review
// ===========================================================================

export const ComposeReviewInput = z.object({
  /** Finding ids to fold into the draft (optional — body may be hand-written). */
  finding_ids: z.array(z.string()).default([]),
  /** Editable markdown body. If omitted, the server composes one from findings. */
  body: z.string().nullish(),
  verdict: Verdict.default('comment'),
  /** When true, attach selected findings as inline comments (path+line+body). */
  inline_comments: z.boolean().default(false),
});
export type ComposeReviewInput = z.infer<typeof ComposeReviewInput>;
/** Caller-facing input type — `.default()` fields stay optional (web hooks). */
export type ComposeReviewInputBody = z.input<typeof ComposeReviewInput>;

/** A persisted composed review (mirrors the `composed_reviews` row). */
export const ComposedReview = z.object({
  id: z.string(),
  pr_id: z.string(),
  body: z.string(),
  verdict: Verdict.nullable(),
  posted_at: z.string().nullable(),
  github_review_id: z.string().nullable(),
});
export type ComposedReview = z.infer<typeof ComposedReview>;

/** A preview (no GitHub side-effect) of what would be posted. */
export const ComposeReviewPreview = z.object({
  body: z.string(),
  verdict: Verdict,
  inline_comments: z.array(
    z.object({ path: z.string(), line: z.number().int(), body: z.string() }),
  ),
});
export type ComposeReviewPreview = z.infer<typeof ComposeReviewPreview>;

// ===========================================================================
// Export-to-CI
// ===========================================================================

/**
 * AgentManifest — the agent contract shared by the studio and the CI runner.
 *
 * The studio WRITES this shape to `.devdigest/agents/<slug>.yaml`; the
 * agent-runner READS it. Keeping one Zod schema for both ends guarantees the
 * formats never drift. `skills` are names resolved to `.devdigest/skills/<name>.md`.
 */
export const AgentManifest = z.object({
  name: z.string().min(1),
  /** Agent version at export. */
  version: z.number().int().min(1),
  provider: Provider.default('openrouter'),
  model: z.string().min(1),
  system_prompt: z.string(),
  // Tolerate both a missing key and an explicit `null` (YAML `skills:` with no
  // value parses to null, which `.default([])` does NOT catch) — normalize both
  // to an empty array so manifests without skills validate cleanly.
  skills: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  strategy: z.enum(['auto', 'single-pass', 'map-reduce']).default('auto'),
  // CI gate policy (see CiFailOn) — when the posted review should BLOCK
  // (REQUEST_CHANGES + fail the check) vs just comment. Default: block on critical.
  ci_fail_on: CiFailOn.default('critical'),
});
export type AgentManifest = z.infer<typeof AgentManifest>;
/** Caller-facing input type — `.default()` fields stay optional. */
export type AgentManifestInput = z.input<typeof AgentManifest>;

/** One item of `devdigest-result.json` — the runner writes one per agent. */
export const CiResultItem = z.object({
  /** File name of the manifest without extension. */
  slug: z.string(),
  /** Agent name; the slug when the manifest is invalid. */
  agent: z.string(),
  agent_version: z.number().int().nullable(),
  status: z.enum(['done', 'failed']),
  model: z.string().nullable(),
  /** From the findings and the level, never from the model; null when `failed`. */
  verdict: Verdict.nullable(),
  findings_count: z.number().int().min(0).nullable(),
  critical: z.number().int().min(0).nullable(),
  warning: z.number().int().min(0).nullable(),
  suggestion: z.number().int().min(0).nullable(),
  cost_usd: z.number().min(0).nullable(),
  duration_ms: z.number().int().min(0).nullable(),
  pr_number: z.number().int(),
  commit_sha: z.string().regex(/^[0-9a-f]{40}$/),
  runner_version: z.string(),
});
export type CiResultItem = z.infer<typeof CiResultItem>;

/** `devdigest-result.json` is an array of items; `[]` means "skipped". */
export const CiResultFile = z.array(CiResultItem);
export type CiResultFile = z.infer<typeof CiResultFile>;

export const CiPostAs = z.enum(['github_review', 'pr_comment', 'none']);
export type CiPostAs = z.infer<typeof CiPostAs>;

/** Request body of the preview. With neither setting sent the API reads the newest export. */
export const CiPreviewInput = z.object({
  repo_id: z.string().uuid(),
  reopened: z.boolean().optional(),
  post_as: CiPostAs.optional(),
});
export type CiPreviewInput = z.infer<typeof CiPreviewInput>;

export const CiPreviewFile = z.object({
  path: z.string(),
  /** Null for runner files. */
  contents: z.string().nullable(),
  editable: z.boolean(),
  size_bytes: z.number().int(),
});
export type CiPreviewFile = z.infer<typeof CiPreviewFile>;

export const CiPreview = z.object({
  files: z.array(CiPreviewFile),
  reopened: z.boolean(),
  post_as: CiPostAs,
  /** True when the workflow text is an earlier hand edit. */
  workflow_edited: z.boolean(),
});
export type CiPreview = z.infer<typeof CiPreview>;

/** Request body of export and zip. */
export const CiExportInput = z.object({
  repo_id: z.string().uuid(),
  reopened: z.boolean(),
  post_as: CiPostAs,
  /** Workflow text to ship, as left in the editor. */
  workflow: z.string().min(1).max(65536),
});
export type CiExportInput = z.infer<typeof CiExportInput>;

export const CiRunStatus = z.enum(['running', 'succeeded', 'failed', 'skipped']);
export type CiRunStatus = z.infer<typeof CiRunStatus>;

/** A persisted CI installation (mirrors `ci_installations`). */
export const CiInstallation = z.object({
  id: z.string().uuid(),
  agent_id: z.string().uuid(),
  repo_id: z.string().uuid(),
  /** `owner/name` */
  repo: z.string(),
  /** File name of the manifest. */
  slug: z.string(),
  agent_version: z.number().int(),
  outdated: z.boolean(),
  pr_url: z.string().nullable(),
  installed_at: z.string(),
  updated_at: z.string(),
  last_run: z
    .object({
      status: CiRunStatus,
      ran_at: z.string(),
      github_url: z.string().nullable(),
    })
    .nullable(),
});
export type CiInstallation = z.infer<typeof CiInstallation>;

/** Response of the export. */
export const CiExport = z.object({
  result: z.enum(['created', 'updated', 'unchanged']),
  /** Null only for `unchanged` without an open PR. */
  pr_url: z.string().nullable(),
  installation: CiInstallation,
});
export type CiExport = z.infer<typeof CiExport>;

/** Why a row is `failed`; set only for `failed`. */
export const CiRunReason = z.enum(['agent_failed', 'no_result', 'invalid_result', 'cancelled']);
export type CiRunReason = z.infer<typeof CiRunReason>;

/** One row per workflow run and agent (or one for a whole workflow run). */
export const CiRun = z.object({
  id: z.string().uuid(),
  /** `owner/name` */
  repo: z.string(),
  /** Null when GitHub names no PR. */
  pr_number: z.number().int().nullable(),
  /** Null without an installation, or for a row of a whole workflow run. */
  agent_id: z.string().uuid().nullable(),
  /** Name from the result file; null for a row of a whole workflow run. */
  agent: z.string().nullable(),
  status: CiRunStatus,
  reason: CiRunReason.nullable(),
  /** Null unless `succeeded`. */
  verdict: Verdict.nullable(),
  findings_count: z.number().int().min(0).nullable(),
  cost_usd: z.number().nullable(),
  duration_ms: z.number().int().nullable(),
  /** Start of the workflow run. */
  ran_at: z.string(),
  github_url: z.string(),
  commit_sha: z.string(),
  model: z.string().nullable(),
  agent_version: z.number().int().nullable(),
  runner_version: z.string().nullable(),
});
export type CiRun = z.infer<typeof CiRun>;

/** Response of `POST /ci-runs/refresh` and `GET /ci-runs`. */
export const CiRunList = z.object({
  runs: z.array(CiRun).max(100),
  /** Repositories the refresh could not read; `code` is one of the `github_*` codes. */
  errors: z.array(z.object({ repo: z.string(), code: z.string(), message: z.string() })),
});
export type CiRunList = z.infer<typeof CiRunList>;

/** Query of `GET /ci-runs`. */
export const CiRunsQuery = z.object({
  agent_id: z.string().uuid().optional(),
});
export type CiRunsQuery = z.infer<typeof CiRunsQuery>;

// ===========================================================================
// Conformance (PRD ↔ PR) — API record (the analysis shape is `Conformance`)
// ===========================================================================

/** Request body for `POST /pulls/:id/conformance`. */
export const ConformanceInput = z.object({
  /** Spec path/id to compare against; if omitted, the first available spec. */
  spec: z.string().nullish(),
  provider: z.enum(['openai', 'anthropic', 'openrouter']).nullish(),
  model: z.string().nullish(),
});
export type ConformanceInput = z.infer<typeof ConformanceInput>;

/** A persisted conformance check (mirrors `conformance_checks` + the report). */
export const ConformanceReport = z.object({
  id: z.string(),
  pr_id: z.string(),
  report: Conformance,
});
export type ConformanceReport = z.infer<typeof ConformanceReport>;

// ===========================================================================
// Hooks (Secret-Leak + Phantom-API detectors) — emit grounding-exempt findings
// ===========================================================================

export const HookKind = z.enum(['secret_leak', 'phantom']);
export type HookKind = z.infer<typeof HookKind>;

/** Result of running the built-in detectors over a PR. */
export const HookScanResult = z.object({
  pr_id: z.string(),
  review_id: z.string().nullable(),
  findings: z.array(Finding),
});
export type HookScanResult = z.infer<typeof HookScanResult>;
