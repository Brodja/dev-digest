# Plan 014 - Eval Pipeline, P1a: contracts, schema, scoring, cases API (server)
Status: approved · Date: 2026-12-10 · Mode: single-agent · Branch: hw/l06-eval-pipeline
Spec: SPEC-2026-12-10-eval-pipeline · Path: [specs/2026-12-10-eval-pipeline.md](../../specs/2026-12-10-eval-pipeline.md) · Spec status at planning: approved (2026-12-10; re-approved in 53a2215)

## 1. Goal
This plan builds the case side: the eval contract module (C-1...C-17, both copies), migration 0016 with every P1 table, and a scorer that makes no model call. It also adds the case routes: draft from a decided finding, create, list with last results, edit and delete, each change raising the dataset version.

## 2. Acceptance criteria (from the spec)
- **AC-1** path + overlap; **AC-2** labels; **AC-3** recall; **AC-4** precision; **AC-5** grounding, invalid citations; **AC-6** 0 denominator -> null; **AC-7** pass/fail; **AC-8** expected/got; **AC-9** errored left out; **AC-10** no model call
- **AC-11** draft; **AC-12** dismissed -> must_not_flag; **AC-13** slug name <= 80; **AC-14** open 409; **AC-15** no patch 409; **AC-16** > 65 536 B 409; **AC-17** create 201; **AC-18** name 1-80; **AC-19** name taken; **AC-20** 1-10 valid ranges; **AC-21** same finding; **AC-22** 50 cases
- **AC-23** list + last_result; **AC-24** PUT; **AC-25** (part) delete; **AC-26** (part) source null; **AC-27** dataset version; **AC-28** (part: case routes) 404
- **NFR-1** (part: no call on case routes); **NFR-2** byte-identical module; **NFR-3** migrations from 0016
- **C-1**...**C-7**, **C-16**, **C-17** (part: case codes) · **U-3**, **U-4** -> AC-20

## 3. Out of scope
The spec's non-goals. **Plan 015** takes AC-29...AC-45, AC-48...AC-50, AC-102 (pulled forward), NFR-7, C-8...C-15, U-1, U-2 and U-5, plus the run parts of AC-25, AC-26, AC-28, NFR-1 and C-17. The C-8...C-15 shapes are written here and tested in 015. The P2 and P3 plans take every other AC, NFR-4, NFR-5, U-6 and U-7.

## 4. Context
`E/` = `server/src/modules/eval/` *new*; `SH/` = `server/src/vendor/shared/`.
- `server/src/db/schema/eval.ts:7-20` `eval_cases`; `:22-35` `eval_runs`, one row per case, with `case_id` FK cascade at `:24-26`. Both are unused. The last migration is 0015.
- `SH/contracts/eval-ci.ts:20-89` holds the 5 template blocks. `:3` imports `EvalRun, EvalOwnerKind`, used only by those blocks. The client copy is the same. Both barrels export it at `index.ts:24`. Grep finds no other importer in client, server, mcp-server or tests, so no fixture breaks.
- `SH/contracts/knowledge.ts:73` keeps `EvalCase`. `:300` Provider, `:307` ReviewStrategy and `findings.ts:11` Severity are in both copies.
- `server/src/modules/reviews/repository.ts:39` getPrFiles. `:115-119` findingContext is not workspace-scoped. `db/schema/reviews.ts:18` `agent_id` has no FK; `:45-46` holds accepted_at / dismissed_at.
- `server/src/modules/agents/repository.ts:95` getById; `:328` `.for('update')`.
- `server/src/modules/reviews/diff-loader.ts:38-41` builds header + patch. `server/src/adapters/git/diff-parser.ts:39-43` takes the path from `+++`. `reviewer-core/src/grounding.ts:24-39` builds the new-side line set.
- `server/src/app.ts:132-139` answers type errors with 422. `depcruise.config.cjs:60` forbids service -> `adapters/`.
- INSIGHTS: server 2026-12-03 (UTF-8, CRLF), 2026-12-04 (`*Deps`), 2026-11-26 (FOR UPDATE, empty `.set()`).

