# Plan 021 — Export to CI, P2: results API
Status: approved · Date: 2026-12-16 · Mode: single-agent · Branch: feat/export-to-ci
Spec: SPEC-2026-12-15-export-to-ci · Path: [specs/2026-12-15-export-to-ci.md](../../specs/2026-12-15-export-to-ci.md) · Spec status at planning: approved (2026-12-15; AC-15, AC-16, AC-20 changed 2026-12-16)

## 1. Goal
The studio reads the workflow runs and their result files from GitHub, stores each CI result once, a failure as a failure, and returns the rows through `POST /ci-runs/refresh` and `GET /ci-runs`.

## 2. Acceptance criteria (from the spec)
- **AC-15** what a refresh stores · **AC-16** which file is accepted · **AC-17** no accepted file · **AC-18** one row per run and agent · **AC-19** the agent run · **AC-20** GitHub failures
- The rest of **AC-5** (fork run), **AC-6** (`[]` → `skipped`), **NFR-1** (no model call), **NFR-2** (no token in answers and logs); **NFR-3** stays true; **NFR-4** one request when nothing is new
- **C-8**, **C-9**, **C-11** · **C-7** (only `last_run`, §12) · **U-3** → AC-16

## 3. Out of scope
The spec's non-goals; what Plan 020 did. **Plan 022 (P3):** AC-21…AC-28 (the integration check in AC-25 is H14 here), NFR-5, NFR-6, U-5, the live check.

## 4. Context
`CI/` = `server/src/modules/ci/`, `SH/` = `server/src/vendor/shared/`, `NM/` = `server/node_modules/`.
- **The indexes of 0017 are not enough:** `ci_runs` has only a non-unique index (`0017_wandering_ego.sql:17`) and no GitHub run id, attempt or slug (`server/src/db/schema/ci.ts:46-68`). No code writes the table.
- `reviews/repository.ts:87` `deleteAgentRun`; every method uses `this.db`. `createAgentRun` needs a PR and writes `local` (`repository/run.repo.ts:117-140`); the table allows no PR and `ci` (`schema/runs.ts:14,26`).
- `server/src/app.ts:189-192` logs an unknown error and sends its message: a GitHub error must not get there.
- **Octokit 4.1.4** (`NM/@octokit/request/dist-bundle/index.js`): follows redirects by default (`:53`), reads the whole body without a limit (`:127-148`), and its error keeps the final, signed address in `response.url` (`:83-89,120-125`). A network error becomes status 500 with a `cause` and no `response` (`:76-80`), which `toExportError` reads as "GitHub answered 500".
- With `redirect: 'manual'` Octokit hands back the real 302 and asks nothing more (tried on Node 20.20.2).
- Octokit waits for the end of a rate limit and repeats (`NM/octokit/dist-bundle/index.js:27-44`), so our call ends as "timeout" after 30 s. Its log lines hold no header.
- `adapters/archive/fflate.ts:40-62` refuses by the declared size before inflating; fflate then fills a buffer of that size, which does not grow (`NM/fflate/esm/index.mjs:241,2704`). Two gaps for an untrusted file: the entry count comes from the file, up to 2^32 (`:2678-2692`), so a forged one blocks the process; every entry with the wanted name is inflated.

GitHub facts, 2026-12-16 (docs = docs.github.com; types = `NM/@octokit/openapi-types/types.d.ts`; live = public API of `cli/cli`):
- **G1** live: runs of an unknown workflow file → 404. Not in the docs.
- **G2** docs: a private repository the token cannot see → 404; a missing permission → "Resource not accessible by personal access token". The status of the second (403 expected) is **not confirmed**.
- **G3** docs: listing workflows, runs, artifacts and the download need one permission, Actions: read; public repositories can be read without it.
- **G4** live: `GET /actions/workflows` also lists workflows that are not on the default branch, one of them after a single `pull_request` run.
- **G5** types `:20252,20262,20296`: `path` may be `owner/repo/.github/workflows/ci.yml@main` (live: the plain path); `run_started_at` "resets on re-run".
- **G6** types `:20286`: `pull_requests` = open PRs whose head commit **or branch** matches, "not necessarily" the PR that triggered the run.
- **G7** docs: the download answers 302 with `Location`, valid for 1 minute, or 410.
- **G8** live, `Brodja/devdigest-context-fixture`: a run of a merged PR has an empty `pull_requests`; `size_in_bytes` is the zip size (161 for a file with `[]`).

