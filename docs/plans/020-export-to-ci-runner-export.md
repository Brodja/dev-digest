# Plan 020 — Export to CI, P1: runner and export API
Status: approved · Date: 2026-12-16 · Mode: single-agent · Branch: feat/export-to-ci
Spec: SPEC-2026-12-15-export-to-ci · Path: [specs/2026-12-15-export-to-ci.md](../../specs/2026-12-15-export-to-ci.md) · Spec status at planning: approved (2026-12-15)

## 1. Goal
The CI runner reviews a PR with every exported agent and writes one result array. The new `ci` module delivers the export (manifest, skills, safe workflow, runner files) as a preview, a PR from `devdigest/ci` or a zip, and tells when an installation is outdated.

## 2. Acceptance criteria (from the spec)
- **AC-1** every manifest, one post each, one array; **AC-2** a broken agent does not stop the others; **AC-3** warning on DevDigest or workflow changes
- **AC-4** workflow rules; **AC-5** (part) fork PRs do not run; **AC-6** (part) skip without a runner on the base branch
- **AC-7** preview; **AC-8** two refusals; **AC-9** one commit and a PR; **AC-10** re-export, slug; **AC-11** settings of the newest export; **AC-12** zip; **AC-13** GitHub failures; **AC-14** installations, outdated
- **NFR-1** (part) model calls; **NFR-2** (part) secrets; **NFR-3** equal copies, new migration only
- **C-1** manifest · **C-2** result file · **C-3**, **C-4** preview · **C-5**, **C-6** export · **C-7** installation · **C-10** error codes
- **U-1** PR text → AC-1 · **U-2** files changed by a PR → AC-3 · **U-4** wizard input → AC-9

## 3. Out of scope
The spec's non-goals.
- **Plan 021 (P2):** AC-15…AC-20, NFR-4, C-8, C-9, C-11, U-3; the integration halves of AC-5 (fork run → no row, no artifact request) and AC-6 (`[]` → a `skipped` row); the refresh part of NFR-1; every writer of `ci_runs`.
- **Plan 022 (P3):** AC-21…AC-28, NFR-5, NFR-6, U-5, the live check.

## 4. Context
`CI/` = `server/src/modules/ci/` (new). `SH/` = `server/src/vendor/shared/`.
- `agent-runner/src/manifest.ts:40-43` throws on two manifests; `run.ts:127` puts the PR title into `task`, outside the untrusted block; `run.ts:168-174` turns any failure into "no artifact"; `diff.ts:39-40` looks only at the new path, so a rename out of `.devdigest/` goes unnoticed.
- `agent-runner/dist` is git-ignored: `index.js` (31 730 lines), `300.index.js`, `package.json`. The copy on disk is the OLD runner (`dist/index.js:31189`, "Expected exactly one agent manifest").
- `SH/contracts/eval-ci.ts:61-167` is the template CI block. Only `agent-runner` reads it (`AgentManifest`, `CiResultArtifact`); Grep finds no reader of the dropped fields in client, server, mcp-server or tests. The client copy differs in `AgentManifest` (absent) and `ConformanceInput` (`:148`, no reader); its `knowledge.ts:291,303` has `Provider` and `CiFailOn`.
- `server/src/db/schema/ci.ts:4-26`: no code or seed uses the two tables. `repos.default_branch` is always `main` (`schema/repos.ts:15`, no import sets it), so the real one must come from GitHub.
- `server/src/adapters/github/octokit.ts:264-330` `commitFiles` (no caller) always adds to an existing branch, with `force`, and reads every `getRef` error as "no branch" (`:282`).
- `server/src/platform/container.ts:261` `cloneFiles` lists and reads text files of any folder; `:286-293` `github()` throws `ConfigError` without a token. `server/src/app.ts:176-178` sends `AppError.details` to the client.
- `server/src/modules/agents/repository.ts:242` `activeSkillsForAgent`. Skill names are kebab-case and unique per workspace (`modules/_shared/skill-fields.ts:10`): safe file names.
- YAML: only `agent-runner` declares `yaml`. The server has `yaml@2.9.1` undeclared, through `docker-compose` (`server/pnpm-lock.yaml:2653,3804`).
- INSIGHTS: agent-runner 2026-12-15 (ship `dist/package.json`; redact; smoke run exits 1), 2026-07-08 (`DEVDIGEST_POST_AS`); server 2026-12-04 (drop `details`), 2026-12-10 (structural types in `helpers.ts`), 2026-12-03 (CRLF, no `Set-Content`).
- Research, 2026-12-16: `actions/checkout` v7.0.1 = `3d3c42e5aac5ba805825da76410c181273ba90b1`, `actions/upload-artifact` v7.0.2 = `cf430e030ddbb5b0abf93d22962f4752f3646cd9`, both node24. `hashFiles` works in a step `if`, gives '' for no match, matches in dot folders.