## 5. Architecture fit
| Package | Folder | Ring | Change |
|---|---|---|---|
| server, client | `vendor/shared/contracts/eval.ts` *new*, `eval-ci.ts`, `index.ts` | ports | C-1...C-17 |
| server | `db/schema/eval.ts`, `db/schema.ts`, 0016 | infra | tables |
| server | `E/` | app, infra, transport | cases |
| server | `platform/container.ts`, `modules/index.ts` | root | `evals`, `parseDiff` |

## 6. Contracts & data
`contracts/eval.ts` is ASCII only. It imports Severity from `./findings.js` and Provider and ReviewStrategy from `./knowledge.js`. Field names, types and nullability follow the spec's C tables:
```ts
ExpectedRange { file; start_line: int>=1; end_line: int>=1; severity?; category?; title? }  // C-2 record
ExpectedRangeInput = ExpectedRange, end_line optional, no min    // in requests; E/ applies AC-20
EvalCaseRecord (C-1, owner_kind 'agent'), EvalCaseLastResult (C-3), EvalCaseList (C-4), EvalCaseDraft (C-5),
EvalCaseInput (C-6), EvalCaseUpdate (C-7, at least one field), EvalOkResult (C-16), EvalErrorCode (C-17),
EvalRunRecord (C-8), EvalRunList (C-9), EvalRunDetail (C-10), EvalRunSkill (C-11), EvalRunResult (C-12),
EvalRunFinding (C-13), EvalDashboard (C-14), EvalDashboardAgent (C-15), EvalTrendPoint (internal, P3)
```
Schema changes add tables and columns only:
- `eval_cases`: add `kind`, `source_finding_id` (-> findings, ON DELETE SET NULL), `created_at`, `updated_at`. Unique keys: (owner_id, name) and (owner_id, source_finding_id).
- `eval_datasets` *new*: `agent_id` primary key (-> agents, CASCADE), `version` int default 0.
- `eval_runs` becomes the run row. `case_id` becomes nullable and unused. Add `workspace_id`, `agent_id` (-> agents, CASCADE), `status` (default `queued`), the config snapshot (agent_name, agent_version, provider, model, system_prompt, strategy, skills jsonb), `dataset_version` and the other C-8 fields. `ran_at`, `recall`, `precision`, `duration_ms` and `cost_usd` are reused. Index on (agent_id, ran_at).
- `eval_run_results` *new*: `run_id` (-> eval_runs, CASCADE), `position`, `case_id` with **no FK** (AC-25), the case snapshot, the C-12 fields and `status` default `pending`. Unique key (run_id, position).

## 8. Tasks
#### T1 - Eval contract module (both copies)
- **Surface:** backend · **AC:** NFR-2, C-1, C-2, C-3, C-4, C-5, C-6, C-7, C-16, C-17 (C-8...C-15 shapes for 015)
- **Owns:** `server/src/vendor/shared/contracts/eval.ts` *new*, `server/src/vendor/shared/contracts/eval-ci.ts`, `server/src/vendor/shared/index.ts`, `client/src/vendor/shared/contracts/eval.ts` *new*, `client/src/vendor/shared/contracts/eval-ci.ts`, `client/src/vendor/shared/index.ts`
- **Depends on:** -
- **Skills:** zod, typescript-expert, onion-architecture
- **INSIGHTS:** server 2026-12-03 (no PowerShell Set-Content); client 2026-11-21 (`import type` only)
- **Steps:**
  1. Write the §6 shapes; each schema and its type share a name.
  2. In both `eval-ci.ts` copies, delete `:20-89` and remove `EvalRun, EvalOwnerKind` from the `:3` import. Nothing else changes there or in `knowledge.ts`.
  3. Write the same bytes to the client copy.
  4. Add `export * from './contracts/eval.js';` after `eval-ci.js` in both barrels.