## 5. Architecture fit
T1 ports, schema · T2 ports, adapters · T3 pure code of `ci` · T4 repositories, composition root · T5 application, transport. `ci` reaches agent runs only through the container.

## 6. Contracts & data
`eval-ci.ts`, fields exactly as in the spec's tables:
```ts
CiRunReason = 'agent_failed' | 'no_result' | 'invalid_result' | 'cancelled'
CiRun                                                                   // C-8, 17 fields
CiRunList { runs: CiRun[] (max 100); errors: { repo; code; message: string }[] }   // C-9
CiRunsQuery { agent_id?: uuid }                                         // C-11
```
`SH/adapters.ts`:
```ts
WorkflowRun { id; attempt: number; finished: boolean; conclusion: string | null; event; path; repo: string;
  headRepo: string | null; headSha; startedAt; url: string; pullRequests: { number: number; headSha: string }[] }
GitHubClient.hasWorkflow(repo, path): Promise<boolean>                    // GET /actions/workflows
GitHubClient.listWorkflowRuns(repo, file, limit): Promise<WorkflowRun[]>  // newest first
GitHubClient.findRunArtifact(repo, runId, name): Promise<{ id: number; sizeBytes: number; expired: boolean } | null>
GitHubClient.downloadArtifact(repo, id, maxBytes):
  Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: 'too_large' | 'expired' }>
```
Schema, only additions:
- **`ci_workflow_runs`** (new, one row per workflow run), all not null: `id`, `repo_id` (→ repos, CASCADE), `github_run_id` bigint, `run_attempt` integer, `finished` boolean. **Unique (`repo_id`, `github_run_id`).**
- `ci_runs`, all nullable: `workflow_run_id` (→ `ci_workflow_runs`, CASCADE), `agent_run_id` (→ `agent_runs`, SET NULL); text `slug`, `agent`, `reason`, `verdict`, `commit_sha`, `model`, `runner_version`; integer `duration_ms`, `agent_version`. Unique (`workflow_run_id`, `slug`); unique (`workflow_run_id`) WHERE `slug IS NULL`; unique (`agent_run_id`); index (`agent_id`, `ran_at`).
- `ci_installations`: `workflow_seen` boolean, not null, default false.

## 7. Data flow (refresh) and the main rules
For every repository with an installation, in parallel:
1. `workflow_seen` is false: `hasWorkflow`. No → done, no rows, no error. Yes → save the flag.
2. `listWorkflowRuns(…, 50)`. What a failed read does: T5, step 3.
3. Remove the stale `running` runs (S7).
4. Drop the runs that break rule 1 of AC-16, read the stored `ci_workflow_runs` of the rest. Only a run that is new, newly finished or has a higher attempt goes on.
5. Finished: artifact, download, check. Unfinished: a `running` row. One transaction per run.

| State of the repository | GitHub requests |
|---|---|
| the workflow was never registered | 1 (workflows) |
| registered, nothing new (also with filtered or failed runs) | 1 (runs) |
| the first refresh that sees the workflow | 2, once per repository |
| each new finished run, or one not read last time | +1 (artifacts), +2 for a download (API, storage) |

**S1 Filter.** Event, path, repository and head repository are in the list answer, so a run is dropped in step 4, before any artifact request. Nothing is stored for it.