## 5. Architecture fit
| Place | Ring | Task |
|-------|------|------|
| `eval-ci.ts` ×2, `agent-runner/src/` | ports, runner | T1, T2 |
| `db/schema/ci.ts`, a migration | infrastructure | T3 |
| `SH/adapters.ts`, `adapters/{github,archive}/`, `container.ts` | ports, adapters, root | T4 |
| `CI/`, `modules/index.ts` | application, infrastructure, transport | T5, T6 |

## 6. Contracts & data
`eval-ci.ts`: fields, types and nullability exactly as in the spec's C tables.
```ts
AgentManifest                        // C-1: + version: int >= 1, required; the other fields stay
CiResultItem, CiResultFile = CiResultItem[]      // C-2; commit_sha /^[0-9a-f]{40}$/; [] = skipped
CiPostAs, CiPreviewInput, CiPreviewFile, CiPreview                    // C-3, C-4
CiExportInput { …; workflow: string 1..65536 }, CiExport              // C-5, C-6
CiRunStatus = 'running' | 'succeeded' | 'failed' | 'skipped'
CiInstallation { …; last_run: { status; ran_at; github_url } | null } // C-7
```
Removed: `CiTarget`, `CiFile`, `CiExportInputBody`, `CiRun`, `CiResultArtifact`. Plan 021 adds C-8, C-9, C-11.

`SH/adapters.ts`:
```ts
GitHubClient.getDefaultBranch(repo: RepoRef): Promise<string>
CommitFilesPayload += from: 'branch' | 'base'   // on top of `branch`, or rebuild it from the current commit of `base`
GitHubClient.commitFiles(...): Promise<{ branch: string; committed: boolean }>   // false = same tree, no ref touched
ArchiveWriter { zip(files: CommitFile[]): Uint8Array }
```
Schema, only additions:
- `ci_installations`: not null `repo_id` (→ repos, CASCADE), `slug`, `agent_version`, `reopened`, `post_as`, `config_hash`, `updated_at` (default now); nullable `workflow` (only a hand edit) and `pr_url`. Unique (agent_id, repo_id) and (repo_id, slug). `repo` and `target_type` stay: the code writes `owner/name` and `gha`.
- `ci_runs`: `repo_id` (→ repos, CASCADE, not null), `agent_id` (→ agents, SET NULL), index (repo_id, ran_at). `last_run` needs both; Plan 021 adds the rest.

Routes: the first four of the spec's table.

## 7. Data flow (export)
1. Checks (agent, repository, provider, runner) → default branch name → open PR of `devdigest/ci`?
2. Open PR: parent = head of `devdigest/ci`. No open PR: parent = current head of the default branch.
3. Same tree as the parent → `unchanged`, no commit. Else one commit, only `devdigest/ci` moves → `updated`, or open the PR → `created`.
4. Save the installation last: a GitHub failure before it stores and changes nothing (AC-13).

