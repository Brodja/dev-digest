import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import type { LLMProvider, GitHubReviewPayload, CiResultItem, AgentManifest } from '@devdigest/shared';
import { reviewPullRequest, toReviewPayload, gateTriggered, countBlockers } from '@devdigest/reviewer-core';
import { listManifestFiles, loadAgentManifest, type ManifestFile } from './manifest.js';
import { loadSkills } from './skills.js';
import { resolvePrContext, type CiEnv, type PrContext } from './context.js';
import { parseUnifiedDiff, scanDiff } from './diff.js';
import { fetchPrDiff, postGithubReview, postPrComment, type FetchLike } from './github.js';
import { buildResultItem } from './artifact.js';
import { RunnerError } from './errors.js';
import { redactSecrets } from './redact.js';

/**
 * `runCi` — the runner's single orchestration entry point. Mirrors the
 * pipeline a local studio review runs (assemblePrompt/wrapUntrusted →
 * completeStructured → groundFindings, all INSIDE `reviewPullRequest`) so CI
 * and local stay in parity: this file never re-implements or hand-rolls any of
 * that — it only resolves CI-specific inputs (manifests, skills, diff, PR
 * context) and hands them to the SAME reviewer-core engine the studio calls,
 * then turns the grounded result into GitHub side effects.
 *
 * Deterministic gate: the GitHub review event + blocker count are computed from
 * `countBlockers`/`gateTriggered` + the manifest's `ci_fail_on` against the
 * GROUNDED findings — never from `review.verdict` (the model's self-report).
 *
 * Order: PR context + manifest list (a failure here writes no file and exits 1;
 * never `[]`, which means "skipped") → diff, once → every agent reviewed in its
 * own `try` → the result file written ONCE → one post per agent, each in its
 * own `try`. One broken agent never stops the others (AC-2).
 */

export type PostAs = 'github_review' | 'pr_comment' | 'none';

/** AC-3 — the first line of every posted body when a PR changes DevDigest or workflow files. */
export const PROTECTED_FILES_WARNING =
  'This PR changes DevDigest files or a workflow. The reviewer came from the base branch and did not read these changes. Check them by hand.';

export interface RunCiDeps {
  /** Directory containing `agents/` and `skills/` (checked-in `.devdigest/`). */
  devdigestDir: string;
  env: CiEnv;
  /** Injected LLM provider — `OpenRouterProvider` in production, a stub in tests. */
  llm: LLMProvider;
  /** How to post the result — `'github_review' | 'pr_comment' | 'none'`. */
  postAs: PostAs;
  /** Absolute path to write the result file (`CiResultFile`) to. */
  resultPath: string;
  fetchImpl?: FetchLike;
  readFile?: typeof readFileSync;
  readDir?: typeof readdirSync;
  writeFile?: typeof writeFileSync;
  now?: () => number;
  /** Job log; every line passes `redactSecrets`. Defaults to `console.log`. */
  log?: (line: string) => void;
  /**
   * Override diff retrieval (tests supply a fixture diff directly instead of
   * hitting the GitHub API). Defaults to `fetchPrDiff` via the GitHub REST API.
   */
  fetchDiff?: (
    ctx: { owner: string; repo: string; prNumber: number },
    token: string,
    fetchImpl: FetchLike,
  ) => Promise<string>;
}

export interface AgentReview {
  slug: string;
  /** The payload as posted (with the AC-3 warning when it applies). */
  payload: GitHubReviewPayload;
  blockers: number;
  gateTriggered: boolean;
  post: 'posted' | 'rejected' | 'none';
}