**S2 256 KB = 262 144 bytes, inclusive.** *Zip:* a larger `size_in_bytes` → no download; a larger `Content-Length` → the body is not read; else the stream is counted by chunk and **cancelled at the limit**. *Unpacked:* `ArchiveReader.read` refuses a larger declared size **before inflating**; a lying header gives no more than it declares, and the cut JSON fails.

**S3 Token.** `redirect: 'manual'`, then a separate plain `fetch` of the storage address without our headers (T2, steps 6–7). No signed address in an error text, no new log line.

**S4 Two refreshes.** The unique key is (`repo_id`, `github_run_id`), no nullable column. Each transaction starts with an upsert on it that updates only for a higher attempt, or for the same attempt going from unfinished to finished. The second writer waits for the first, gets no row back and writes nothing, neither rows nor agent runs. An older attempt that comes after a newer one is dropped the same way. A key on (run, agent) alone would fail: NULLs are distinct.

**S5 Nothing new.** Stored per run: attempt and `finished`, which is true also for `failed`, `skipped` and `cancelled`, so a bad or missing file is not read again in the same attempt. An unread run keeps its old state (or none), so the next refresh tries it again.

**S6 404.** The runs of an unknown workflow answer 404 (G1), like a hidden repository (G2). So we first ask for the list of workflows: the same permission (G3), no 404 for a missing workflow, and workflows of a PR branch are in it (G4). Ours is not there → never run, no error. A 403 or 404 there, or on the runs once ours was seen → `github_permission_missing`. **Not distinguishable:** hidden repository, missing Actions permission, deleted repository or deleted workflow history (one code and text). **Not confirmed:** the answer when Actions is switched off.

**S7 Stale `running`.** One statement per repository deletes the `ci_workflow_runs` with `finished = false` whose id is not in GitHub's list (before the filter of S1) and is below its highest id; the cascade takes the `running` row. The condition is in the statement, so a run that another refresh has just finished stays. An empty list removes nothing.

## 8. Tasks
#### T1 — Contracts and migration
- **Surface:** backend, client (contract copy) · **AC:** C-8, C-9, C-11, AC-18, AC-19, NFR-3, NFR-4
- **Owns:** `server/src/vendor/shared/contracts/eval-ci.ts`, `client/src/vendor/shared/contracts/eval-ci.ts`, `server/src/db/schema/ci.ts`, `server/src/db/migrations/` (generated: one SQL file, its snapshot, the journal), `server/test/ci-migration.it.test.ts`
- **Depends on:** —
- **Skills:** zod, drizzle-orm-patterns, postgresql-table-design
- **INSIGHTS:** server 2026-12-03
- **Steps:**
  1. Server copy: add the §6 shapes after `CiExport`, then copy the file over the client copy (`cp`).
  2. `schema/ci.ts`: the §6 additions (`bigint` with `mode: 'number'`); drop nothing. Run `pnpm -C server db:generate`; never edit its output or `0000`–`0017`.
  3. `ci-migration.it.test.ts:71-75` expects every `slug` column of the two tables: add `ci_runs.slug`, no new cases.
- **Acceptance:** - [ ] one new `0018_*.sql` without DROP, `0017` unchanged - [ ] a second `db:generate` reports no change
- **Verify:** `git diff --no-index --exit-code server/src/vendor/shared/contracts/eval-ci.ts client/src/vendor/shared/contracts/eval-ci.ts` · `git status --short server/src/db/migrations` · `pnpm -C server exec vitest run test/ci-migration.it.test.ts`