## 8. Tasks
#### T1 — Contract module in both copies, and the result file as an array
- **Surface:** agent-runner, backend, client (contract copy) · **AC:** C-1, C-2, C-3, C-4, C-5, C-6, C-7, NFR-3
- **Owns:** `server/src/vendor/shared/contracts/eval-ci.ts`, `client/src/vendor/shared/contracts/eval-ci.ts`, `agent-runner/src/artifact.ts`, `agent-runner/src/context.ts`, `agent-runner/src/run.ts`, `agent-runner/src/index.ts`, `agent-runner/src/run.test.ts`, `agent-runner/src/manifest.test.ts`
- **Depends on:** —
- **Skills:** zod, security
- **INSIGHTS:** server 2026-12-03
- **Steps:**
  1. Server copy: replace `:58-167` with the §6 shapes; leave the Compose, Conformance and Hooks blocks. Then copy the whole file over the client copy (`cp`): same bytes, same line ends.
  2. `artifact.ts`: build a `CiResultItem`. Verdict = the event of `toReviewPayload` in lower case, never the model's. Counts, cost, duration and verdict are null when `failed`.
  3. `context.ts`: `headSha` from `pull_request.head.sha`; not 40 hex characters → `RunnerError`.
  4. `run.ts`, `index.ts`: write an array with the one item (T2 makes it many).
  5. The new `version`, `head.sha` and array break the fixtures of the two test files: adapt them, add no new cases.
- **Acceptance:** - [ ] the format changes in the runner and in both copies in this one task - [ ] fields = C-1…C-7
- **Verify:** `git diff --no-index --exit-code server/src/vendor/shared/contracts/eval-ci.ts client/src/vendor/shared/contracts/eval-ci.ts` · `pnpm -C agent-runner exec vitest run src/run.test.ts src/manifest.test.ts`

#### T2 — Runner: every manifest, isolated failures, the DevDigest warning
- **Surface:** agent-runner · **AC:** AC-1, AC-2, AC-3, C-1, C-2, NFR-1, NFR-2, U-1, U-2
- **Owns:** `agent-runner/src/run.ts`, `agent-runner/src/index.ts`, `agent-runner/src/manifest.ts`, `agent-runner/src/diff.ts`, `agent-runner/src/run.test.ts`, `agent-runner/src/manifest.test.ts`, `agent-runner/AGENTS.md`, `agent-runner/README.md`
- **Depends on:** T1
- **Skills:** zod, security
- **INSIGHTS:** agent-runner 2026-12-15
- **Steps:**
  1. `manifest.ts`: all `*.yaml` / `*.yml` by file name, each with its slug (the name without extension). No folder or no file → `RunnerError`.
  2. `runCi` order: PR context, manifest list → diff, once → per agent in its own `try`: manifest, skills, `reviewPullRequest`, item → write the file once → post per agent in the same order, each in its own `try`.
  3. No PR context or no manifest: print `FAILED`, exit 1, write no file (never `[]`, which means "skipped").
  4. All agents are `failed` when the diff cannot be read, or `GITHUB_TOKEN` is missing while posting is on. Empty `OPENROUTER_API_KEY`: the log names it, the engine is never called, every review that needs the model is `failed`.
  5. A failed item: `agent` = the name, or the slug when the manifest is invalid; version and model when known. A rejected post leaves its item `done`.
  6. Exit 1 when an item is `failed`, a post was rejected or `gateTriggered` is true for any agent; else 0.
  7. Engine input: `task` = `Review PR #<n>`; `prDescription` = `Title: <title>`, an empty line, the body. Skills stay `trusted: false`.
  8. `diff.ts`: report a `diff --git` header with `.devdigest/` or `.github/workflows/` on either side (renames, quoted paths). A section is dropped when its new path is there.
  9. Then the AC-3 warning is the first line of every posted body and is logged. No other section left → no engine call; every agent gets `comment`, 0 findings, cost and duration 0, and posts the warning and its heading. This check comes before the key and manifest checks (§12).
  10. New dependency `log` (default `console.log`); every line passes `redactSecrets`; never log an error object.
  11. Adapt the fixtures this breaks (the key in the env, the "exactly one" case, the parity test with the moved title). Update `AGENTS.md:13-16,33-34` and `README.md:15-32,94,110-115`: AC-2 replaces "a failure writes no artifact".
