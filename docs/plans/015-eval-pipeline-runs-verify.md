# Plan 015 - Eval Pipeline, P1b: run engine, runs API, dashboard, verify:l06 (server)
Status: approved · Date: 2026-12-10 · Mode: single-agent · Branch: hw/l06-eval-pipeline
Spec: SPEC-2026-12-10-eval-pipeline · Path: [specs/2026-12-10-eval-pipeline.md](../../specs/2026-12-10-eval-pipeline.md) · Spec status at planning: approved (2026-12-10; re-approved in 53a2215)

## 1. Goal
A run freezes the agent's case set and configuration at start. It reviews each case through the engine in the background, scores the case in code and stores the metrics. This plan also adds the runs list, run details and the dashboard, and fails interrupted runs at start-up. `pnpm verify:l06` checks the pipeline with no model.

## 2. Acceptance criteria (from the spec)
- **AC-25** (part: result via API after delete); **AC-26** (part: such a case runs); **AC-28** (part: run routes) 404
- **AC-29** 202 + snapshot; **AC-30** cases copied; **AC-31** later changes ignored; **AC-32** 1 call per case; **AC-33** PR text untrusted; **AC-34** statuses; **AC-35** metrics; **AC-36** detail; **AC-37** 50 newest; **AC-38** tokens, cost; **AC-39** no review rows
- **AC-40** no cases 409; **AC-41** in progress 409; **AC-42** no key 409; **AC-43** engine failure; **AC-44** 120 s; **AC-45** restart; **AC-48** dashboard; **AC-49** `verify:l06`; **AC-50** no Docker
- **AC-102** (pulled forward from P3) stub-model sensitivity test
- **NFR-1** (part: runs, reads); **NFR-7** no key, no network · **C-8**...**C-15**, **C-17** (part: run codes) · **U-1**, **U-2** -> AC-33 · **U-5** -> AC-5 (scored here: AC-35, AC-43)

## 3. Out of scope
The spec's non-goals. **Plan 014** covers AC-1...AC-24, AC-27, NFR-2, NFR-3, C-1...C-7, C-16, U-3 and U-4, plus the case parts of AC-25, AC-26, AC-28, NFR-1 and C-17. The P2 and P3 plans cover the other ACs; AC-102 is pulled into this plan. AC-46 and AC-47 are removed from the spec.

## 4. Context
`E/` = `server/src/modules/eval/`.
- From Plan 014: `contracts/eval.ts` (C-8...C-15); the tables `eval_runs`, `eval_run_results` and `eval_datasets`; `scoreCase` and `scoreRun`; `withDataset`; `container.parseDiff` and `container.evals`.
- `reviewer-core/src/review/run.ts:45-97` ReviewInput. `:99-117` ReviewOutcome (`review.findings` = kept, `dropped`, tokens, `costUsd`). `:119-125` a one-file diff runs single-pass, so 1 call.
- `reviewer-core/src/prompt.ts:249-255` wraps prDescription as `source="pr-description"`, cut at 4 000 characters at `:158`. `:269` wraps the diff as `source="diff"`.
- `server/src/modules/reviews/run-executor.ts:240-269` makes the engine call. `:487-492` builds SkillBlock (`platform/skill-trust.ts:10`). `server/src/modules/agents/repository.ts:242` activeSkillsForAgent.
- `server/src/platform/container.ts:282-290` llm(), where a test override wins. `:313-331` throws ConfigError when no key is set. `server/src/platform/resilience.ts:13` withTimeout cannot abort.
- `server/src/app.ts:81-86` runs the review reaper. `server/src/modules/reviews/service.ts:133-135` runs work fire-and-forget.
- `server/test/helpers/pg.ts:23,35` dockerAvailable and startPg. `server/test/brief.it.test.ts:35` shows how a test is skipped. `server/vitest.config.ts:16` loads the hermetic setup.
- INSIGHTS: server 2026-11-30 (hermetic env), 2026-12-04 (adapter error types, held stubs), 2026-11-21 (null cost).