export interface RunCiResult {
  exitCode: number;
  /** The items written to the result file; null when no file was written. */
  items: CiResultItem[] | null;
  /** One entry per `done` item. */
  reviews: AgentReview[];
  /** True when the gate triggered for any agent. */
  gateTriggered: boolean;
  /** Set when `items` is null. */
  error?: string;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function heading(manifest: AgentManifest | null, slug: string): string {
  return `## ${manifest?.name ?? slug}`;
}

export async function runCi(deps: RunCiDeps): Promise<RunCiResult> {
  const readFile = deps.readFile ?? readFileSync;
  const readDir = deps.readDir ?? readdirSync;
  const writeFile = deps.writeFile ?? writeFileSync;
  const now = deps.now ?? Date.now;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const fetchDiffImpl = deps.fetchDiff ?? fetchPrDiff;
  const sink = deps.log ?? ((line: string) => console.log(line));
  const log = (line: string) => sink(redactSecrets(`[agent-runner] ${line}`, deps.env));

  // 1. PR context and the manifest list. Without them there is nothing to
  //    report on: no file (never `[]`), exit 1.
  let ctx: PrContext;
  let files: ManifestFile[];
  try {
    ctx = resolvePrContext(deps.env, readFile);
    files = listManifestFiles(deps.devdigestDir, { readFile, readDir });
  } catch (err) {
    // Redacted: some HTTP errors quote the Authorization header (see redact.ts).
    return {
      exitCode: 1,
      items: null,
      reviews: [],
      gateTriggered: false,
      error: redactSecrets(messageOf(err), deps.env),
    };
  }

  const githubToken = deps.env.GITHUB_TOKEN;
  const apiKey = deps.env.OPENROUTER_API_KEY;

  // 2. The diff, once. A failure here fails every agent, not the whole run.
  let sharedFailure: string | null = null;
  let warn = false;
  let noEngine = false;
  let diffRaw = '';
  if (deps.postAs !== 'none' && !githubToken) {
    sharedFailure = `GITHUB_TOKEN is required to post as '${deps.postAs}'`;
  } else {
    try {
      const rawDiff = await fetchDiffImpl(ctx, githubToken ?? '', fetchImpl);
      // Dropped before parse: the minified runner bundle would otherwise fail
      // the whole review with a GitHub 422 "diff too large".
      const scan = scanDiff(rawDiff);
      diffRaw = scan.diff;
      warn = scan.touchesProtected;
      noEngine = scan.touchesProtected && scan.keptSections === 0;
    } catch (err) {
      sharedFailure = messageOf(err);
    }
  }
  if (warn) log(PROTECTED_FILES_WARNING);
  if (sharedFailure) log(`the diff or the token is unusable, every agent failed: ${sharedFailure}`);

  const keyMissing = !apiKey;
  if (keyMissing && !noEngine && !sharedFailure) {
    log('OPENROUTER_API_KEY is empty: no model call was made, every review failed');
  }

  // 3. Every agent in its own try.
  const items: CiResultItem[] = [];
  const reviews: AgentReview[] = [];
  const identity = { prNumber: ctx.prNumber, commitSha: ctx.headSha };

  for (const file of files) {
    let manifest: AgentManifest | null = null;
    try {
      if (noEngine) {
        // AC-3 wins over the manifest and key checks (plan §12): a PR that only
        // repairs the manifest must not be blocked by that manifest.
        try {
          manifest = loadAgentManifest(file.path, { readFile });
        } catch {
          manifest = null;
        }
        const payload: GitHubReviewPayload = {
          body: `${PROTECTED_FILES_WARNING}\n\n${heading(manifest, file.slug)}`,
          event: 'COMMENT',
        };
        items.push(
          buildResultItem({
            slug: file.slug,
            agent: manifest?.name ?? file.slug,
            agentVersion: manifest?.version ?? null,
            model: manifest?.model ?? null,
            ...identity,
            review: { findings: [], event: 'COMMENT', costUsd: 0, durationMs: 0 },
          }),
        );
        reviews.push({ slug: file.slug, payload, blockers: 0, gateTriggered: false, post: 'none' });
        continue;
      }

      manifest = loadAgentManifest(file.path, { readFile });
      if (sharedFailure) throw new RunnerError(sharedFailure);
      if (keyMissing) throw new RunnerError('OPENROUTER_API_KEY is empty');
      const skills = loadSkills(deps.devdigestDir, manifest.skills, readFile);
      const diff = parseUnifiedDiff(diffRaw);

      const start = now();
      const outcome = await reviewPullRequest({
        systemPrompt: manifest.system_prompt,
        model: manifest.model,
        diff,
        llm: deps.llm,
        strategy: manifest.strategy,
        skills,
        prDescription: `Title: ${ctx.title}\n\n${ctx.body}`,
        task: `Review PR #${ctx.prNumber}`,
      });
      const durationMs = Math.max(0, now() - start); // the clock may step back

      const reviewPayload = toReviewPayload(outcome.review, {
        failOn: manifest.ci_fail_on,
        diff,
        title: manifest.name,
      });
      const payload = warn
        ? { ...reviewPayload, body: `${PROTECTED_FILES_WARNING}\n\n${reviewPayload.body}` }
        : reviewPayload;
      items.push(
        buildResultItem({
          slug: file.slug,
          agent: manifest.name,
          agentVersion: manifest.version,
          model: manifest.model,
          ...identity,
          review: {
            findings: outcome.review.findings,
            event: reviewPayload.event,
            costUsd: outcome.costUsd,
            durationMs,
          },
        }),
      );
      reviews.push({
        slug: file.slug,
        payload,
        blockers: countBlockers(outcome.review.findings, manifest.ci_fail_on),
        gateTriggered: gateTriggered(outcome.review.findings, manifest.ci_fail_on),
        post: 'none',
      });
    } catch (err) {
      log(`agent ${file.slug} failed: ${messageOf(err)}`);
      items.push(
        buildResultItem({
          slug: file.slug,
          agent: manifest?.name ?? file.slug,
          agentVersion: manifest?.version ?? null,
          model: manifest?.model ?? null,
          ...identity,
        }),
      );
    }
  }

  // 4. The result file, once, before the first post, so a posting failure never
  //    loses the already-computed result.
  writeFile(deps.resultPath, `${JSON.stringify(items, null, 2)}\n`);

  // 5. Post per agent, in the same order, each in its own try.
  let rejectedPosts = 0;
  if (deps.postAs !== 'none') {
    for (const review of reviews) {
      try {
        if (deps.postAs === 'github_review') {
          await postGithubReview(ctx, githubToken as string, review.payload, fetchImpl);
        } else {
          await postPrComment(ctx, githubToken as string, review.payload.body, fetchImpl);
        }
        review.post = 'posted';
      } catch (err) {
        review.post = 'rejected';
        rejectedPosts++;
        log(`posting the result of ${review.slug} failed: ${messageOf(err)}`);
      }
    }
  }

  const anyGate = reviews.some((r) => r.gateTriggered);
  const anyFailed = items.some((i) => i.status === 'failed');
  return {
    exitCode: anyFailed || rejectedPosts > 0 || anyGate ? 1 : 0,
    items,
    reviews,
    gateTriggered: anyGate,
  };
}
