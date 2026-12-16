# Plan 018 - Multi-Agent Review, P1: launch, parallel runs, reading a run, averages (API)
Status: approved · Date: 2026-12-16 · Mode: single-agent · Branch: feat/multi-agent-review
Spec: SPEC-2026-12-15-multi-agent-review · Path: [specs/2026-12-15-multi-agent-review.md](../../specs/2026-12-15-multi-agent-review.md) · Spec status at planning: approved (2026-12-15)

## 1. Goal
One request starts any set of agents on a PR; they review in parallel on one prepared diff and intent and do not affect each other. The API returns the run (a column per agent, findings grouped by place), the repository's run list and the mean time and cost per agent.

## 2. Acceptance criteria (from the spec)
- **AC-1** launch with `agentIds`; **AC-2** bad `agentIds` rejected; **AC-3** one diff and intent, parallel start; **AC-4** agents isolated; **AC-5** cancelled stays cancelled; **AC-6** missing files from GitHub, empty diff fails; **AC-7** separate runs on one PR
- **AC-8** groups (L-1...L-4); **AC-9** takes; **AC-10** conflict; **AC-11** averages
- **NFR-1** model calls; **NFR-2** `agentId` / `all` unchanged; **NFR-3** identical copies, migration after 0016
- **C-1** request; **C-2** response; **C-3** run; **C-4** column; **C-5** finding; **C-6** group; **C-7** take; **C-8** estimates; **C-9** run list; **C-10** errors
- **U-1** (part: grouping) -> AC-8 · **U-2** -> AC-6 · **U-5** (part: request, run id) -> AC-2

## 3. Out of scope
The spec's non-goals. **Plan 019 (P2)** takes AC-12...AC-26, NFR-4, NFR-5, U-3, U-4, the rendering part of U-1 (AC-22) and the page part of U-5 (AC-26).

## 4. Context
`RV/` = `server/src/modules/reviews/`; `MA/` = `server/src/modules/multi-agent/`; `SC/` = `server/src/vendor/shared/contracts/`; `CC/` = `client/src/vendor/shared/contracts/`.
- `RV/run-executor.ts:112-124` loads diff and intent once; `:126-154` runs the agents one by one; `:240-269` engine, `:305-350` writes, `:405-429` failure path.
- **Cancel today:** `RV/service.ts:85-90` sets the bus flag, marks the row, then calls `complete`, which **deletes the flag** (`server/src/platform/sse.ts:79`). So `checkCancelled` (`RV/run-executor.ts:266`) almost never fires, and a run cancelled during preparation still calls the model. `completeAgentRun` (`RV/repository/run.repo.ts:162-176`) updates by id only: the success path, the failure path and `failAll` (`RV/run-executor.ts:91-110`) all overwrite `cancelled`.
- `RV/diff-loader.ts:12-44`: clone, then stored `pr_files`; an empty diff is returned as valid. `server/src/modules/pulls/routes.ts:206-240` stores GitHub files, commits and body by delete + insert, with no transaction.
- `server/src/db/schema/runs.ts:43-52` `multi_agent_runs` is unused; `agent_runs` (`:8-33`) has no link to it. Last migration: 0016.
- `SC/observability.ts:22-86` template shapes: no reader outside `vendor/shared`, so no fixture breaks. RunRequest has one reader (`RV/routes.ts:32`).
- `RV/helpers.ts:34-53` `findingRowToDto` = the finding of `GET /pulls/:id/reviews`. `reviewer-core/src/grounding.ts:41-43` accepts a reversed range, so a stored finding can have `start_line > end_line`.

## 5. Architecture fit
| Module / folder | Ring | Change |
|---|---|---|
| `vendor/shared/contracts` (server, client) | ports | C-1...C-9 |
| `db/schema/runs.ts`, `RV/repository*` | infrastructure | link, guarded finish, reads |
| `RV/`, `platform/sse.ts`, `pulls/routes.ts` | application, transport | launch |
| `MA/` *new*, `modules/index.ts` | application, transport | groups, reads through the existing `container.reviewRepo` |