- **Acceptance:** - [ ] the file is on disk before the first post - [ ] it holds no finding text and no error text - [ ] `reviewer-core/` is unchanged
- **Verify:** `pnpm -C agent-runner exec vitest run`

#### T3 — Schema and migration
- **Surface:** backend · **AC:** NFR-3, AC-9, AC-10, AC-11, AC-14, C-7
- **Owns:** `server/src/db/schema/ci.ts`, `server/src/db/migrations/` (generated: one SQL file, its snapshot, the journal)
- **Depends on:** —
- **Skills:** drizzle-orm-patterns, postgresql-table-design
- **INSIGHTS:** —
- **Steps:** 1. Make the §6 changes; drop nothing (a drop next to an add makes drizzle-kit ask about a rename). 2. Run `pnpm -C server db:generate`; never hand-edit its output or `0000`–`0016`.
- **Acceptance:** - [ ] one new `0017_*.sql` without DROP - [ ] a second `db:generate` reports no change
- **Verify:** `pnpm -C server db:generate` · `git status --short server/src/db/migrations`

#### T4 — GitHub port and zip writer
- **Surface:** backend · **AC:** AC-9, AC-10, AC-12, AC-13
- **Owns:** `server/src/vendor/shared/adapters.ts`, `server/src/adapters/github/octokit.ts`, `server/src/adapters/mocks.ts`, `server/src/adapters/archive/fflate.ts`, `server/src/platform/container.ts`
- **Depends on:** —
- **Skills:** onion-architecture, security
- **INSIGHTS:** server 2026-12-03
- **Steps:**
  1. Port changes of §6. `getDefaultBranch` = `repos.get` → `default_branch`.
  2. `commitFiles`:
     - `branch === base` → throw before any request. Only `heads/<branch>` is created or updated; `base` is only read.
     - Parent = head of `branch` (`from: 'branch'`) or current head of `base` (`from: 'base'`). Create the tree on the parent's tree; the same tree SHA → `committed: false`, no commit, no ref call.
     - Else one commit with that single parent. `'branch'` → `updateRef` without force; `'base'` → `updateRef` with force, or `createRef` when the branch does not exist.
     - Only a 404 of `getRef` means "no branch"; rethrow any other error.
     - An empty file (`memory.jsonl`) goes in through `createBlob` and its `sha`, the others as inline `content`.
  3. `FflateArchiveWriter` next to the reader: UTF-8 bytes of `contents`.
  4. `container.ts`: the getter `archiveWriter` is the last member of the class; its field and imports are last in their groups.
  5. `mocks.ts`: only `MockGitHubClient` and its options get `getDefaultBranch` (default `main`) and `committed` (default true).
- **Acceptance:** - [ ] no code path writes `heads/<base>` - [ ] `mocks.ts` differs only in `MockGitHubOptions` and `MockGitHubClient`
- **Verify:** `pnpm -C server exec vitest run test/adapters.test.ts test/archive-adapter.test.ts`