#### T2 — GitHub port: runs and artifacts
- **Surface:** backend · **AC:** AC-15, AC-16, AC-17, AC-20, NFR-2, NFR-4, U-3
- **Owns:** `server/src/vendor/shared/adapters.ts`, `server/src/adapters/github/octokit.ts`, `server/src/adapters/mocks.ts`, `server/src/adapters/archive/fflate.ts`
- **Depends on:** —
- **Skills:** onion-architecture, security
- **INSIGHTS:** server 2026-12-03
- **Steps:**
  1. Port: the §6 types and methods.
  2. `octokit.ts`: a second private client for these methods only, with `retry: { enabled: false }` and throttle handlers that return `false`, so a rate limit comes back with GitHub's status; `withRetry` is the only repeat.
  3. `hasWorkflow`: `per_page: 100`; a next page only when `total_count` is larger.
  4. `listWorkflowRuns`: `per_page: limit`, no filter. `path` from `.github/workflows/` on, without `@…`; `attempt` = `run_attempt ?? 1`; `startedAt` = `run_started_at ?? created_at`; `finished` = status `completed`; no head repository → null.
  5. `findRunArtifact`: `name` in the query **and** compared exactly in code (an exact filter is not confirmed).
  6. `downloadArtifact`: `request: { redirect: 'manual' }`; 410 → `expired`; anything but a 302 with an `https:` `Location` → an error. Then the global `fetch(location)` with only an abort signal of 30 s and the limit of S2.
  7. A failed storage request (status, network) becomes a new `Error` with a fixed text, without `status`, `cause` or the address; an abort becomes `TimeoutError`. A storage 403 must not look like a missing permission.
  8. `fflate.ts`: `entries` and `read` throw when the filter is called more than `bytes.length / 46` times (46 bytes = the smallest directory entry).
  9. `mocks.ts`: only `MockGitHubOptions`, `MockGitHubClient` and their type imports; default: no workflow.
- **Acceptance:** - [ ] no header of ours in the storage request - [ ] no log call - [ ] a body over the limit is cancelled, not read to its end
- **Verify:** `pnpm -C server exec vitest run test/archive-adapter.test.ts test/adapters.test.ts test/github-commit.test.ts`

#### T3 — Pure core: filter, checks, rows
- **Surface:** backend · **AC:** AC-5, AC-6, AC-15, AC-16, AC-17, AC-20, C-8, NFR-2, U-3
- **Owns:** `server/src/modules/ci/results.ts` *new*, `server/src/modules/ci/errors.ts`, `server/src/modules/ci/constants.ts`
- **Depends on:** T1, T2
- **Skills:** onion-architecture, zod, security
- **INSIGHTS:** server 2026-12-10
- **Steps:**
  1. `constants.ts`: 262 144 bytes, 50 runs, 100 rows, the workflow's file name, the artifact name `devdigest-result-<attempt>` (`CI/workflow.ts:67`).
  2. `isOwnRun`: event `pull_request`, `path` = `WORKFLOW_PATH`, `repo` and `headRepo` = `owner/name` (case-insensitive; null → no).
  3. `nextStep(stored, run)` → `skip` | `running` | `read`, by the rule of S4.
  4. `parseResult(archive, bytes, run)` → the items or null; an exception → null:
     - exactly one entry `devdigest-result.json`, `read` with the limit, strict UTF-8, JSON, `CiResultFile`;
     - every `commit_sha` = `run.headSha`;
     - of the PRs GitHub names, only those with `headSha` = `run.headSha` count: every `pr_number` is one of their numbers; none of them → not checked;
     - two items with one slug → null, the whole file;
     - an integer outside int4, a non-finite cost or U+0000 in a text → null: Postgres cannot store it, and one forged file would fail every refresh.
  5. `toOutcome`: unfinished → one `running` row; `[]` → one `skipped`; `done` → `succeeded`; `failed` → `failed` / `agent_failed`, verdict and findings null; no accepted file → one `failed` row: `invalid_result` when there was an unexpired artifact, else `cancelled` for that conclusion, else `no_result`.
  6. `pr_number` of a row: the item's. For a whole-run row: the named PR with the run's commit, else the only named one, else null.
  7. `errors.ts`: step `runs` (`Actions: read` / `repo`); status 500 with a `cause` and no `response` → "network error".