## 6. Contracts & data
`RV/` = modules/reviews, `MA/` = modules/multi-agent, `SC/` and `CC/` = the server and client `vendor/shared/contracts`. Fields follow the spec's C tables; response ids stay `z.string()`.
```ts
// observability.ts: imports Severity, Verdict ('./findings.js') and FindingRecord ('./review-api.js')
ColumnFinding = FindingRecord // C-5, replaces AgentColumnFinding
AgentColumn { run_id; agent_id|null; agent_name|null; provider|null; model|null; error|null; // C-4
  status: 'running'|'done'|'failed'|'cancelled'; verdict: Verdict|null; score: int 0-100|null;
  summary|null; duration_ms: int|null; cost_usd|null; findings: ColumnFinding[] }
GroupTake { run_id; agent_id|null; verdict: Severity|'ignored'; finding_ids: string[] } // C-7, replaces ConflictTake
FindingGroup { file; start_line: int; end_line: int; title; conflict: boolean; takes: GroupTake[] } // C-6, replaces Conflict
MultiAgentRun { id; pr_id; pr_number: int; pr_title; ran_at; agent_count: int>=1; total_duration_ms: int|null;
  total_cost_usd|null; columns: AgentColumn[]; groups: FindingGroup[] } // C-3
AgentEstimates { estimates: { agent_id; runs: int>=0; avg_duration_ms: int|null; avg_cost_usd|null }[] } // C-8
MultiAgentRunList { runs: { id; pr_id; pr_number: int; pr_title; ran_at; agent_count: int>=1 }[] } // C-9, max 20
RunRequest { agentId?: string; all?: boolean; agentIds?: uuid[] (min 1) } // C-1, platform.ts
ReviewRunResponse + multi_agent_run_id?: string // C-2, review-api.ts
// ReviewRepository
finishAgentRun(runId, { review, findings, run }): Promise<{ review: ReviewRow; findings: FindingRow[] } | undefined>
createMultiAgentRun({ workspaceId, prId, agents }): Promise<{ id: string; runIds: string[] }> // in agents order
savePullDetail(prId, detail: PrDetail): Promise<PullRow>
getMultiAgentRun(workspaceId, id) · listMultiAgentRuns(workspaceId, repoId, limit) · agentRunAverages(workspaceId)
groupFindings(columns: AgentColumn[]): FindingGroup[] // MA/helpers.ts
```
Schema, `agent_runs` only: `multi_agent_run_id` uuid null -> `multi_agent_runs.id` ON DELETE SET NULL, indexed; `multi_agent_position` integer null (the order; rows of one transaction share `ran_at`).

**Rules for every task**
1. *Cancel (AC-5).* The database row decides; the bus flag only saves model calls. Every write that ends a run has `WHERE status = 'running'`. A success updates the run **first** and stores the review and findings in the same transaction. The update locks the row, so there is no gap between check and write: after an earlier cancel it matches 0 rows and nothing is stored; a later cancel finds `done` and does nothing.
2. *Parallel (AC-3, AC-4).* Nothing shared is written after the preparation: `diff`, `pull` and the intent are read-only, tokens and cost are locals of `reviewPullRequest`, `RunBus` is keyed by run id, each agent logs through `forRun(runId)`. Inside a transaction use only `tx`: agents waiting for a second pool connection could block each other.
3. *Empty diff (AC-6, NFR-2).* Only `agentIds` uses the new loader; `agentId` and `all` keep `loadDiff`, also when it is empty. The parallel start covers `agentIds` and `all`.
4. *Groups (AC-8...AC-10).* One pure function: no I/O, no model, no `accepted_at` / `dismissed_at`.

## 7. Data flow
The spec's "A multi-agent review" diagram holds as planned.

## 8. Tasks
#### T1 - Contracts, both copies
- **Surface:** backend · **AC:** AC-2, NFR-2, NFR-3, C-1, C-2, C-3, C-4, C-5, C-6, C-7, C-8, C-9
- **Owns:** `SC/observability.ts`, `SC/platform.ts`, `SC/review-api.ts`, `CC/observability.ts`, `CC/platform.ts`, `CC/review-api.ts`
- **Depends on:** -
- **Skills:** zod, onion-architecture
- **INSIGHTS:** server 2026-12-03 (edit contracts only with the Edit tool)
- **Steps:**
  1. Write the §6 shapes; a schema and its type share a name. Remove the three replaced schemas, update the header comment.
  2. `RunRequest`: a refine rejects `agentIds` sent with `agentId` or `all`, whatever their values.
  3. Copy `observability.ts` to the client byte for byte; in the client's other two files edit only these schemas.