#### T5 — Pure core: workflow, manifest, slug, hash, error mapping
- **Surface:** backend · **AC:** AC-4, AC-5, AC-6, AC-7, AC-10, AC-13, AC-14, C-1, C-10, NFR-2, U-1, U-2
- **Owns:** `server/src/modules/ci/constants.ts` *new*, `server/src/modules/ci/workflow.ts` *new*, `server/src/modules/ci/helpers.ts` *new*, `server/src/modules/ci/errors.ts` *new*, `server/package.json`, `server/pnpm-lock.yaml`
- **Depends on:** T1
- **Skills:** onion-architecture, security, zod
- **INSIGHTS:** server 2026-12-10, 2026-12-04
- **Steps:**
  1. `git ls-files -v server/package.json` must print `H` (`TESTING.md:115`: a skip-worktree copy would hide the change), else stop and report. Then `pnpm -C server add -D yaml@^2.9.1`. Only tests import it.
  2. `constants.ts`: branch, PR title `Add DevDigest CI review`, a fixed PR body (merge it, then add the secret `OPENROUTER_API_KEY`), file paths, the two pins of §4, the folder `agent-runner/dist` resolved from `import.meta.url` with `fileURLToPath`.
  3. Check both pins with `git ls-remote` (Verify); on a difference stop and report.
  4. `workflow.ts`, `renderWorkflow({ reopened, postAs })`:
     - `on.pull_request.types` = `opened`, `synchronize` (+ `reopened`); `permissions` = `contents: read`, `pull-requests: write`; `concurrency` = a group with the PR number, `cancel-in-progress: true`;
     - one job: `ubuntu-latest`, `timeout-minutes: 15`, `if: github.event.pull_request.head.repo.full_name == github.repository`;
     - checkout by SHA, `ref: ${{ github.event.pull_request.base.ref }}` (the branch, not `base.sha`: D3), `persist-credentials: false`;
     - runner step `if: hashFiles('.devdigest/runner/index.js') != ''`, `run: node .devdigest/runner/index.js`; only its `env` holds `OPENROUTER_API_KEY`, next to `GITHUB_TOKEN` and `DEVDIGEST_POST_AS`;
     - skip step with the opposite `if`: the notice of AC-6, then `[]` into `devdigest-result.json`;
     - upload by SHA, `if: always()`, name `devdigest-result-${{ github.run_attempt }}`.
  5. `helpers.ts`: `slugify` (lower case, others than `a-z0-9` → `-`, trimmed; empty → `agent`); `freeSlug(base, taken)` → `-2`, `-3`, …; `renderManifest`: one `key: value` line per C-1 field, the value as `JSON.stringify` (valid YAML, no runtime dependency); `configFiles` = the manifest, then one file with the body per active skill; `configHash` = SHA-256 of these names and texts without the slug.
  6. `errors.ts`, `toExportError(step: 'read' | 'commit' | 'pr', err)` → `AppError` without `details`:
     - 401 → `github_token_missing`, "The GitHub token is invalid or expired";
     - 429, or 403 with a rate limit (`x-ratelimit-remaining: 0`, `retry-after` or the message) → `github_unavailable`, "rate limit";
     - 403, 404 → `github_permission_missing` with both token columns of the AC-13 table for that step (commit: "workflow" in the message narrows it);
     - timeout, network error, 5xx, any other status → `github_unavailable` with a fixed reason ("timeout", "network error", "GitHub answered <status>"). GitHub's raw text never goes out: it can quote the token.
- **Acceptance:** - [ ] no I/O, no `db/schema`, no `yaml` import in these files - [ ] the lockfile only declares `yaml` - [ ] NFR-2: the generated files hold no secret value, the workflow only references to `secrets`; no error of `toExportError` holds GitHub's text
- **Verify:** `git ls-remote https://github.com/actions/checkout refs/tags/v7.0.1` · `git ls-remote https://github.com/actions/upload-artifact refs/tags/v7.0.2`