## 5. Architecture fit
| Package | Folder | Ring | Change |
|---|---|---|---|
| server | `E/runner.ts` *new* | application | executes a run |
| server | `E/` constants, helpers, repository, service, routes | infra, app, transport | runs, dashboard, reaper |
| server | `src/app.ts` | bootstrap | reaper on start |
| server | `package.json` | - | `verify:l06` |

## 6. Contracts & data
- Routes:
  - `POST /agents/:id/eval-runs` -> 202 C-8. Errors in this order: `not_found`, `eval_model_unconfigured`, `eval_no_cases`, `eval_run_in_progress`.
  - `GET /agents/:id/eval-runs` -> C-9.
  - `GET /eval-runs/:id` -> C-10.
  - `GET /eval/dashboard` -> C-14.
- Snapshot at create:
  - the `eval_runs` row holds agent_name, agent_version, provider, model, system_prompt, strategy, `skills` [{name, version, description, body, trusted}] (C-11 shows only name and version), dataset_version and cases_total;
  - each case gets an `eval_run_results` row (position, case_id, case_name, kind, input_diff, input_meta, expected_output, status `pending`).
- Status flow: queued -> running -> done | partial | failed. The reaper moves queued and running runs to failed.
- The `verify:l06` script is `vitest run test/eval-scoring.test.ts test/eval-snapshot.test.ts test/eval-contract-copy.test.ts test/eval-sensitivity.it.test.ts test/eval.it.test.ts`.

## 7. Data flow
The spec's "An eval run" diagram (Workflow section) holds as planned. The run row and its results are written under the dataset lock, and runner.ts calls reviewer-core once per result.

## 8. Tasks
#### T1 - Run data: constants, snapshot helpers, repository
- **Surface:** backend · **AC:** AC-25, AC-29, AC-30, AC-36, AC-37, AC-40, AC-41, AC-45, AC-48, C-8, C-9, C-10, C-11, C-12, C-13, C-14, C-15
- **Owns:** `server/src/modules/eval/constants.ts`, `server/src/modules/eval/helpers.ts`, `server/src/modules/eval/repository.ts`
- **Depends on:** Plan 014
- **Skills:** drizzle-orm-patterns, postgresql-table-design, onion-architecture
- **INSIGHTS:** server 2026-11-26 (FOR UPDATE)
- **Steps:**
  1. Constants:
     - list sizes: 50 runs, 20 recent runs, 10 recall points;
     - case limit 120 000 ms;
     - messages `timed out after 120 s` and `interrupted by server restart`;
     - a fixed English task line with no PR text.
  2. Helpers:
     - `snapshotRun(agent, skills, cases, datasetVersion)` deep-copies its inputs; `trusted` comes from `isTrustedSkillSource`;
     - C-8...C-15 mappers: C-11 = name and version; a pending result has got 0, findings [] and duration null.
  3. `createRun` inside `withDataset`:
     - the agent has no case -> `eval_no_cases`;
     - the agent has a `queued` or `running` run -> `eval_run_in_progress`;
     - otherwise insert the run (`queued`) and its pending results.
  4. Reads:
     - `getRun(ws, id)` returns results by position and never joins `eval_cases` (AC-25);
     - `listRuns(agentId)` returns 50 runs by `ran_at` desc;
     - `dashboard(ws)` returns the agents by name, then id, each with its case count, newest done/partial run and queued/running run, and the recall of its last 10 done/partial runs, oldest first, nulls left out. It also returns the 20 newest runs of the workspace.
  5. Runner writes: `markRunning`, `saveCaseResult`, `finishRun`.
  6. `reapInterrupted()` runs as one transaction:
     - `queued` and `running` runs -> `failed`, with the error and `finished_at` set;
     - their `pending` results -> `error`, with the same message;
     - the run counters are recomputed.
- **Acceptance:** - [ ] snapshot and run insert share one locked transaction
- **Verify:** `pnpm -C server exec vitest run test/eval-runs.it.test.ts --passWithNoTests` (Docker)