- **Acceptance:** - [ ] fields equal the C tables - [ ] no other contract file changed
- **Verify:** `git diff --no-index --exit-code server/src/vendor/shared/contracts/observability.ts client/src/vendor/shared/contracts/observability.ts`

#### T2 - Schema and migration 0017
- **Surface:** backend · **AC:** AC-1, AC-7, NFR-3
- **Owns:** `server/src/db/schema/runs.ts`, `server/src/db/migrations/0017_*.sql` *new*, `server/src/db/migrations/meta/0017_snapshot.json` *new*, `server/src/db/migrations/meta/_journal.json`
- **Depends on:** -
- **Skills:** drizzle-orm-patterns, postgresql-table-design
- **INSIGHTS:** server 2026-12-04 (the schema barrel)
- **Steps:**
  1. Add the two nullable columns and the index of §6; declare `multiAgentRuns` above `agentRuns`.
  2. Run `pnpm -C server db:generate` once and keep the generated name. Never edit generated files or 0000-0016.
- **Acceptance:** - [ ] one new SQL file: only ADD COLUMN, the foreign key, CREATE INDEX - [ ] a second `db:generate` reports no change
- **Verify:** `pnpm -C server db:generate` · `git status --short -- server/src/db/migrations`

#### T3 - Pure core: columns, totals, groups
- **Surface:** backend · **AC:** AC-8, AC-9, AC-10, U-1
- **Owns:** `MA/helpers.ts` *new*, `server/src/modules/_shared/finding-dto.ts` *new*, `RV/helpers.ts`
- **Depends on:** T1
- **Skills:** onion-architecture, security
- **INSIGHTS:** server 2026-12-10 (row types from `db/rows.ts`, not from a repository)
- **Steps:**
  1. Move `ReviewDtoFinding` and `findingRowToDto` unchanged to `_shared/finding-dto.ts`; `RV/helpers.ts` re-exports both.
  2. `compareFindings`: severity (CRITICAL, WARNING, SUGGESTION), file, start line; then end line and id, so the database order never matters. Compare strings with `<`, not `localeCompare`.
  3. `toColumn(row)` (C-4): `verdict` and `summary` from the review, `score` and `cost_usd` from the run, sorted findings; null or empty unless `done`. `error` and `duration_ms` as stored.
  4. `runTotals(columns)` (C-3), `done` columns only: the largest duration; the cost sum, null with no such column or one unknown cost.
  5. `groupFindings(columns)`:
     - `done` columns only; bucket by exact `file`, sort by low line, sweep: a finding joins the current group when its low line <= the group's highest end so far, else it opens a new one. This gives chains (L-1) and whole-file joins (L-2); 27 and 28 stay apart (L-3); no text is compared (L-4);
     - low / high = min / max of the two lines;
     - title: the most severe finding; on a tie the first in column order, then by `compareFindings`;
     - one take per `done` column, in column order: the highest severity with all its ids, or `ignored` with `[]`;
     - `conflict`: more than one distinct verdict in the takes;
     - order: file, then start line.
- **Acceptance:** - [ ] `MA/helpers.ts` imports types and `_shared` only - [ ] the input order of findings does not change the result
- **Verify:** `pnpm -C server exec vitest run test/multi-agent-groups.test.ts test/reviews-helpers.test.ts --passWithNoTests`