#### T6 — Repository, service, routes
- **Surface:** backend · **AC:** AC-7, AC-8, AC-9, AC-10, AC-11, AC-12, AC-13, AC-14, C-3, C-4, C-5, C-6, C-7, C-10, NFR-1, NFR-2, U-4
- **Owns:** `server/src/modules/ci/repository.ts` *new*, `server/src/modules/ci/service.ts` *new*, `server/src/modules/ci/routes.ts` *new*, `server/src/modules/index.ts`
- **Depends on:** T3, T4, T5
- **Skills:** onion-architecture, drizzle-orm-patterns, fastify-best-practices, zod, security
- **INSIGHTS:** server 2026-12-04, 2026-12-03
- **Steps:**
  1. `repository.ts`: repository by workspace and id; installation by agent and repository; slugs of other agents there; the newest installation there (`updated_at`); `save` = upsert on (agent_id, repo_id) that never changes `slug` or `installed_at` and keeps `pr_url` when there is no new link; list with `last_run` = the newest `ci_runs` row of that repository whose `agent_id` is this agent or null.
  2. `service.ts`: one `prepare` for preview, export and zip, in this order: 404 agent, 404 repository, `provider_not_supported`, `runner_not_built`. Runner files: `container.cloneFiles`, sorted, no size cap; no folder, `index.js` or `package.json`, or an unreadable file → "The CI runner is not built. Run: pnpm -C agent-runner build". The same function builds the files of all three, in the order of AC-7, with the stored slug or `freeSlug`.
  3. Preview: no setting sent → those of the newest export there with its stored `workflow` (`workflow_edited: true`), else `false` and `github_review`. A setting sent → generated text, the other takes its default. Preview, zip and list never call `container.github()`.
  4. Export: §7; `ConfigError` of `container.github()` → `github_token_missing`; each port call goes through `toExportError` (`findOpenPr`, `openPullRequest` = `pr`). Save last, also for `unchanged`; store `workflow` only when it differs from `renderWorkflow` of the sent settings.
  5. Zip: `container.archiveWriter`, `application/zip` as an attachment, nothing stored.
  6. List: `outdated` = the stored `config_hash` differs from `configHash` now, also for an agent whose provider changed.
  7. `routes.ts`: four routes with `IdParams`, `getContext`, §6 schemas. `modules/index.ts`: own import and entry `ci` at the end of both lists.
- **Acceptance:** - [ ] nothing is stored before the last GitHub call has succeeded - [ ] no route here resolves an LLM - [ ] no import from another module's files - [ ] NFR-2: neither secret reaches a file, an answer or an API log line, also when GitHub's error quotes the token
- **Verify:** `pnpm -C server exec vitest run test/routes-smoke.test.ts`

## 9. Verification
- `pnpm -C agent-runner typecheck` · `pnpm -C agent-runner test`
- `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · `pnpm -C server exec vitest run .it.test` (Docker)
- `pnpm -C client typecheck` · `pnpm -C client test` · `pnpm -C mcp-server typecheck` · `pnpm -C mcp-server test`
- `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs`: 0 errors, ≤ 20 warnings
- NFR-3, C-2: `git diff --no-index --exit-code server/src/vendor/shared/contracts/eval-ci.ts client/src/vendor/shared/contracts/eval-ci.ts` prints nothing
- Feature A untouched: `git diff --name-only HEAD -- reviewer-core mcp-server server/src/modules/reviews server/src/modules/multi-agent server/src/modules/pulls server/src/db/schema/runs.ts server/src/vendor/shared/contracts/observability.ts server/src/vendor/shared/contracts/platform.ts server/src/vendor/shared/contracts/review-api.ts client/src/app/repos` prints nothing
- Bundle, at the end of the run: `pnpm -C agent-runner build`, then the smoke run without `.devdigest`, from the repository root: `node agent-runner/dist/index.js` → prints `FAILED`, exit 1. Build again after every later runner change: `runner_not_built` sees only missing files, not an old `dist/`.
- Baseline: known Windows failures of the server unit suite (`checks.mjs baseline`).
- manual (stack): apply the migration to this worktree's database — `pnpm -C server db:migrate`
- manual (stack), no model call: on the fork of the demo repository export twice — `curl -X POST http://localhost:<API_PORT>/agents/<id>/export-ci` → `created` (GitHub accepts the empty `memory.jsonl`), then `unchanged`