- **Acceptance:** - [ ] fields = C tables - [ ] each barrel exports each name once (typechecks pass)
- **Verify:** `git diff --no-index --exit-code server/src/vendor/shared/contracts/eval.ts client/src/vendor/shared/contracts/eval.ts`

#### T2 - Schema + migration 0016
- **Surface:** backend · **AC:** NFR-3, AC-25, AC-26, AC-27
- **Owns:** `server/src/db/schema/eval.ts`, `server/src/db/schema.ts`; generated: `server/src/db/migrations/0016_*.sql` *new*, `meta/0016_snapshot.json` *new*, `meta/_journal.json`
- **Depends on:** -
- **Skills:** drizzle-orm-patterns, postgresql-table-design
- **INSIGHTS:** server 2026-12-04 (the barrel picks up new tables)
- **Steps:**
  1. Make the §6 changes. Keep every template column: a drop next to an add makes drizzle-kit ask a rename question. Use text enums as in `schema/agents.ts:15`.
  2. Add the 2 new tables to the `schema` object (`db/schema.ts:37,75`).
  3. Run `pnpm -C server db:generate`. It must create one `0016_*.sql` with no DROP. Never hand-edit generated files or 0000-0015.
- **Acceptance:** - [ ] a second `db:generate` reports no change
- **Verify:** `pnpm -C server db:generate` · `git diff --name-only main -- server/src/db/migrations`

#### T3 - Pure core: constants, scorer, case helpers
- **Surface:** backend · **AC:** AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, AC-13, AC-16, AC-18, AC-20, NFR-1, U-3, U-4
- **Owns:** `server/src/modules/eval/constants.ts` *new*, `server/src/modules/eval/scoring.ts` *new*, `server/src/modules/eval/helpers.ts` *new*
- **Depends on:** T1
- **Skills:** onion-architecture, typescript-expert, security
- **INSIGHTS:** -
- **Steps:**
  1. Constants: 50 cases, 10 ranges, 80 characters, 65 536 bytes, and the C-17 codes with their statuses.
  2. `scoring.ts`, types only:
     - match = equal file (case-sensitive) and `f.start <= r.end && r.start <= f.end`;
     - `scoreCase({ kind, ranges, kept, dropped })` returns:
       - the labels (AC-2), the status (AC-7) and expected/got (AC-8);
       - must_find_total and must_find_matched (a finding marks every range it overlaps);
       - TP and FP (AC-4);
       - candidate = kept + dropped, invalid = dropped;
     - `scoreRun(results)`: metrics and pass/fail counts come from pass/fail cases only, plus `cases_errored` (AC-9); a 0 denominator gives null (AC-6).
  3. `helpers.ts`:
     - `caseDiff(p, patch)` = the 3 header lines of `diff-loader.ts:38-40`, then the patch;
     - `patchTooLarge` = UTF-8 bytes of the **patch** > 65 536;
     - `draftName` = `must-find-` or `no-`, then the lowercased basename with each run of non-`[a-z0-9]` turned into `-`, then `-<start>` or `-<start>-<end>`; then `-2`, `-3`, ... while the name is taken; the basename part is cut from its end so the whole name, suffix included, is <= 80 characters;
     - `checkName`: trim, then 1-80 code points; otherwise 400 `eval_case_invalid` `name: 1 to 80 characters`;
     - `checkRanges(ranges, diff)`:
       - wrong count -> `expected_output: 1 to 10 ranges`;
       - otherwise `expected_output[<index>]: <problem>` for the first failing range, checked in this order: `start_line must be 1 or more`, `end_line is before start_line`, `file is not in the case diff`, `lines <a>-<b> are outside the diff hunks of <file>` (the new-side line set as in `grounding.ts:24-39`);
       - a missing `end_line` is set to `start_line`.