#### T4 - Repository: guarded finish, multi-agent run, stored PR files
- **Surface:** backend · **AC:** AC-1, AC-5, AC-6, AC-7, AC-11, C-8, C-9, C-10
- **Owns:** `RV/repository.ts`, `RV/repository/run.repo.ts`, `RV/repository/review.repo.ts`, `RV/repository/pull.repo.ts`, `RV/repository/multi-agent.repo.ts` *new*
- **Depends on:** T2
- **Skills:** drizzle-orm-patterns, onion-architecture
- **INSIGHTS:** server 2026-11-26 (parallel delete + insert needs a row lock)
- **Steps:**
  1. `completeAgentRun`: add `status = 'running'` to the WHERE.
  2. `finishAgentRun` (`run.repo.ts`): rule 1. Update the run to `done`; no row -> undefined; else `insertReview` and `insertFindings` with `tx` (both take `Db | Tx`, `Tx` as in `server/src/modules/eval/repository.ts:33`).
  3. `savePullDetail` (`pull.repo.ts`): the writes of `pulls/routes.ts:206-240` in one transaction, the `pull_requests` update first: it locks the row, so parallel loads cannot store files twice. Return the updated row.
  4. `multi-agent.repo.ts`:
     - `createMultiAgentRun`: one transaction, the parent and one `running` agent run per agent with its position;
     - `getMultiAgentRun`: the workspace's run with PR number and title, its agent runs by position with the agent name (left join), then their reviews and findings (statuses first, so a `done` column always has its review). Undefined when no agent run is left;
     - `listMultiAgentRuns`: the repository's runs, newest first, inner join on agent runs for the count;
     - `agentRunAverages`: the workspace's agents by name, left join on `done` runs: count, `round(avg(duration_ms))::int`, `avg(cost_usd)` (`avg` skips NULL).
  5. In the class the six methods go between `completeAgentRun` and `markReviewed`; its end is left to feature B. Keep `insertReview` and `insertFindings`: B's branch is written against this class.
- **Acceptance:** - [ ] no statement inside a transaction uses the outer `db` - [ ] the end of the class is unchanged
- **Verify:** `pnpm -C server exec vitest run test/reviews.it.test.ts` (Docker)

#### T5 - Launch, parallel execution, cancel, missing files
- **Surface:** backend · **AC:** AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, NFR-1, NFR-2, C-1, C-2, C-10, U-2, U-5
- **Owns:** `RV/service.ts`, `RV/routes.ts`, `RV/run-executor.ts`, `RV/diff-loader.ts`, `server/src/platform/sse.ts`, `server/src/modules/pulls/routes.ts`
- **Depends on:** T1, T4
- **Skills:** fastify-best-practices, onion-architecture, security, zod
- **INSIGHTS:** server 2026-11-26 (an empty diff approves)
- **Steps:**
  1. `sse.ts`: `complete` no longer deletes the cancel flag, so the existing checkpoint before each model call works after a cancel.
  2. `resolveTargets` with `agentIds`: read `agents.list(workspaceId)` once (disabled agents too), lowercase and dedupe the ids, keep the order; a missing id -> `NotFoundError` before any write. `invalid_run_request` stays.
  3. `runReview` gets a multi-agent flag (`agentIds` was sent): then `createMultiAgentRun`, else the existing loop. The route adds `multi_agent_run_id` only when there is one and keeps `RunRequest.parse` (ZodError -> 422).
  4. `diff-loader.ts`, a new function for the multi-agent launch, returns `{ diff, pull }`: `loadDiff`; no file -> `container.github()`, `getPullRequest`, `savePullDetail`, `diffFromPrFiles`; still no file -> throw. The existing catch fails every run with "Failed to load PR diff: ..." before any intent or review call. `executeRuns` goes on with the returned `pull`, which has the fetched description. No prompt code changes (U-2).
  5. `executeRuns`: the loop body becomes a method that catches its own errors; start all with `Promise.all(jobs.map(...))`.
  6. `runOneAgent`: compute duration, blockers and cost, then one `finishAgentRun` replaces `insertReview`, `insertFindings` and `completeAgentRun`; undefined -> throw `RunCancelledError`. `markReviewed`, log lines and trace follow as today. The failure path and `failAll` keep the now guarded `completeAgentRun`.
  7. `GET /pulls/:id`: `container.reviewRepo.savePullDetail(pr.id, detail)` replaces the inline writes; same answer, same fallback.
- **Acceptance:** - [ ] no executor field holds run state - [ ] `loadDiff` unchanged - [ ] only `finishAgentRun` writes `done`
- **Verify:** `pnpm -C server exec vitest run test/reviews.it.test.ts test/skills-in-prompt.it.test.ts test/project-context-run.it.test.ts test/intent.it.test.ts` (Docker)