- **Acceptance:** - [ ] no I/O, no `db/schema` import - [ ] a red job with a valid file gives `succeeded` (EC-16)
- **Verify:** `pnpm -C server exec vitest run test/ci-workflow.test.ts`

#### T4 — Storage
- **Surface:** backend · **AC:** AC-15, AC-17, AC-18, AC-19, C-7, C-8, C-11, NFR-4
- **Owns:** `server/src/modules/reviews/repository/ci-run.repo.ts` *new*, `server/src/modules/reviews/repository.ts`, `server/src/platform/container.ts`, `server/src/modules/ci/repository.ts`
- **Depends on:** T1, T3
- **Skills:** onion-architecture, drizzle-orm-patterns
- **INSIGHTS:** server 2026-11-26, 2026-12-04
- **Steps:**
  1. `ci-run.repo.ts`: `insertCiRun(db, values)` stores one finished agent run: workspace, agent, provider `openrouter`, model, `done` or `failed`, source `ci`, duration, cost, findings count, `ran_at` = start of the workflow run; the rest null. Returns its id.
  2. `reviews/repository.ts`: `addCiRun(values)` as the last method of the class, and its import as a new line below line 24.
  3. `container.ts`, last member: `reviewRepoIn(db)` = a `ReviewRepository` on the given connection, so that `addCiRun` and the existing `deleteAgentRun` run inside our transaction.
  4. `CI/repository.ts` gets `reviewRepoIn` as a second constructor argument (structural type). `storeRun`, one transaction:
     - the upsert of S4 with `RETURNING id`; no row back → end;
     - delete this run's old rows, then their agent runs with `deleteAgentRun`;
     - per item whose slug has an installation in the repository: `addCiRun`; insert the rows with `agent_id`, `ci_installation_id`, `agent_run_id` (null without an installation).
  5. Reads: the workspace's repositories with an installation and `workflow_seen` (any installation there); the flag is set for all of them; stored runs by GitHub id; `listRuns(workspaceId, agentId?)`: rows with a `workflow_run_id`, newest `ran_at` first, then run and slug, at most 100.
  6. `removeStaleRuns(repoId, listedIds)`: the one `DELETE` of S7; no ids → no statement.
  7. `lastRun` (`:139`): "no agent" = `agent_id` **and** `slug` are null (§12); today only the first is checked.
- **Acceptance:** - [ ] `git diff --numstat HEAD -- server/src/modules/reviews` shows 0 deleted lines - [ ] agent runs change only inside that transaction
- **Verify:** `pnpm -C server exec vitest run test/ci-installations.it.test.ts`

#### T5 — Refresh and the two routes
- **Surface:** backend · **AC:** AC-5, AC-6, AC-15, AC-16, AC-17, AC-18, AC-19, AC-20, C-8, C-9, C-11, NFR-1, NFR-2, NFR-4, U-3
- **Owns:** `server/src/modules/ci/service.ts`, `server/src/modules/ci/routes.ts`
- **Depends on:** T3, T4
- **Skills:** onion-architecture, fastify-best-practices, zod, security
- **INSIGHTS:** server 2026-12-04
- **Steps:**
  1. `CiDeps` gains `archive` and `reviewRepoIn`; the container has both.
  2. `refresh(workspaceId)`: the flow of §7, the runs of a repository read in parallel. No installation → no GitHub client. `ConfigError` of `github()` → every repository in `errors` with `github_token_missing`.
  3. Every port call goes through `toExportError('runs', …)`. An error of `hasWorkflow` or `listWorkflowRuns` ends its repository without a write; one of `findRunArtifact` or `downloadArtifact` only leaves its run as it was, the others are stored. One entry per repository in `errors`: with several unread runs, that of the newest. Any other error is thrown on.
  4. The answer = the list of `GET /ci-runs` without `agent_id`, plus `errors` by repository name.
  5. `GET /ci-runs`: an `agent_id` that is not an agent of the workspace → 404; `errors` empty; no GitHub call.
  6. `routes.ts`: both routes with `CiRunList` as response schema, the query with `CiRunsQuery`.