- **Acceptance:** - [ ] no provider and no I/O in `scoring.ts` or `helpers.ts`
- **Verify:** `pnpm -C server exec vitest run test/eval-scoring.test.ts test/eval-helpers.test.ts --passWithNoTests`

#### T4 - Case repository
- **Surface:** backend · **AC:** AC-19, AC-21, AC-22, AC-23, AC-24, AC-25, AC-26, AC-27, AC-28, C-1, C-3, C-4
- **Owns:** `server/src/modules/eval/repository.ts` *new*
- **Depends on:** T1, T2
- **Skills:** drizzle-orm-patterns, postgresql-table-design, onion-architecture
- **INSIGHTS:** server 2026-11-26 (FOR UPDATE; no empty `.set()`)
- **Steps:**
  1. `withDataset(agentId, fn)`: in a transaction, insert the `eval_datasets` row (ON CONFLICT DO NOTHING), lock it with `.for('update')`, then run `fn(tx, version)`. Every case write goes through it.
  2. `createCase` returns a code in this order: `eval_case_exists` (agent + finding), `eval_case_name_taken`, `eval_case_limit` (50). Otherwise it inserts and adds 1 to the version.
  3. `updateCase` returns `eval_case_name_taken` when another case has the name. With no stored change it writes nothing. Otherwise it sets `updated_at` and adds 1 to the version.
  4. `deleteCase` adds 1 to the version.
  5. Reads:
     - `listCases` by (created_at, id);
     - `datasetVersion` (0 when there is no row);
     - `getCase(ws, id)`, `casesFromFinding`, `caseNames`;
     - `lastResults(caseIds)`: per case, the newest non-`pending` result of a `done`, `partial` or `failed` run.
- **Acceptance:** - [ ] each check and its write share one locked transaction
- **Verify:** `pnpm -C server exec vitest run test/eval-cases.it.test.ts --passWithNoTests` (Docker)