#### T2 - Runner
- **Surface:** backend · **AC:** AC-26, AC-30, AC-31, AC-32, AC-33, AC-34, AC-35, AC-38, AC-39, AC-43, AC-44, AC-102, NFR-1, U-1, U-2, U-5
- **Owns:** `server/src/modules/eval/runner.ts` *new*
- **Depends on:** T1
- **Skills:** onion-architecture, security, typescript-expert
- **INSIGHTS:** reviewer-core 2026-11-21 (null cost); server 2026-12-04 (OpenRouter throws a plain Error)
- **Steps:**
  1. Define the `EvalRunStore` interface (`load`, `markRunning`, `saveCaseResult`, `finishRun`). The T1 repository implements it and the AC-31 unit test fakes it. `RunnerDeps` = { store, llm(provider), parseDiff, caseTimeoutMs }.
  2. `execute(runId)` loads the snapshot once, then handles each result by position:
     - the first result sets the run to `running`;
     - `llm(provider)` is resolved per case, so a removed key gives a case error;
     - the engine call is `withTimeout(reviewPullRequest({ systemPrompt, model, strategy, skills (if any), diff: parseDiff(input_diff), llm, prDescription: body ? title + '\n' + body : title, task }), caseTimeoutMs)`;
     - nothing else goes in: no callers, repoMap, intent, specs, memory or sessionId.
  3. Case outcome:
     - success: `scoreCase({ kind, ranges, kept: review.findings, dropped: dropped.length })` plus tokens, cost and duration_ms;
     - error: status `error`; message `timed out after 120 s` for a TimeoutError, otherwise `err.message`; got 0, tokens 0, cost null, duration null, findings [].
  4. After each case, `saveCaseResult` writes:
     - cases_done, passed, failed and errored;
     - tokens and cost summed over completed cases (cost becomes null once any completed cost is null).
  5. At the end:
     - status `done` with 0 errored, `partial` with at least 1 errored and at least 1 completed, `failed` with 0 completed;
     - `scoreRun` metrics for done and partial, null for failed;
     - `finished_at`; `duration_ms` = sum over completed cases.
  6. `execute` never rejects; it logs a store error.
- **Acceptance:** - [ ] no import of `adapters/`, the DB or Container - [ ] one engine call per case
- **Verify:** `pnpm -C server exec vitest run test/eval-snapshot.test.ts --passWithNoTests`

#### T3 - Service, routes, start-up reaper
- **Surface:** backend · **AC:** AC-28, AC-29, AC-36, AC-37, AC-40, AC-41, AC-42, AC-45, AC-48, NFR-1, C-8, C-9, C-10, C-14, C-15, C-17
- **Owns:** `server/src/modules/eval/service.ts`, `server/src/modules/eval/routes.ts`, `server/src/app.ts`
- **Depends on:** T2
- **Skills:** fastify-best-practices, zod, onion-architecture, security
- **INSIGHTS:** server 2026-12-04 (structural deps; drop AppError details), 2026-12-03 (CRLF)
- **Steps:**
  1. Add `llm(provider)`, `agentsRepo.activeSkillsForAgent` and `agentsRepo.list` to `EvalDeps`. The Container already has them, so `container.ts` does not change. `caseTimeoutMs` is a public field (120 000) handed to the runner.
  2. `startRun(ws, agentId, log)`:
     - unknown agent -> 404;
     - `await deps.llm(agent.provider)`; a ConfigError -> 409 `eval_model_unconfigured`;
     - load the active skills, call `createRun` (its codes become 409);
     - start `void runner.execute(id).catch(log)` and return C-8 with 202.
  3. `listRuns` answers 404 for an unknown agent. `getRun` answers 404 outside the workspace. `dashboard` uses each agent's current name, provider and model.
  4. In `app.ts`, after the review reaper (`:81-86`), call `await container.evals.reapInterrupted()` inside a try/catch that logs a warning on failure.
  5. Routes, each with its response schema:
     - `POST /agents/:id/eval-runs` (202, no body);
     - `GET /agents/:id/eval-runs`;
     - `GET /eval-runs/:id`;
     - `GET /eval/dashboard`.