#### T6 - Read API
- **Surface:** backend · **AC:** AC-7, AC-9, AC-11, NFR-1, C-3, C-4, C-5, C-6, C-7, C-8, C-9, C-10, U-5
- **Owns:** `MA/service.ts` *new*, `MA/routes.ts` *new*, `server/src/modules/index.ts`
- **Depends on:** T3, T4
- **Skills:** fastify-best-practices, zod, onion-architecture, security
- **INSIGHTS:** server 2026-12-03 (`modules/index.ts` is CRLF)
- **Steps:**
  1. `MultiAgentService(container)`, reads only:
     - `get`: undefined -> 404; else `toColumn`, `runTotals`, `groupFindings`; `agent_count` = the number of columns;
     - `list`: `getRepo`; missing or in another workspace -> 404; limit 20;
     - `estimates`: one item per agent.
  2. Routes with `IdParams`, `getContext` and the T1 response schemas: `GET /multi-agent-runs/:id`, `GET /repos/:id/multi-agent-runs`, `GET /multi-agent/estimates`.
  3. `modules/index.ts`: the import and the entry `multiAgent` go right after the `reviews` lines.
- **Acceptance:** - [ ] `MA/` imports no `db/schema`, adapter or other module's file - [ ] no route resolves an LLM
- **Verify:** `pnpm -C server exec vitest run test/routes-smoke.test.ts test/multi-agent-read.it.test.ts --passWithNoTests` (Docker)