## 10. Handoff
- test-writer: server side only (the client just gets the contract copy). New in `server/test/`: `ci-workflow.test.ts`, `github-commit.test.ts`, `ci-export.it.test.ts`, `ci-installations.it.test.ts`, `ci-migration.it.test.ts`; runner tests next to the code. Inject the runner folder as an in-memory `overrides.cloneFiles` (CI has no `agent-runner/dist`). `github-commit.test.ts` runs the real `OctokitGitHubClient` over an in-memory `octokit`. "Verify" = the spec's Verify hint.
  - **H1** AC-1, U-1 — unit — Verify; files `b.yaml`, `a.yaml` → order a, b; `pr_comment` → 2 comments; the file exists at the first post
  - **H2** AC-2 — unit — Verify; an unreadable diff → all `failed`; no manifest → exit 1, `FAILED`, no file
  - **H3** AC-3, U-2 — unit — Verify; a rename out of `.devdigest/` warns; the log has the warning with mode `none`; only workflow files with an empty key → `comment`, exit 0
  - **H4** AC-4 — unit — the text parsed with `yaml`, 3 posting modes × with/without `reopened`; one named assertion per rule on the parsed object, no search in the whole text: (1) the only trigger and its types; (2) the exact `permissions`, none on the job; (3) one checkout, `ref` = the base branch, no PR head in any `with` or `run`, `persist-credentials` is `false`; (4) every `uses` ends in 40 hex characters; (5) over all nodes, `OPENROUTER_API_KEY` only in the `env` of the runner step; (6) no `run` holds `${{`; (7) 15 minutes, group with the PR number, cancel on; (8) upload with `always()`, the attempt in the name
  - **H5** AC-5 — unit — one job, its `if` = the same-repository condition
  - **H6** AC-6 — unit — two steps test `.devdigest/runner/index.js` with opposite conditions; the skip step has the notice, writes `[]`, has no key
  - **H7** AC-7 — integration — Verify; 0 GitHub calls, the file order, an agent without skills
  - **H8** AC-8 — integration — Verify; the second message names the command
  - **H9** AC-9, U-4 — integration — Verify; the base is what GitHub reports (`develop`); an unknown repository → 404; 65 537 characters → 422
  - **H10** AC-10 — unit, integration — real adapter: the parent with and without an open PR (after the default branch moved on); same tree → no commit, no ref call; no ref call ever names the default branch; a 403 of `getRef` is not "no branch". API: Verify; a name without Latin letters → `agent`
  - **H11** AC-11 — integration — Verify; one field sent → generated text, the other at its default
  - **H12** AC-12 — integration — Verify; bytes equal the recorded commit, the empty file included
  - **H13** AC-13 — integration — every step × 401, 403, 404, 422, 429, 500, timeout: code, status, text; 403 with a rate limit; 403 that mentions workflows; stored rows equal before and after, on a first export and a re-export, also when only the PR step fails
  - **H14** AC-14 — integration — Verify; `last_run` from inserted `ci_runs` rows of this agent, of no agent, of another agent (ignored)
  - **H15** NFR-1 — unit, integration — one engine run per valid manifest, 0 with an empty key and for a PR with only DevDigest files; 0 LLM stub calls on the four routes
  - **H16** NFR-2 — unit, integration — both fake secrets absent: runner — file, posts, log (a model error quotes the key, a fetch error the token); API — preview, unpacked zip, committed files, and the answer and every `app.log` call (spied) of an export whose error quotes the token
  - **H17** NFR-3 — integration — `0000`–`0016` applied, an agent and an agent run inserted, the rest applied, both read; `eval-contract-copy.test.ts` also compares the bytes of the two `eval-ci.ts`
  - **H18** C-1 — integration — the previewed manifest parsed with `yaml` and the runner's schema, field by field; rejected without `version`
  - **H19** C-2 — integration (real files, stub LLM) — a `done` and a `failed` item field by field, no extra field
  - **H20**...**H24** C-3...C-7 — integration — one each, field by field; C-5: every field required; C-6: `pr_url` null only for `unchanged` without an open PR
  - **H25** C-10 — integration — each of the seven codes with its HTTP status
- architecture-reviewer / security-reviewer: the refs `commitFiles` writes; `errors.ts` as the only way out for GitHub errors; the generated workflow.
- plan-verifier: the spec, §2, §13. doc-writer: the copy rule in `server/AGENTS.md:44` and `client/AGENTS.md:27` also covers `eval-ci.ts`.