- **Acceptance:** - [ ] the 202 is sent before any case runs - [ ] no route or service imports an adapter
- **Verify:** `pnpm -C server exec vitest run test/eval-runs.it.test.ts test/eval.it.test.ts --passWithNoTests` (Docker)

#### T4 - `verify:l06` script
- **Surface:** backend · **AC:** AC-49, AC-50, AC-102, NFR-7
- **Owns:** `server/package.json`
- **Depends on:** -
- **Skills:** -
- **INSIGHTS:** server 2026-11-30 (hermetic setup)
- **Steps:**
  1. Add the §6 `verify:l06` script. It reads `vitest.config.ts`, so the hermetic setup runs (NFR-7).
  2. No dependency change.
- **Acceptance:** - [ ] exactly the 5 files - [ ] lockfile unchanged
- **Verify:** `git diff --exit-code main -- server/pnpm-lock.yaml`

## 9. Verification
- `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · `pnpm -C server exec vitest run .it.test` (Docker)
- `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs`: 0 errors, <= 20 warnings
- AC-49, NFR-7: `pnpm -C server verify:l06` with Docker up and no provider key in the environment -> exit 0, reporter lists the 5 files
- Baseline: OLD Windows unit failures (`checks.mjs baseline`).
- manual (stack): AC-50 - stop Docker, then `pnpm -C server verify:l06` -> `eval.it` and `eval-sensitivity.it` skipped, exit 0

## 10. Handoff
- test-writer files:
  - unit `server/test/eval-snapshot.test.ts` *new* (AC-31, with a fake `EvalRunStore`);
  - int `server/test/eval-runs.it.test.ts` *new*;
  - int `server/test/eval.it.test.ts` *new*: AC-49's test, where `startPg` applies all migrations and each of the 9 eval routes answers;
  - int `server/test/eval-sensitivity.it.test.ts` *new* (AC-102).

  Test setup:
  - Each `.it` file is wrapped in `describe.skipIf(!hasDocker)` (AC-50).
  - The stub is `overrides.llm.<provider>`. It counts calls, captures messages, and can hold, throw, or never answer.
  - Set `container.evals.caseTimeoutMs = 50` for AC-44, and poll `GET /eval-runs/:id`.
  - Build the AC-45 app last, because the reaper fails every live run in the DB.

  Items follow the spec Verify:
  - **H1** AC-25 (part) · int: after a case is deleted, `GET /eval-runs/:id` returns the same result.
  - **H2** AC-26 (part) · int: a case with null source runs.
  - **H3** AC-28 (part) · int: run routes return 404 for an unknown id and for another workspace's id.
  - **H4**...**H20** AC-29...AC-45 · int, one each. H6 (AC-31) is unit + int. H12 (AC-37) inserts its runs directly. H18 (AC-43) also covers a schema-failing answer.
  - **H21** AC-48 · int: also a null recall left out.
  - **H22** AC-49 · check (§9).
  - **H23** AC-50 · manual (§9).
  - **H24** AC-102 · int.
  - **H25** NFR-1 · int: 3 cases -> 3 calls; reads -> 0.
  - **H26** NFR-7 · check (§9).
  - **H27**...**H34** C-8...C-15 · int, field by field.
  - **H35** C-17 (part) · int: each run code -> 409.
- architecture-reviewer / security-reviewer:
  - U-1 and U-2 appear only inside the untrusted blocks;
  - no adapter imports;
  - the background error path.
- plan-verifier: spec, §2, §13.

## 11. Risks & mitigations
- withTimeout does not abort. A call that times out still runs and is billed, and its late answer is dropped.
- Building an app fails every live run in the DB. This assumes one API per DB, as `app.ts:79-80` does.
- If the agent is deleted mid-run, its runs are deleted with it and the runner's writes match no row. The runner must not crash. The spec leaves this case open (EC-13 removed).
- vitest silently skips a filter that matches no file, so H22 checks that the reporter lists all 5 files.

## 12. Decisions and recommendations
- **Decisions:**
  - 2026-12-10 - Q: mode -> A: «Single-agent (Recommended)» -> T1...T4
  - 2026-12-10 - Q: AC-102 in `verify:l06` -> A: «Вже в 015 (Recommended)» -> T4, H24
  - 2026-12-10 - Q: case diff (Plan 014) -> A: «Заголовок + patch (Recommended)» -> T2 parses `input_diff` with `container.parseDiff`
  - Readings (the user raised no objection, 2026-12-10):
    - a run's `duration_ms` is the sum over completed cases (AC-38), set when the run ends (AC-34);
    - the AC-44 message is fixed text, while the limit itself is a public field;
    - results still `pending` when the reaper runs become `error` with `interrupted by server restart`;
    - POST checks run in the §6 order;
    - the provider is resolved per case (AC-43: key removed);
    - a `failed` run has null metrics and the counts and sums of its completed cases.
- **Back to spec-creator:** none.

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-25 (part) | T1 | H1 (int) | b7ef892 |
| AC-26 (part) | T2 | H2 (int) | b7ef892 |
| AC-28 (part) | T3 | H3 (int) | b7ef892 |
| AC-29 | T1, T3 | H4 (int) | b7ef892 |
| AC-30 | T1, T2 | H5 (int) | b7ef892 |
| AC-31 | T2 | H6 (unit, int) | b7ef892 |
| AC-32 | T2 | H7 (int) | b7ef892 |
| AC-33 | T2 | H8 (int) | b7ef892 |
| AC-34 | T2 | H9 (int) | b7ef892 |
| AC-35 | T2 | H10 (int) | b7ef892 |
| AC-36 | T1, T3 | H11 (int) | b7ef892 |
| AC-37 | T1, T3 | H12 (int) | b7ef892 |
| AC-38 | T2 | H13 (int) | b7ef892 |
| AC-39 | T2 | H14 (int) | b7ef892 |
| AC-40 | T1, T3 | H15 (int) | b7ef892 |
| AC-41 | T1, T3 | H16 (int) | b7ef892 |
| AC-42 | T3 | H17 (int) | b7ef892 |
| AC-43 | T2 | H18 (int) | b7ef892 |
| AC-44 | T2 | H19 (int) | b7ef892 |
| AC-45 | T1, T3 | H20 (int) | b7ef892 |
| AC-48 | T1, T3 | H21 (int) | b7ef892 |
| AC-49 | T4 | H22 (check) | b7ef892 |
| AC-50 | T4 | H23 (manual) | b7ef892 |
| AC-102 (pulled forward from P3) | T2, T4 | H24 (int) | b7ef892 |
| NFR-1 (part) | T2, T3 | H25 (int) | b7ef892 |
| NFR-7 | T4 | H26 (check) | b7ef892 |
| C-8 | T1, T3 | H27 (int, fields) | b7ef892 |
| C-9 | T1, T3 | H28 (int, fields) | b7ef892 |
| C-10 | T1, T3 | H29 (int, fields) | b7ef892 |
| C-11 | T1 | H30 (int, fields) | b7ef892 |
| C-12 | T1 | H31 (int, fields) | b7ef892 |
| C-13 | T1 | H32 (int, fields) | b7ef892 |
| C-14 | T1, T3 | H33 (int, fields) | b7ef892 |
| C-15 | T1, T3 | H34 (int, fields) | b7ef892 |
| C-17 (part) | T3 | H35 (int) | b7ef892 |
| U-1 | T2 | H8 (via AC-33) | b7ef892 |
| U-2 | T2 | H8 (via AC-33) | b7ef892 |
| U-5 | T2 | H10, H18 (via AC-35, AC-43); AC-5: Plan 014 H5 | b7ef892 |