- **Acceptance:** - [ ] a failed list: no write for that repository, S7 included - [ ] no LLM here - [ ] no new log line, no GitHub text in an answer
- **Verify:** `pnpm -C server exec vitest run test/routes-smoke.test.ts`

## 9. Verification
- `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · `pnpm -C server exec vitest run .it.test` (Docker); known Windows failures do not count
- `pnpm -C client typecheck` · `pnpm -C client test` · `pnpm -C agent-runner typecheck` · `pnpm -C agent-runner test` · `pnpm -C mcp-server typecheck` · `pnpm -C mcp-server test`
- `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs`: 0 errors, ≤ 20 warnings
- Feature A untouched: the boundary command of the spec (*Check commands*) with `HEAD` in place of `main...HEAD` prints nothing.
- manual (stack): `pnpm -C server db:migrate`
- manual (stack), no model call: with an installation for `Brodja/devdigest-context-fixture`, which already has two real runs, `curl -X POST http://localhost:<API_PORT>/ci-runs/refresh` → both rows and empty `errors`; a second call → the same rows. Confirms the redirect and real artifacts.
  - PR #1, commit `180053e`: `succeeded`, verdict `request_changes`, although the job is red (EC-16);
  - PR #2, commit `a6a59d8`: `skipped`, `pr_number` **null**, because the PR is merged and GitHub no longer names it (G8).

## 10. Handoff
- test-writer: server side only. New in `server/test/`: `ci-results.test.ts`, `github-actions.test.ts` (the **real** `OctokitGitHubClient` over a stubbed `globalThis.fetch` that records address, headers, `redirect`), `ci-refresh.it.test.ts`, `ci-runs-list.it.test.ts`. "Verify" = the spec's Verify hint.
  - **H1** AC-15 — integration — Verify (the stale runs: H4); a red job with a valid file → `succeeded`
  - **H2** AC-16, U-3 — unit, integration — Verify; exactly 256 KB accepted, one byte more not, packed and unpacked; a body over the limit is cancelled; the artifact of attempt 1 is not taken for attempt 2; a forged entry count ends at once; int4 overflow, `1e999`, U+0000 → `invalid_result`, answer 200; no PR named → accepted; two items with one slug → one row, no agent run
  - **H3** AC-17 — integration — Verify; expired, 410 → `no_result`; `cancelled` with a valid file → its rows
  - **H4** AC-18, AC-15 — integration — Verify; two refreshes held until both have read the files; a refresh that holds attempt 1 while another stores attempt 2 → the rows and agent runs of attempt 2 stay. Runs not in the list: `running` below its highest id → gone, 1 request; `running` above it → stays; finished, also by another refresh after the list was read → stays; an empty list → all stay
  - **H5** AC-19 — integration — Verify
  - **H6** AC-20 — unit, integration — Verify; 401, 403, 404, rate limit (not "timeout"), 500, timeout, network error → code and text; a storage 403 → `github_unavailable`; no token → every repository listed, 200. One artifact fails → the run next to it is stored, the failed one stays `running`, without a row, or with the rows of attempt 1, the repository is in `errors` once; the next refresh gets it, `errors` is empty. The list fails → a stale `running` run stays too
  - **H7** AC-5 — integration — a fork run, also with a null head repository → no row, 0 artifact requests
  - **H8** AC-6 — integration — `[]` → one `skipped` row, no agent run
  - **H9** NFR-1 — integration — 0 calls of the LLM stub on both routes
  - **H10** NFR-2 — unit, integration — no token anywhere in the storage request; errors that quote the token or the signed address → neither in the answer, `app.log` or `console`
  - **H11** NFR-4 — unit, integration — Verify; 1 request for a never registered workflow (no error), for only filtered runs, for stored `failed` rows; `hasWorkflow`, `listWorkflowRuns` = 1 HTTP request each
  - **H12** C-8 — integration — field by field, one row per status
  - **H13** C-9 — integration — field by field; 101 rows → the 100 newest
  - **H14** C-11 — integration — the integration part of AC-25's Verify; not a uuid → 422
  - **H15** NFR-3 — integration — `ci-migration.it.test.ts`, `eval-ci-contract-copy.test.ts` pass
  - **H16** C-7 — integration — `last_run`: a whole-run row counts, a row of a deleted or unknown agent does not