## 11. Risks & mitigations
- **Migration after the merge of A:** take `main`, delete this branch's SQL file, snapshot and journal entry, run `db:generate` again, create this worktree's database anew (spec, *Boundaries*).
- **Not confirmed by a source:** that GitHub accepts an empty blob and that an unchanged tree keeps its SHA (manual export, §9); the status for a token without the workflow permission (live check, P3).
- **A timeout can hide a commit that GitHub made.** Nothing is stored; the next export finds the branch or the PR.

## 12. Decisions and recommendations
- **Decisions:**
  - 2026-12-16 — Q: multi-agent or single-agent? → A, single-agent, T1 → T6 in order: T5 needs the contract of T1, so `/run-plan` would run two groups in sequence anyway.
  - 2026-12-16 — Q: a PR changes only DevDigest or workflow files, and the base branch has an invalid manifest or the key is empty: AC-3 or AC-2? → A, AC-3: every agent gets `comment`, the job is green; otherwise a required check blocks the PR that repairs the manifest → T2
  - 2026-12-16 — the user: the spec now covers the other GitHub statuses (AC-13) and the diff size limit (L-7); checkout with `persist-credentials: false` → T2, T5
  - 2026-12-16 — the user: no file of feature A, own lines last in `container.ts` and `modules/index.ts`, only `MockGitHubClient` in `mocks.ts` → T4, T6
  - Planner — one dev dependency in `server`, `yaml`, already installed and locked: AC-4 is checked on parsed YAML. Production code writes values as JSON; the price: a prompt is one long line in the PR → T5
  - Planner — two external actions; Node comes with `ubuntu-latest`, no `setup-node` → T5
  - Planner — `ci_runs` gets `repo_id` and `agent_id` now, because AC-14 returns the newest CI run → T3, T6
  - Planner — a skill file holds the skill's body, as the runner reads it (`agent-runner/src/skills.ts:7`) → T5
  - Reading — AC-10: `unchanged` also saves the installation (C-6) and keeps the earlier PR link. The slug of a deleted agent is free again: its installation is deleted with it → T6

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-1 | T2 | H1 | 2e40bb4 |
| AC-2 | T2 | H2 | 2e40bb4 |
| AC-3 | T2 | H3 | 2e40bb4 |
| AC-4 | T5 | H4 | 2e40bb4 |
| AC-5 (part) | T5 | H5 | 2e40bb4 |
| AC-6 (part) | T5 | H6 | 2e40bb4 |
| AC-7 | T5, T6 | H7 | 2e40bb4 |
| AC-8 | T6 | H8 | 2e40bb4 |
| AC-9 | T3, T4, T6 | H9 | 2e40bb4 |
| AC-10 | T3, T4, T5, T6 | H10 | 2e40bb4 |
| AC-11 | T3, T6 | H11 | 2e40bb4 |
| AC-12 | T4, T6 | H12 | 2e40bb4 |
| AC-13 | T4, T5, T6 | H13 | 2e40bb4 |
| AC-14 | T3, T5, T6 | H14 | 2e40bb4 |
| NFR-1 (part) | T2, T6 | H15 | 2e40bb4 |
| NFR-2 (part) | T2, T5, T6 | H16 | 2e40bb4 |
| NFR-3 | T1, T3 | H17, §9 | 2e40bb4 |
| C-1 | T1, T2, T5 | H18 | 2e40bb4 |
| C-2 | T1, T2 | H19, §9 | 2e40bb4 |
| C-3 | T1, T6 | H20 | 2e40bb4 |
| C-4 | T1, T6 | H21 | 2e40bb4 |
| C-5 | T1, T6 | H22 | 2e40bb4 |
| C-6 | T1, T6 | H23 | 2e40bb4 |
| C-7 | T1, T3, T6 | H24 | 2e40bb4 |
| C-10 | T5, T6 | H25 | 2e40bb4 |
| U-1 | T2, T5 | H1 (via AC-1) | 2e40bb4 |
| U-2 | T2, T5 | H3 (via AC-3) | 2e40bb4 |
| U-4 | T6 | H9 (via AC-9) | 2e40bb4 |