## 9. Verification
- `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · `pnpm -C server exec vitest run .it.test` (Docker; known Windows failures: server INSIGHTS 2026-12-03)
- `pnpm -C client typecheck` · `pnpm -C client test`
- Contract readers outside Owns (`checks.mjs full --packages server,client,mcp-server,agent-runner`): `pnpm -C mcp-server typecheck` · `pnpm -C mcp-server test` · `pnpm -C agent-runner typecheck` · `pnpm -C agent-runner test`
- `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs`: 0 errors, <= 20 warnings
- NFR-2, boundary with B, no new dependency: `git diff --name-only main -- agent-runner mcp-server reviewer-core server/src/modules/ci server/src/db/schema/ci.ts server/src/vendor/shared/contracts/eval-ci.ts server/src/vendor/shared/adapters.ts server/src/adapters server/package.json client/package.json client/messages client/src/app` prints nothing
- manual (stack): apply 0017 to this worktree's database - `pnpm -C server db:migrate`
- manual (before the merge): `pnpm -C server verify:l06`; the spec's live check goes with Plan 019

## 10. Handoff
- test-writer: server only; new files in `server/test/`: `multi-agent-groups.test.ts`, `multi-agent-launch.it.test.ts`, `multi-agent-read.it.test.ts`, `multi-agent-migration.it.test.ts`, `observability-contract-copy.test.ts`. Stubs live in the tests (never edit `adapters/mocks.ts`); `gate()` of `helpers/eval-stub.ts` holds a call, its `StubLLM` answers only WARNING. Agents on `openai`, the intent on `intentMocks().openrouter`: calls are counted apart. One app per test: a second `buildApp` on one database fails every `running` run. After a cancel wait for the run's `run_traces` row, written once the late answer was handled. C items compare field by field. Each item follows its spec Verify; additions:
- **H1** AC-1 · int. **H2** AC-2 · int: also with `agentId`; a non-uuid id -> 422 (U-5).
- **H3** AC-3 · int: for `agentIds` and for `all`. **H4** AC-4 · int.
- **H5** AC-5 · int: (a) a late answer; (b) a late error: not `failed`; (c) a cancel while the intent stub is held: 0 review calls for that agent; (d) `finishAgentRun` on a `cancelled` row stores nothing, and a cancel after it leaves `done`.
- **H6** AC-6 · int: also the fetched description in `pr-description` (U-2); two parallel launches store each file once; `GET /pulls/:id` still stores files, commits and body.
- **H7** AC-7 · int.
- **H8** AC-8 · unit: also a whole-file finding joins all; a reversed range.
- **H9** AC-9 · unit. **H10** AC-10 · unit.
- **H11** AC-11 · int: also a disabled agent.
- **H12** NFR-1 · int: the failed launch of AC-6 -> 0 intent calls too.
- **H13** NFR-2 · int: also `agentId` on a PR without files still ends `done`, with no `getPullRequest` call.
- **H14** NFR-3 · int: apply 0000-0016 from a trimmed copy of the folder, insert a run with a review, then `runMigrations`: both read as before, the link is null. The copy test compares bytes.
- **H15** C-1 · int. **H16** C-2 · int. **H17** C-3 · int: also null totals. **H18** C-4 · int: also a deleted agent. **H19** C-5 · int: equals the item of `GET /pulls/:id/reviews`. **H20** C-6 · int. **H21** C-7 · int. **H22** C-8 · int. **H23** C-9 · int: 21 runs -> 20, newest first; a run with no agent run left is skipped.
- **H24** C-10 · int: 404 for an unknown and a foreign id on each route and for a run with no agent run left; 422 for a non-uuid id; 400 for `{}`.
- architecture-reviewer: `MA/` reads only through `container.reviewRepo`. security-reviewer: U-2, U-5. plan-verifier: the spec, §2, §13.

## 11. Risks & mitigations
- **Cold price book** (`server/src/platform/price-book.ts:34-39`): the first OpenRouter answer after a start gets the fallback price and starts a refresh. In sequence the second agent could see the live price; in parallel several may store a null cost. Only when OpenRouter sends no `usage.cost` (`reviewer-core/src/llm/openrouter.ts:97,107`). Not changed.
- A trace that cannot be saved no longer turns a finished run into `failed`: its review is stored.

## 12. Decisions and recommendations
- **Decisions:**
  - The user, 2026-12-16: the simplest solution, no new dependency, B's files untouched, stubs in the tests, one migration after 0016, new lines where the tasks put them (fewer merge conflicts).
  - The user, 2026-12-16 (Q1): A - one implementer, T1...T6 in order through `/run-plan`. Rejected: three waves by hand (T1 + T2, T3 + T4, T5 + T6); every split leaves dependencies between groups, so `/run-plan` cannot run them in parallel.
  - Planner: `platform/container.ts` does not change; the routes build the service as `RV/routes.ts:22` does -> T6
  - Planner: one line of `platform/sse.ts` (neither feature lists it) keeps the cancel flag; without it a run cancelled during preparation still pays for a model call -> T5
  - Planner: `GET /pulls/:id` and the launch share one locked write; two writers could double the files in the diff -> T4, T5
  - Reading of AC-6: a "changed file" has a patch in the parsed diff, as in `loadDiff`. A PR with only binary files ends `failed`, not approved (spec D6: "an empty diff fails the run") -> T5
  - Reading of C-6: `start_line > end_line` counts as the range min-max, as in the grounding gate -> T3
- **Back to spec-creator:** none.

## 13. Traceability
| ID | Tasks | Tests / checks (level in §10) | Commit |
|----|-------|----------------|--------|
| AC-1 | T2, T4, T5 | H1 | 39814f1 |
| AC-2 | T1, T5 | H2 | 39814f1 |
| AC-3 | T5 | H3 | 39814f1 |
| AC-4 | T5 | H4 | 39814f1 |
| AC-5 | T4, T5 | H5 | 39814f1 |
| AC-6 | T4, T5 | H6 | 39814f1 |
| AC-7 | T2, T4, T5, T6 | H7 | 39814f1 |
| AC-8 | T3 | H8 | 39814f1 |
| AC-9 | T3, T6 | H9 | 39814f1 |
| AC-10 | T3 | H10 | 39814f1 |
| AC-11 | T4, T6 | H11 | 39814f1 |
| NFR-1 | T5, T6 | H12 | 39814f1 |
| NFR-2 | T1, T5 | H13; §9 | 39814f1 |
| NFR-3 | T1, T2 | H14 | 39814f1 |
| C-1 | T1, T5 | H15 | 39814f1 |
| C-2 | T1, T5 | H16 | 39814f1 |
| C-3 | T1, T6 | H17 | 39814f1 |
| C-4 | T1, T6 | H18 | 39814f1 |
| C-5 | T1, T6 | H19 | 39814f1 |
| C-6 | T1, T6 | H20 | 39814f1 |
| C-7 | T1, T6 | H21 | 39814f1 |
| C-8 | T1, T4, T6 | H22 | 39814f1 |
| C-9 | T1, T4, T6 | H23 | 39814f1 |
| C-10 | T4, T5, T6 | H24 | 39814f1 |
| U-1 (part) | T3 | H8 (via AC-8) | 39814f1 |
| U-2 | T5 | H6 (via AC-6) | 39814f1 |
| U-5 (part) | T5, T6 | H2 (via AC-2), H24 | 39814f1 |