- architecture-reviewer: `reviewRepoIn`, the exception in `modules/reviews`. security-reviewer: `downloadArtifact`, `parseResult`. plan-verifier: the spec, §2, §13.

## 11. Risks & mitigations
- **Merge of A:** delete both own migrations (0017, 0018: SQL, snapshot, journal entry), take `main`, run `db:generate` once, create this worktree's database anew (spec, *Boundaries*).
- An artifact that never becomes readable is asked for again until its run leaves the 50 newest; then S7 takes a `running` row, and the run leaves no trace.
- Every run deleted on GitHub: the list is empty, so a `running` row stays until the next run.
- A repository renamed on GitHub: its runs carry the new name and are ignored.
- The first refresh can read 50 files, about 150 requests. Never-run workflow and over 100 others: one more request per 100.

## 12. Decisions and recommendations
- **Decisions:**
  - S1–S7 are the rules of §7. Read them in this file, and AC-15, AC-16, AC-25 in the spec: a `/run-plan` slice holds no §7 and cuts a spec item at its first blank line, before its Verify.
  - The user, 2026-12-16 — Q1: A, single-agent.
  - The user — Q2: A, `pr_number` against named PRs with the run's head commit only; Q3: A, two items with one slug → the whole file is `invalid_result` → T3
  - The user — Q4: C, a stale `running` run goes, a newer one and finished rows stay (S7) → T4, T5
  - The user — AC-20: a failed list changes nothing, a failed artifact holds back only its run → T5
  - Planner — one question per state (S6), not a control request after each 404 (against NFR-4) → T2, T5
  - Planner — a second Octokit client that does not wait or repeat; the entry limit in the shared zip reader → T2
  - Planner — one import line in `reviews/repository.ts`, besides the method → T4
  - Reading — NFR-4 holds when nothing was left unread: an unread artifact costs its requests again → T5
  - Reading — C-7 and EC-18, "no agent": a row that names none; else a deleted agent's run would be another agent's last run → T4
  - Reading — AC-19: the agent run's time is the start of the workflow run → T4

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-5 (rest) | T3, T5 | H7 | a0e47b4 |
| AC-6 (rest) | T3, T5 | H8 | a0e47b4 |
| AC-15 | T2, T3, T4, T5 | H1, H4 | a0e47b4 |
| AC-16 | T2, T3, T5 | H2 | a0e47b4 |
| AC-17 | T2, T3, T4, T5 | H3 | a0e47b4 |
| AC-18 | T1, T4, T5 | H4 | a0e47b4 |
| AC-19 | T1, T4, T5 | H5 | a0e47b4 |
| AC-20 | T2, T3, T5 | H6 | a0e47b4 |
| NFR-1 (rest) | T5 | H9 | a0e47b4 |
| NFR-2 (rest) | T2, T3, T5 | H10 | a0e47b4 |
| NFR-3 (kept) | T1 | H15, T1 Verify | a0e47b4 |
| NFR-4 | T1, T2, T4, T5 | H11 | a0e47b4 |
| C-7 (`last_run`) | T4 | H16 | a0e47b4 |
| C-8 | T1, T3, T4, T5 | H12 | a0e47b4 |
| C-9 | T1, T5 | H13 | a0e47b4 |
| C-11 | T1, T4, T5 | H14 | a0e47b4 |
| U-3 | T2, T3, T5 | H2 (via AC-16) | a0e47b4 |