#### T5 - Service, container, routes
- **Surface:** backend · **AC:** AC-11, AC-12, AC-13, AC-14, AC-15, AC-16, AC-17, AC-18, AC-20, AC-23, AC-24, AC-25, AC-28, NFR-1, C-1, C-2, C-4, C-5, C-6, C-7, C-16, C-17, U-3, U-4
- **Owns:** `server/src/modules/eval/service.ts` *new*, `server/src/modules/eval/routes.ts` *new*, `server/src/platform/container.ts`, `server/src/modules/index.ts`
- **Depends on:** T3, T4
- **Skills:** fastify-best-practices, zod, onion-architecture, security
- **INSIGHTS:** server 2026-12-04 (structural deps, the container passes `this`), 2026-12-03 (CRLF files)
- **Steps:**
  1. `EvalDeps` is structural (`db`, `agentsRepo.getById`, `reviewRepo.findingContext` / `getPrFiles`, `parseDiff`). The container gets `parseDiff` (wraps `parseUnifiedDiff`) and `get evals()`.
  2. `source(ws, findingId)` fails in this order:
     - no finding, or the PR is in another workspace -> 404;
     - the finding is open -> 409 `eval_case_finding_open`;
     - no `pr_files` row with `path === finding.file` and a patch -> 409 `eval_case_no_diff`;
     - `patchTooLarge` -> 409 `eval_case_diff_too_large`.

     It returns the kind from the decision, `caseDiff` and `{ title, body }`.
  3. Draft = `source` + `agent_id` (the review's agent if `getById(ws)` finds it, else null) + one range from the finding + `draftName` (no suffix when `agent_id` is null) + `existing_cases`.
  4. Create: agent 404, then `source` (input rebuilt at save time), `checkName`, `checkRanges(parseDiff(input_diff))`, `createCase`, and 201.
  5. PUT checks only the given fields (ranges against the stored diff); Zod strips other keys. DELETE answers `{ ok: true }`. The list answers C-4.
  6. Routes use `IdParams`, `getContext` and T1 response schemas:
     - `GET /findings/:id/eval-case-draft`;
     - `GET` and `POST /agents/:id/eval-cases`;
     - `PUT` and `DELETE /eval-cases/:id`.

     Register them in `modules/index.ts`.
  7. Errors: `ConflictError(code, message)` for conflicts; `new AppError('eval_case_invalid', message, 400)` for an invalid name or range.
- **Acceptance:** - [ ] `E/` imports no `adapters/`, no `Container` and no other module's files - [ ] no case route resolves an LLM
- **Verify:** `pnpm -C server exec vitest run test/eval-cases.it.test.ts --passWithNoTests` (Docker)

## 9. Verification
- `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · `pnpm -C server exec vitest run .it.test` (Docker)
- `pnpm -C client typecheck` · `pnpm -C client test`
- `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs`: 0 errors, <= 20 warnings
- NFR-3: `git diff --name-only main -- server/src/db/migrations` shows only the 0016 SQL, its snapshot and `_journal.json`
- NFR-2: `git diff --no-index --exit-code server/src/vendor/shared/contracts/eval.ts client/src/vendor/shared/contracts/eval.ts`
- Baseline: OLD Windows unit failures (`checks.mjs baseline`).
- manual (stack): apply 0016 locally - `docker compose up -d` then `pnpm -C server db:migrate`

## 10. Handoff
- test-writer. Files:
  - unit `server/test/eval-scoring.test.ts` *new* and `server/test/eval-contract-copy.test.ts` *new*, both in `verify:l06` (Plan 015);
  - unit `server/test/eval-helpers.test.ts` *new*;
  - integration `server/test/eval-cases.it.test.ts` *new*.

  Use an LLM override that counts calls, and insert run rows directly. Each item follows its spec Verify:
  - **H1**...**H10** AC-1...AC-10 · unit, one each. H10: a throwing stub, 0 calls.
  - **H11**...**H28** AC-11...AC-28 · int, one each (H13 unit, H20 unit + int). Additions to the spec's Verify:
    - H11: header + patch; a deleted agent gives null.
    - H13: the spec's 120-character file name case (<= 80, `-12-14` / `-12-14-2`; create accepts both).
    - H14: both routes.
    - H16: 65 536 -> 200, 65 537 -> 409 (patch bytes).
    - H19: create and update.
    - H20: a string `start_line` -> 422.
    - H25 (part): result rows unchanged (DB).
    - H28 (part): every case route, with an unknown id and an id from a second workspace.
  - **H29** NFR-1 (part) · int: 0 calls. **H30** NFR-2 · unit: both copies read as text. **H31** NFR-3 · check (§9).
  - **H32**...**H39**: C-1, C-2, C-3, C-4, C-5, C-6, C-7 (empty body -> 422), C-16 · int, field by field. **H40** C-17 (part) · int: each case code and its status.
- architecture-reviewer / security-reviewer: the `E/` boundaries; `checkRanges` is the only gate before ranges are stored (U-3, U-4). plan-verifier: the spec, §2, §13.

## 11. Risks & mitigations
- NOT NULL columns with no default fail if the table already has rows. Nothing writes the eval tables today.
- Template columns that are no longer used stay in place: `input_files`, `notes`, `case_id`, `actual_output`, `pass`, `citation_accuracy`. Dropping them would bring up the drizzle-kit rename prompt.
- `owner_id` has no FK. Cases of a deleted agent stay as orphan rows, and their routes answer 404.

## 12. Decisions and recommendations
- **Decisions:**
  - 2026-12-10 - Q: mode -> A: «Single-agent (Recommended)» -> T1...T5
  - 2026-12-10 - Q: case diff -> A: «Заголовок + patch (Recommended)» -> T3, T5, H11, H16
  - 2026-12-10 - Q: type-invalid bodies -> A: «Лишити 422 (Recommended)» -> T1 (no min/max in requests), H20, H38
  - 2026-12-10 - Split allowed by the brief: 014 cases / 015 runs. The whole P1 schema goes into 0016.
  - Planner, no user objection:
    - the §6 tables;
    - the `eval_datasets` lock (also AC-41 in 015);
    - `EvalCaseRecord` (`knowledge.ts:73` keeps `EvalCase`), with the `Eval` prefix on RunSkill and OkResult;
    - the scorer in the server (spec: "Scoring is pure code inside the server");
    - `container.parseDiff`.
  - Readings:
    - AC-20 checks a range in the order start, end, file, hunks;
    - AC-18 counts code points;
    - create checks conflicts in the order exists, name, limit.
- **Back to spec-creator:** none.

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-1 | T3 | H1 (unit) | 6fe735b |
| AC-2 | T3 | H2 (unit) | 6fe735b |
| AC-3 | T3 | H3 (unit) | 6fe735b |
| AC-4 | T3 | H4 (unit) | 6fe735b |
| AC-5 | T3 | H5 (unit) | 6fe735b |
| AC-6 | T3 | H6 (unit) | 6fe735b |
| AC-7 | T3 | H7 (unit) | 6fe735b |
| AC-8 | T3 | H8 (unit) | 6fe735b |
| AC-9 | T3 | H9 (unit) | 6fe735b |
| AC-10 | T3 | H10 (unit) | 6fe735b |
| AC-11 | T5 | H11 (int) | 6fe735b |
| AC-12 | T5 | H12 (int) | 6fe735b |
| AC-13 | T3, T5 | H13 (unit) | 6fe735b |
| AC-14 | T5 | H14 (int) | 6fe735b |
| AC-15 | T5 | H15 (int) | 6fe735b |
| AC-16 | T3, T5 | H16 (int) | 6fe735b |
| AC-17 | T5 | H17 (int) | 6fe735b |
| AC-18 | T3, T5 | H18 (int) | 6fe735b |
| AC-19 | T4 | H19 (int) | 6fe735b |
| AC-20 | T3, T5 | H20 (unit, int) | 6fe735b |
| AC-21 | T4 | H21 (int) | 6fe735b |
| AC-22 | T4 | H22 (int) | 6fe735b |
| AC-23 | T4, T5 | H23 (int) | 6fe735b |
| AC-24 | T4, T5 | H24 (int) | 6fe735b |
| AC-25 (part) | T2, T4, T5 | H25 (int) | 6fe735b |
| AC-26 (part) | T2, T4 | H26 (int) | 6fe735b |
| AC-27 | T2, T4 | H27 (int) | 6fe735b |
| AC-28 (part) | T4, T5 | H28 (int) | 6fe735b |
| NFR-1 (part) | T3, T5 | H29 (int) | 6fe735b |
| NFR-2 | T1 | H30 (unit) | 6fe735b |
| NFR-3 | T2 | H31 (check) | 6fe735b |
| C-1 | T1, T4, T5 | H32 (int, fields) | 6fe735b |
| C-2 | T1, T5 | H33 (int, fields) | 6fe735b |
| C-3 | T1, T4 | H34 (int, fields) | 6fe735b |
| C-4 | T1, T4, T5 | H35 (int, fields) | 6fe735b |
| C-5 | T1, T5 | H36 (int, fields) | 6fe735b |
| C-6 | T1, T5 | H37 (int, fields) | 6fe735b |
| C-7 | T1, T5 | H38 (int, fields) | 6fe735b |
| C-16 | T1, T5 | H39 (int, fields) | 6fe735b |
| C-17 (part) | T1, T5 | H40 (int) | 6fe735b |
| U-3 | T3, T5 | H20 (via AC-20) | 6fe735b |
| U-4 | T3, T5 | H20 (via AC-20) | 6fe735b |
