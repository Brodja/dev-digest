# Plan 016 - Eval Pipeline, P2: Turn into eval case, case modal, Evals tab (client)
Status: approved · Date: 2026-12-10 · Mode: single-agent · Branch: hw/l06-eval-pipeline
Spec: SPEC-2026-12-10-eval-pipeline · Path: [specs/2026-12-10-eval-pipeline.md](../../specs/2026-12-10-eval-pipeline.md) · Spec status at planning: approved (2026-12-10)

## 1. Goal
The user turns an accepted or dismissed finding into an eval case through a modal that shows the draft, checks the ranges in the browser and confirms a negative case. On the agent's Evals tab the user sees the metric strip, the case list (edit, delete), starts a run and follows it, and compares two runs with metric deltas, warnings and a word-level prompt diff. Client only: P1 (Plans 014, 015) already serves every route this plan reads.

## 2. Acceptance criteria (from the spec)
- **AC-51** button on decided findings; **AC-52** one draft GET + loading; **AC-53** modal texts; **AC-54** read-only Diff / PR meta; **AC-55** agent picker preselect; **AC-56** browser AC-20 check, badges; **AC-57** Finding skeleton; **AC-58** Save gate; **AC-59** negative confirmation; **AC-60** already a case + link; **AC-61** Save, toast, refresh; **AC-62** Cancel/×/Esc store nothing; **AC-63** draft errors; **AC-64** create errors
- **AC-65** Evals tab after Context; **AC-66** metric strip + deltas; **AC-67** dataset changed; **AC-68** no finished run; **AC-69** scoring note + dashboard link; **AC-70** case rows; **AC-71** list header badges; **AC-72** empty list; **AC-73** edit modal; **AC-74** last-run box; **AC-75** delete with confirm; **AC-76** Run all evals + progress; **AC-77** 2 s polling, end toast; **AC-78** run 409 texts; **AC-79** load error + Retry
- **AC-80** runs table columns; **AC-81** status labels; **AC-82** select box, third tick; **AC-83** selection header, Compare gate; **AC-84** Compare cards, semantic colours; **AC-85** word prompt diff; **AC-87** dataset warning; **AC-88** partial warning; **AC-89** detail error + Retry
- **NFR-4** (part: modal, case row, Compare) plain text; **NFR-5** (part: `eval`, `prReview`, `agents`) strings from messages
- **C-1**...**C-10**, **C-16**, **C-17** (part: client handling) consumed as they are · **U-1**, **U-2** (part: render) -> AC-54 · **U-3**, **U-4** (part: browser check, render) -> AC-56 · **U-6** -> AC-85

## 3. Out of scope
The spec's non-goals; the UI never shows Learn, Reply to author, Promote, Run case / ▶, Run on save, New eval case, the Files tab, the linked issue, 30 days, Stats / CI tabs (not even disabled). **Plans 014/015** (done): AC-1...AC-50, AC-102, NFR-1...NFR-3, NFR-7, C-11...C-15 server side, U-5. **P3 plan**: AC-90...AC-101, AC-103...AC-105, NFR-5 (`shell`), U-7, and the `/eval/<agentId>` page that the AC-69 link opens. AC-86 is removed from the spec.

## 4. Context
`AE/` = `client/src/app/agents/[id]/_components/AgentEditor/`; `PR/` = `client/src/app/repos/[repoId]/pulls/[number]/_components/`; `UI/` = `client/src/vendor/ui/`.
- `server/src/modules/eval/routes.ts:36-114` - the 9 routes; `server/src/vendor/shared/contracts/eval.ts:1-271` (C-1...C-17) and `client/src/vendor/shared/index.ts:25` export them. No route or contract changes here (§12).
- `PR/FindingCard/FindingCard.tsx:50-52` decision flags, `:91-112` Accept / Dismiss row. `PR/FindingCard/styles.ts:16` a decided card has opacity 0.6. `PR/DiffTab/_components/InlineFinding/InlineFinding.tsx:18` renders FindingCard too.
- `PR/FindingsPanel/FindingsPanel.tsx:40-52` window j/k/a/d shortcuts skip only INPUT/TEXTAREA targets; `a`/`d` would act on the finding behind an open modal.
- `AE/constants.ts:11-15` TABS; `AE/AgentEditor.tsx:27-31` tab bodies; `client/src/app/agents/[id]/page.tsx:27` takes `?tab=` from TAB_KEYS. `client/messages/en/agents.json:50` has `editor.tabs.evals` = "Evals".
- `client/messages/en/eval.json:33-75` template sections `caseEditor` and `evalsTab`; no reader (Grep `useTranslations("eval")` in client/src: none). `:2-32` `dashboard` and `:76-83` `page` stay for P3.
- `client/src/lib/api.ts:44-58` ApiError carries `code`; `:67-68` a POST with no body sends no content-type. `client/src/lib/providers.tsx:28` default retry 1; `:36-47` global query (5xx) and mutation toasts; `client/src/lib/mutation-meta.ts:6` LOCAL_ERROR_TOAST. `client/src/lib/toast.tsx:24` useToast.
- `UI/kit/Modal.tsx:20-24` backdrop click calls onClose; no Esc handling. `UI/kit/CodeEditor.tsx:11-31` controlled textarea, extra props reach it. `UI/kit/Checkbox.tsx:5-16`. `UI/kit/SelectInput.tsx:10-20` no aria-label. `UI/kit/Tabs.tsx:5-15`. `UI/primitives/ErrorState.tsx:6-16` onRetry. `UI/primitives/IconBtn.tsx:25` onClick has no event. `UI/icons.tsx:31` FlaskConical.
- `server/src/adapters/git/diff-parser.ts:14-79` and `server/src/modules/eval/helpers.ts:72-109`: the new-side line set and the AC-20 check order and messages that the browser check mirrors.
- `client/src/test/strict-intl.tsx:10-29` StrictIntl; `client/src/test/eval-contract.test.ts:41-56` compares the contract copies (NFR-2, Plan 014).
- Design (data, not code): `findings.jsx:19-46` (ActionRow, findingToSeed); `screen_cizruns.jsx:56-104` (case editor); `components2.jsx:75-97` (EvalCaseRow); `screen_agents.jsx:162-201` (strip, EvalsTab); `screen_skills.jsx:286-341` (diffTokens, RunCompare), `:412-418` (third tick drops the first), `:456-476` (runs table).
- INSIGHTS client: 2026-11-21 (`import type` only from `@devdigest/shared`), 2026-11-26 (LOCAL_ERROR_TOAST; FormField label needs aria-label), 2026-11-27 (window.confirm in manual checks), 2026-12-03 (stub global fetch; filter tests by a path fragment, not `[repoId]`; pass pre-formatted strings to placeholders), 2026-12-05 (a namespace loads when `useTranslations` is called; client tests must not import from `server/`).

## 5. Architecture fit
| Package | Folder | Client layer | Change |
|---|---|---|---|
| client | `src/lib/hooks/eval.ts` *new*, `hooks/index.ts` | lib (server state) | 8 hooks |
| client | `src/lib/eval-format.ts` *new* | lib (pure, 2+ places) | metric, delta, cost, time format |
| client | `messages/en/eval.json`, `prReview.json` | i18n | §6 keys |
| client | `src/components/EvalCaseModal/` *new* | shared component (PR page + agent page) | case modal, create and edit |
| client | `PR/FindingCard/` | route component | the button |
| client | `src/components/RunsTable/` *new* | shared component (agent Evals tab + P3 agent page) | runs table, selection |
| client | `src/components/CompareModal/` *new* | shared component (opened by RunsTable) | Compare, word diff |
| client | `AE/constants.ts`, `AE/AgentEditor.tsx`, `AE/_components/EvalsTab/` *new* | route component | tab, strip, cases; renders RunsTable |

RunsTable and CompareModal go to `src/components/` now (Q5 = B), ahead of frontend-architecture rule 2 ("colocate first"). The spec already names their second consumer: AC-100, the `/eval/<agentId>` agent page of P3 on this same branch, shows "the runs table and the Compare flow of AC-80…AC-89". Promoting them now saves a move in P3. They are two sibling folders with no nesting: RunsTable imports `@/components/CompareModal`, and both import only `@/lib` and `@/vendor` besides that (direction `components → lib → vendor`, never `app`).

Design deviations (the spec wins; each is from the spec's Design references):
- hw-design-1: only "Turn into eval case" is added after Dismiss (ghost, sm, FlaskConical, as `findings.jsx:24-25`); no Learn, no Reply to author.
- hw-design-6: no Files tab, linked issue, Run on save, Run case; added Agent picker, banner, confirmation checkbox, "Already an eval case" line. The name comes from file and lines (AC-13), not the title. A negative case shows its ranges as JSON with "assert empty" (N5), not `[]`.
- hw-design-5: "CITATION ACCURACY" -> "GROUNDING", "TRACES PASSED" -> "CASES PASSED". No "New eval case", no per-row ▶, no Stats / CI tabs. The badge counts every case (AC-71). The runs table and Compare are added under the cases. An `error` row status is added.
- hw-design-4: "Citation" -> "Grounding"; no "Promote v7"; delta colours are semantic (a rising cost is `--crit`, the design shows it green); AC-87 / AC-88 warnings added; subtitle "on dataset d<n>" replaces "20-trace gold set".
- hw-design-3 table: adds Model, Dataset and Status columns.

## 6. Contracts & data
No contract, route or schema change. Every type is `import type` from `@devdigest/shared`.

Hooks (`src/lib/hooks/eval.ts`), query keys `["eval-case-draft", findingId]`, `["eval-cases", agentId]`, `["eval-runs", agentId]`, `["eval-run", runId]`:
```ts
useEvalCaseDraft(findingId: string)            // GET /findings/:id/eval-case-draft -> EvalCaseDraft; retry false, gcTime 0
useCreateEvalCase()  // { agentId, body: EvalCaseInput } -> POST /agents/:id/eval-cases; meta LOCAL_ERROR_TOAST; invalidates cases(agentId)
useUpdateEvalCase()  // { id, agentId, body: EvalCaseUpdate } -> PUT /eval-cases/:id; invalidates cases(agentId)
useDeleteEvalCase()  // { id, agentId } -> DELETE /eval-cases/:id (EvalOkResult); invalidates cases(agentId)
useEvalCases(agentId: string)                  // GET /agents/:id/eval-cases -> EvalCaseList; retry false
useEvalRuns(agentId: string)                   // GET /agents/:id/eval-runs -> EvalRunList; retry false;
                                               // refetchInterval 2000 while a run is queued or running, else false
useStartEvalRun()    // { agentId } -> POST /agents/:id/eval-runs, no body; meta LOCAL_ERROR_TOAST; invalidates runs(agentId)
useEvalRunDetails(runIds: readonly string[])   // useQueries, GET /eval-runs/:id -> EvalRunDetail; retry false
```
`src/lib/eval-format.ts` (pure; components wrap the results in `t()`):
```ts
pct(v: number | null): number | null                       // Math.round(v * 100)
pctDelta(next, prev): { dir: 'up' | 'down'; n: number } | null   // n = round(|next - prev| * 100); null if a value is null or n = 0
costText(v: number | null): string | null                  // v < 0.01 ? v.toFixed(4) : v.toFixed(2); no "$"
costDelta(next, prev): { dir; text: string } | null        // text = costText(|next - prev|); null if a value is null or the difference is 0 at 4 decimals (Q4)
ranAtText(iso: string): string                             // local time "YYYY-MM-DD HH:mm"
isActiveRun(status) / isFinishedRun(status)                // queued|running / done|partial
finishedPair(runs): [newest | null, previous | null]       // the 2 newest done/partial runs of a newest-first list
```
Messages: replace `eval.json` sections `caseEditor` and `evalsTab` (no reader) with the keys below; keep `dashboard` and `page`.
- `prReview.finding`: `turnIntoEvalCase` "Turn into eval case" · `evalCaseTitleAccepted` "Create a 'must find' eval case from this finding" · `evalCaseTitleDismissed` "Create a 'must NOT comment' eval case from this dismissal"
- `eval.format`: `na` "—" · `pct` "{value}%" · `cost` "${value}" · `version` "v{n}" · `dataset` "d{n}" · `ratio` "{passed}/{total}"
- `eval.caseModal`: `titleLoading` "Eval case" · `title` "Eval case · {name}" · `subtitleAccepted` "Seeded from an accepted finding · assert the expected output" · `subtitleDismissed` "Seeded from a dismissed finding · assert the expected output" · `subtitleEdit` "{agent} · simulate a PR and assert the expected output" · `bannerPositive` "Positive case — MUST find “{title}” at {file}:{lines}" · `bannerNegative` "Negative case — MUST NOT comment on {file}:{lines} ({title})" · `agent` "Agent" · `agentNone` "Select an agent" · `name` "Name" · `input` "Input" · `tabDiff` "Diff" · `tabPrMeta` "PR meta" · `prTitle` "Title" · `prBody` "Description" · `noDescription` "No description" · `expectedOutput` "Expected output" · `expectedNone` "Expected: no finding here" · `validJson` "valid JSON" · `assertEmpty` "assert empty" · `invalidJson` "invalid JSON" · `skeleton` "Finding skeleton" · `confirmNegative` "I confirm the agent must not comment on this range" · `alreadyCase` "Already an eval case: {name}" · `cancel` "Cancel" · `save` "Save" · `close` "Close" · `saved` "Saved eval case {name} for {agent}" · `nameTaken` "Another eval case of this agent is already named {name}" · `noDiff` "No diff is stored for this file (binary, too large for GitHub, or not loaded), so it cannot become an eval case." · `diffTooLarge` "This file's diff is larger than 64 KB and cannot become an eval case." · `draftError` "Could not load the eval case draft." · `lastPassed` "Last run passed" · `lastFailed` "Last run failed" · `lastError` "Last run error" · `lastResult` " · expected {expected, plural, one {# finding} other {# findings}}, got {got} · {seconds}s · {cost}" · `lastErrorDetail` " · {message}"
- `eval.caseModal.problems`: `notJson` "not valid JSON" · `count` "expected_output: 1 to 10 ranges" · `startLine` "expected_output[{index}]: start_line must be 1 or more" · `endLine` "expected_output[{index}]: end_line is before start_line" · `file` "expected_output[{index}]: file is not in the case diff" · `hunks` "expected_output[{index}]: lines {a}-{b} are outside the diff hunks of {file}"
- `eval.evalsTab`: `metrics` "Eval metrics" · `dashboardLink` "View full dashboard →" · `recall` "RECALL" · `precision` "PRECISION" · `grounding` "GROUNDING" · `casesPassed` "CASES PASSED" · `deltaUp` "▲ {n}pt" · `deltaDown` "▼ {n}pt" · `datasetChanged` "dataset changed" · `invalidCitations` "{count, plural, one {# invalid citation} other {# invalid citations}}" · `scoringNote` "Scoring is mechanical — a finding counts when file matches and line ranges overlap. No model call in the scorer." · `casesHeading` "Eval cases" · `passing` "{passed} / {total} passing" · `caseCount` "{count, plural, one {# case} other {# cases}}" · `runAll` "Run all evals" · `running` "Running {done} / {total} cases…" · `empty` "No eval cases yet. Turn an accepted or dismissed finding into an eval case from a pull request's Agent runs tab." · `mustFind` "must find" · `mustNotFlag` "must not flag" · `expectedGot` "expected {expected, plural, one {# finding} other {# findings}}, got {got}" · `error` "error: {message}" · `neverRun` "never run" · `chip` "{severity} · {category}" · `assertEmpty` "assert empty" · `edit` "Edit" · `delete` "Delete" · `deleteConfirm` "Delete eval case {name}? Past runs keep their results." · `runFinished` "Eval run finished — {passed}/{total} cases passed" · `runFailed` "Eval run failed: {error}" · `noKey` "No API key for {provider} — add one in Settings" · `inProgress` "A run of this agent is already in progress" · `noCases` "Add an eval case first" · `loadError` "Could not load eval data."
- `eval.runsTable`: `title` "Recent runs" · `selectHint` "Select two runs to compare" · `selected` "{count} selected" · `compare` "Compare" · `ranAt` "Ran at" · `version` "Version" · `model` "Model" · `dataset` "Dataset" · `status` "Status" · `recall` "Recall" · `precision` "Precision" · `grounding` "Grounding" · `pass` "Pass" · `cost` "Cost" · `queued` "Queued" · `running` "Running {done}/{total}" · `partial` "Partial · {count} errored" · `failed` "Failed"
- `eval.compare`: `title` "Compare runs · v{old} → v{new}" · `subtitleSame` "Old prompt vs new — metric deltas and prompt diff on dataset d{d}" · `subtitleDiff` "Old prompt vs new — metric deltas and prompt diff on datasets d{a} / d{b}" · `recall` "Recall" · `precision` "Precision" · `grounding` "Grounding" · `cost` "Cost" · `pair` "{old} → {new}" · `deltaUpPt` "▲ {n}pt" · `deltaDownPt` "▼ {n}pt" · `deltaUpCost` "▲ {n}" · `deltaDownCost` "▼ {n}" · `datasetWarning` "Different case sets: d{a} vs d{b} — metric deltas are not comparable." · `partialWarning` "Run v{version} finished with {errored} errored case(s) — its metrics cover {completed} of {total} cases." · `promptDiff` "System prompt diff" · `legendOld` "v{version} (old)" · `legendNew` "v{version} (new)" · `promptUnchanged` "System prompt unchanged" · `close` "Close" · `loadError` "Could not load the run details."

## 7. Data flow
The spec's two sequence diagrams hold as drawn: the modal GETs the draft and POSTs the case; the Evals tab POSTs a run, then polls `GET /agents/:id/eval-runs` every 2 s while a run is queued or running.

## 8. Tasks
#### T1 - Eval hooks, format helpers, messages
- **Surface:** client · **AC:** AC-61, AC-66, AC-74, AC-76, AC-77, AC-79, AC-80, AC-84, NFR-5, C-1, C-2, C-3, C-4, C-5, C-6, C-7, C-8, C-9, C-10, C-16, C-17
- **Owns:** `client/src/lib/hooks/eval.ts` *new*, `client/src/lib/hooks/index.ts`, `client/src/lib/eval-format.ts` *new*, `client/messages/en/eval.json`, `client/messages/en/prReview.json`
- **Depends on:** -
- **Skills:** frontend-architecture, react-best-practices, security
- **INSIGHTS:** client 2026-11-21 (`import type`), 2026-11-26 (LOCAL_ERROR_TOAST), 2026-12-03 (pre-formatted placeholder strings)
- **Steps:**
  1. Write the §6 hooks over `api` (`../api`). The draft query has `retry: false` and `gcTime: 0`, so each opening sends one GET (AC-52, AC-63). Every eval query has `retry: false` (AC-79, AC-89). `useEvalRuns` polls as `usePrRuns` does (`client/src/lib/hooks/reviews.ts:46-47`), at 2000 ms.
  2. Add `export * from "./eval";` to `hooks/index.ts`.
  3. Write `eval-format.ts` by §6; no React, no strings other than digits.
  4. Write the §6 message keys; replace `eval.json` `caseEditor` and `evalsTab`; keep `dashboard` and `page`.
- **Acceptance:** - [ ] no value import from `@devdigest/shared` - [ ] `eval.json` and `prReview.json` are valid JSON with the §6 texts
- **Verify:** `pnpm -C client exec vitest run eval-format hooks/eval --passWithNoTests`

#### T2 - EvalCaseModal (create and edit)
- **Surface:** client · **AC:** AC-52, AC-53, AC-54, AC-55, AC-56, AC-57, AC-58, AC-59, AC-60, AC-61, AC-62, AC-63, AC-64, AC-73, AC-74, NFR-4, NFR-5, C-2, C-5, C-6, C-7, C-17, U-1, U-2, U-3, U-4
- **Owns:** `client/src/components/EvalCaseModal/` *new*: `EvalCaseModal.tsx`, `index.ts`, `helpers.ts`, `styles.ts`, `_components/CaseForm/`, `_components/InputPane/`, `_components/ExpectedPane/` (each `<Name>.tsx`, `index.ts`, `styles.ts`)
- **Depends on:** T1
- **Skills:** frontend-architecture, react-best-practices, security
- **INSIGHTS:** client 2026-11-21 (no value import: hand-written shape check, local severity list `satisfies readonly Severity[]`), 2026-11-26 (aria-label on TextInput and CodeEditor)
- **Steps:**
  1. `helpers.ts`, pure:
     - `parseCaseDiff(diff)` -> ordered `Map<file, number[]>`: a port of `diff-parser.ts:14-79` plus `helpers.ts:72-86` (path from the `+++ ` line without `b/`; context and added lines advance the new-side cursor; a hunk with no such line falls back to `newStart`...`newStart + max(newLines, 1) - 1`);
     - `checkExpected(text, files)` -> `{ ok: true, ranges }` or `{ ok: false, problem }` with a `caseModal.problems` key and its params. `JSON.parse` fails -> `notJson`. Parsed value is not an array of range objects (`file` string, integer `start_line`, optional integer `end_line`, optional severity of the 3 values, optional string category and title) -> `notJson` (Q2). Then in the order of `helpers.ts:93-106`: count 1-10, `start_line` >= 1, `end_line` (absent = `start_line`) >= `start_line`, file in the map, a line of `start_line`...`end_line` in the file's set;
     - `appendSkeleton(text, files)` -> the array plus `{ "severity": "WARNING", "category": "bug", "title": "", "file": <first map key>, "start_line": <its first line>, "end_line": <same> }`, `JSON.stringify(_, null, 2)`;
     - `lineLabel(start, end)` -> `a` or `a-b`; `lineKind(line)` -> `add` (`+`, not `+++`), `del` (`-`, not `---`), `hunk` (`@@`), else `plain`.
  2. `EvalCaseModal` props: `{ mode: "create"; findingId; onClose }` | `{ mode: "edit"; evalCase: EvalCaseRecord; agentName; onClose }`. It renders `UI` Modal (width 920) through `createPortal(..., document.body)`, because a decided card has opacity 0.6 (`styles.ts:16`). The dialog wrapper has `tabIndex={-1}` and takes focus on mount. Its `onKeyDown` calls `onClose` on Escape and stops propagation, so the FindingsPanel shortcuts (`FindingsPanel.tsx:40-52`) never act behind it. Modal × and the backdrop call `onClose`.
  3. Create mode: while the draft loads, title `titleLoading` and a Skeleton (AC-52). On error:
     - `eval_case_no_diff` -> `noDiff`; `eval_case_diff_too_large` -> `diffTooLarge`; footer Close only;
     - any other -> ErrorState (title `draftError`, body `error.message`, onRetry `refetch`).

     On success it mounts `CaseForm` with the draft, so the form state starts from the data (no syncing effect).
  4. `CaseForm` state: name, JSON text (`JSON.stringify(expected_output, null, 2)`), agent id (create: `draft.agent_id ?? ""`), confirmed (false), save error. Derived on each render: `checkExpected` over `parseCaseDiff` (memo by diff); `existing = existing_cases.find(c => c.owner_id === agentId)`.
     - Header: title `title` with the draft name (create) or the case name (edit); subtitle `subtitleAccepted` / `subtitleDismissed` (by kind) or `subtitleEdit`.
     - Left (`InputPane`): create only the banner (`bannerPositive` / `bannerNegative`, from `expected_output[0]`: title, file, `lineLabel`) and the Agent SelectInput (`agentNone` with value "" first, then `useAgents()` sorted by name); the Name TextInput (`aria-label`); `input` label; Tabs Diff / PR meta. Diff: a `<pre>` with one line element per diff line, background `var(--code-add)` / `var(--code-del)` by `lineKind`, `@@` lines in `var(--accent-text)`. PR meta: `prTitle` + title, `prBody` + body (`white-space: pre-wrap`), or `noDescription` when the body is null or blank.
     - Right (`ExpectedPane`): label `expectedOutput`, or `expectedNone` for must_not_flag; badge `validJson` (`assertEmpty` for must_not_flag) in `--ok`, or `invalidJson` in `--crit` followed by the translated problem; `skeleton` button, disabled unless the check is ok with fewer than 10 ranges; CodeEditor (`aria-label` = `expectedOutput`). Edit mode with `last_result`: the AC-74 box: `lastPassed` / `lastFailed` / `lastError`, then `lastResult` (seconds = `(duration_ms / 1000).toFixed(1)`, cost = `format.cost` of `costText`, or `format.na`) or `lastErrorDetail`. Create mode with `existing`: `next/link` to `/agents/<owner_id>?tab=evals` whose text is `alreadyCase` with that name.
     - Footer: create + must_not_flag -> Checkbox `confirmNegative` (unticked on mount); Cancel (`onClose`); Save.
  5. Save, create: enabled only when the check is ok, an agent is selected, `existing` is unset, the box is ticked for must_not_flag, and no request is pending. It sends `{ agentId, body: { source_finding_id, name, expected_output: ranges } }`. On 201: toast `saved` (the response name, the picked agent's name), `onClose()`. On error the modal stays open with the edits: `eval_case_name_taken` -> `nameTaken` with the trimmed name, any other -> `error.message`.
  6. Save, edit: enabled when the check is ok and no request is pending (AC-56 gate). It sends one PUT `{ name, expected_output: ranges }`; on 200 `onClose()`. An error keeps the modal open; the global toast shows it (§12).
  7. Text only: no `Markdown`, no `dangerouslySetInnerHTML` (NFR-4, U-1...U-4).
- **Acceptance:** - [ ] the modal never renders a Learn, Run case, Run on save or Files control - [ ] `helpers.ts` is pure
- **Verify:** `pnpm -C client exec vitest run EvalCaseModal --passWithNoTests`

#### T3 - "Turn into eval case" on the finding card
- **Surface:** client · **AC:** AC-51, AC-52, NFR-5
- **Owns:** `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/FindingCard.tsx`
- **Depends on:** T2
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-12-05 (namespace at call: the `eval` namespace stays inside the modal, so `FindingCard.test.tsx:31` with only `prReview` still passes); 2026-11-21 (leave the borderColor oddity alone)
- **Steps:**
  1. After Dismiss (`:102-111`), only while `accepted || dismissed`: `Button kind="ghost" size="sm" icon="FlaskConical"` with text `finding.turnIntoEvalCase` and `title` `evalCaseTitleAccepted` (accepted) or `evalCaseTitleDismissed` (dismissed).
  2. Its click sets local `evalOpen`; render `{evalOpen && <EvalCaseModal mode="create" findingId={f.id} onClose={() => setEvalOpen(false)} />}` (import `@/components/EvalCaseModal`).
- **Acceptance:** - [ ] an open finding renders no such button
- **Verify:** `pnpm -C client exec vitest run FindingCard --passWithNoTests`

#### T4 - Compare modal
- **Surface:** client · **AC:** AC-84, AC-85, AC-87, AC-88, AC-89, NFR-4, NFR-5, C-10, U-6
- **Owns:** `client/src/components/CompareModal/` *new*: `CompareModal.tsx`, `helpers.ts`, `index.ts`, `styles.ts`
- **Depends on:** T1
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-12-03 (pre-formatted strings)
- **Steps:**
  1. `helpers.ts`: `wordDiff(old, new)` -> `{ text, kind: 'same' | 'add' | 'del' }[]`. Tokens come from `split(/(\s+)/)`. Strip the common prefix and suffix tokens, then take the LCS of the middle (the algorithm of `screen_skills.jsx:286-301`, DP rows as `Int32Array`). `orderRuns(a, b)` -> `[old, new]` by `Date.parse(ran_at)`.
  2. Props `{ runIds: [string, string]; onClose }`. `useEvalRunDetails(runIds)`; Modal (width 960) through `createPortal`. While loading, a Skeleton. A failed detail -> ErrorState (title `loadError`, body its message, onRetry = refetch of that query only) (AC-89).
  3. Loaded:
     - title `title` (agent versions); subtitle `subtitleSame` (d) or `subtitleDiff` (a = old, b = new);
     - above the cards: `datasetWarning` (a = old, b = new) when the dataset versions differ; one `partialWarning` per `partial` run, old first: version, errored = `cases_errored`, completed = `cases_passed + cases_failed`, total = `cases_total`;
     - cards Recall, Precision, Grounding: `pair` of `format.pct` or `format.na`, then `pctDelta(new, old)` as `deltaUpPt` in `var(--ok)` / `deltaDownPt` in `var(--crit)`;
     - card Cost: `pair` of `costText` or `format.na`, then `costDelta(new, old)` as `deltaUpCost` in `var(--crit)` / `deltaDownCost` in `var(--ok)`;
     - a null value shows `format.na` and no delta.
  4. `promptDiff` label, legend `legendOld` / `legendNew` (swatches `--code-del` / `--code-add`). Equal prompts -> `promptUnchanged` above the new prompt as plain text. Otherwise a `mono` block (`white-space: pre-wrap`): `del` spans with `var(--code-del)` and `line-through`, `add` spans with `var(--code-add)`, `same` plain. Text nodes only (NFR-4, U-6).
  5. Footer: `close` button -> `onClose`.
- **Acceptance:** - [ ] no Promote button - [ ] equal prompts make no add/del span
- **Verify:** `pnpm -C client exec vitest run src/components/CompareModal --passWithNoTests`

#### T5 - Runs table with selection
- **Surface:** client · **AC:** AC-80, AC-81, AC-82, AC-83, AC-84, NFR-5, C-8, C-9
- **Owns:** `client/src/components/RunsTable/` *new*: `RunsTable.tsx`, `helpers.ts`, `index.ts`, `styles.ts`
- **Depends on:** T4
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** -
- **Steps:**
  1. `helpers.ts`: `toggleSelected(sel, id)`: remove it if ticked; append if fewer than 2 are ticked; else `[sel[1], id]` (`screen_skills.jsx:412`). `statusLabel(run)` -> `queued` / `running` (done, total) / `partial` (count = `cases_errored`) / `failed` / null for `done`.
  2. Props `{ runs: EvalRunRecord[] }` (newest first). State: ticked ids in tick order, `compareIds`.
  3. Header: `title`, then `selectHint` (0 ticked) or `selected` (count), and the `compare` button, enabled only with exactly 2 ticked; it sets `compareIds`.
  4. One row per run:
     - a Checkbox only for `done` / `partial`;
     - `ranAtText`; `format.version`; model; `format.dataset`;
     - the status label (`failed` in a span with `title` = `run.error`);
     - Recall / Precision / Grounding as `ProgressBar` (accent / ok / warn) plus `format.pct`, or `format.na` with no bar;
     - `format.ratio` (`cases_passed`, `cases_total`); `format.cost` of `costText`, or `format.na`.
  5. `{compareIds && <CompareModal runIds={compareIds} onClose={() => setCompareIds(null)} />}` (import `@/components/CompareModal`).
- **Acceptance:** - [ ] queued, running and failed rows have no checkbox - [ ] no import from `src/app/`
- **Verify:** `pnpm -C client exec vitest run src/components/RunsTable --passWithNoTests`

#### T6 - Evals tab
- **Surface:** client · **AC:** AC-65, AC-66, AC-67, AC-68, AC-69, AC-70, AC-71, AC-72, AC-73, AC-75, AC-76, AC-77, AC-78, AC-79, NFR-4, NFR-5, C-1, C-3, C-4, C-9, C-16, C-17
- **Owns:** `AE/constants.ts`, `AE/AgentEditor.tsx`, `AE/_components/EvalsTab/` *new*: `EvalsTab.tsx`, `helpers.ts`, `index.ts`, `styles.ts`, `hooks/useRunWatcher.ts`, `hooks/index.ts`, `_components/MetricStrip/`, `_components/CaseRow/` (each `<Name>.tsx`, `index.ts`, `styles.ts`)
- **Depends on:** T2, T5
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-11-26 (AgentEditor keeps ConfigTab mounted hidden; add Evals like Skills / Context), 2026-11-27 (window.confirm)
- **Steps:**
  1. `AE/constants.ts`: add `{ key: "evals", labelKey: "editor.tabs.evals", icon: "FlaskConical" }` after `context`. `AE/AgentEditor.tsx`: `{tab === "evals" && <EvalsTab agent={agent} />}`; update the file comments.
  2. `EvalsTab({ agent })`: `useEvalCases`, `useEvalRuns`, `useStartEvalRun`, `useDeleteEvalCase`, `useRunWatcher`. While loading, Skeletons. A failed query -> ErrorState (title `loadError`, body its message, onRetry = refetch of the failed query only) (AC-79).
  3. Metrics section: label `metrics`; `next/link` `dashboardLink` to `/eval/${agent.id}`; `MetricStrip`; `scoringNote`.
     - `MetricStrip({ runs })` uses `finishedPair`. It shows 4 cards: `recall` / `precision` / `grounding` (`format.pct` or `format.na`; colours accent / ok / warn as the design) and `casesPassed` (`format.ratio`).
     - Deltas `deltaUp` / `deltaDown` from `pctDelta`: `var(--ok)` up, `var(--crit)` down. When both runs exist with different `dataset_version`, `datasetChanged` replaces each delta. Deltas apply to the 3 percentage cards only; CASES PASSED has no delta and no `datasetChanged` (Q3, §12).
     - The GROUNDING card adds `invalidCitations` (count = `invalid_citations`).
     - No finished run -> 4 `format.na`, no delta, no citation line (AC-68).
  4. Cases header: `casesHeading`, badge `passing` (passed = cases whose `last_result.status` is `pass`, total = all cases), badge `caseCount`, `format.dataset` (`dataset_version`).
     - `runAll` button: disabled when there is no case, a run is queued or running, or the POST is pending. One click sends one POST.
     - While a run is active: `running` (done = `cases_done`, total = `cases_total`) next to it.
     - A POST error shows inline: `eval_model_unconfigured` -> `next/link` to `/settings/api-keys` with text `noKey` (`agent.provider`); `eval_run_in_progress` -> `inProgress`; `eval_no_cases` -> `noCases`; any other -> `error.message`.
  5. Rows: no case -> `empty`. Otherwise one `CaseRow` per case, in C-4 order:
     - the status icon in a span with `data-status` `pass` (CheckCircle, `--ok`), `fail` (XCircle, `--crit`), `error` (AlertTriangle, `--warn`) or `never` (Dot, muted);
     - the name; the tag `mustFind` / `mustNotFlag`;
     - the line `expectedGot`, `error` or `neverRun`;
     - the chip: `chip` (first range's severity and category; only the present part when one is missing, none when both are) for must_find, `assertEmpty` for must_not_flag;
     - IconBtns `edit` and `delete` inside a span that stops click propagation.

     A row click or Edit opens `<EvalCaseModal mode="edit" evalCase={c} agentName={agent.name} ... />`. Delete: `window.confirm(t("deleteConfirm", { name }))`, then one `useDeleteEvalCase` call.
  6. `<RunsTable runs={runs.data.runs} />` below the cases (import `@/components/RunsTable`).
  7. `useRunWatcher(agentId, runs)`: a ref keeps the id of the queued or running run. When the run with that id appears with `done` or `partial`, toast `runFinished` (`cases_passed`, `cases_total`); with `failed`, toast `runFailed` (`error`). Then invalidate `["eval-cases", agentId]` and keep the new active id. A first load with an active run only stores its id, so polling resumes after a reload (AC-77).
- **Acceptance:** - [ ] tabs in order Config, Skills, Context, Evals - [ ] no New eval case, ▶ or Run case control
- **Verify:** `pnpm -C client exec vitest run EvalsTab AgentEditor --passWithNoTests`

## 9. Verification
- `pnpm -C client typecheck` · `pnpm -C client test` (PowerShell: prefix `fnm env --shell powershell | Out-String | Invoke-Expression;`). Baseline: `checks.mjs baseline`.
- No server, reviewer-core or contract change: `git diff --name-only HEAD -- server reviewer-core client/src/vendor` prints nothing.
- manual (stack): AC-51 - the expanded accepted finding vs hw-design-1 - `./scripts/dev.sh`, then `/repos/<repoId>/pulls/<n>?tab=findings`
- manual (stack): AC-53 - the case modal of an accepted finding vs hw-design-6 - same page, "Turn into eval case"
- manual (stack): AC-70 - the Evals tab vs hw-design-5 - `/agents/<id>?tab=evals`
- manual (stack): AC-80 - the runs table vs hw-design-3's table - same page; uses the runs made for the manual part of the homework, no extra paid run
- manual (stack): AC-84 - Compare of two runs vs hw-design-4 (the homework screenshot) - same page, tick two runs, Compare

## 10. Handoff
- test-writer. Files (all client, unit, Vitest + RTL):
  - `client/src/lib/eval-format.test.ts` *new*; `client/src/lib/hooks/eval.test.tsx` *new*;
  - `client/src/components/EvalCaseModal/helpers.test.ts` *new*, `EvalCaseModal.test.tsx` *new*;
  - `PR/FindingCard/FindingCard.test.tsx` and `AE/AgentEditor.test.tsx` (add cases);
  - `AE/_components/EvalsTab/EvalsTab.test.tsx` *new*;
  - `client/src/components/RunsTable/RunsTable.test.tsx` *new*, `client/src/components/CompareModal/CompareModal.test.tsx` *new*.

  Test setup:
  - render under a fresh `QueryClient` (retry false), `ToastProvider`, and `StrictIntl` with the namespaces the component reads (`eval`; plus `prReview` for FindingCard, `agents` for AgentEditor);
  - stub global `fetch` with JSON or the error envelope (INSIGHTS 2026-12-03), never `vi.mock("@/lib/api")`;
  - modals are portaled: query with `screen`;
  - build expected "Ran at" cells with the same local-time rule;
  - fake timers for polling; spy `window.confirm`.

  Items follow the spec Verify, a few cases each (lab scope):
  - **H1** AC-51 · unit (FindingCard): accepted, dismissed (titles) and open (no button) fixtures.
  - **H2**...**H14** AC-52...AC-64 · unit, one each. H2 in FindingCard.test (click -> one GET, loading). H6 (AC-56) and H7 (AC-57) also in helpers.test (a deleted-file patch -> the hunk message; the 10-range limit). H13 (AC-63) also asserts Retry -> a second GET. The others in EvalCaseModal.test.
  - **H15** AC-65 · unit (AgentEditor): tab order; `tab="evals"` renders the Evals tab.
  - **H16**...**H29** AC-66...AC-79 · unit, one each, in EvalsTab.test. H23 (AC-73) and H24 (AC-74) in EvalCaseModal.test (edit mode), with H23 also checking that a row click opens it. H27 (AC-77): GETs every 2000 ms, polling stops, the toast, the cases GET repeats; a mount during a run polls.
  - **H30**...**H33** AC-80...AC-83 · unit (RunsTable): including "$0.23", "$0.0012", "—", tick A, B, C -> B and C.
  - **H34**...**H35** AC-84...AC-85 · unit (CompareModal): the v6 / v7 fixture of the spec, a cost fall in `--ok`; one added sentence; equal prompts.
  - **H36**...**H38** AC-87...AC-89 · unit (CompareModal).
  - **H39** NFR-4 · unit: a title `<img src=x onerror=alert(1)>` and a body `**bold**` stay literal in the modal, the case row and Compare (no `img`, no `strong`).
  - **H40** NFR-5 · unit: each new component renders under StrictIntl with no missing key.
  - **H41**...**H50** C-1...C-10 · unit: the fixtures of every test parse with the client contract (`@/vendor/shared/contracts/eval`), and hooks.test checks each hook's method, path and body (C-6, C-7 fields only). The field-by-field contract test stays `client/src/test/eval-contract.test.ts` (Plan 014).
  - **H51** C-16 · unit (hooks): DELETE parses `{ ok: true }`.
  - **H52** C-17 (part) · unit (hooks): a 409 envelope reaches the caller as `ApiError.code`.
- architecture-reviewer: placement (§5, including the early promotion of RunsTable and CompareModal), `src/components` imports only `@/components`, `@/lib` and `@/vendor` (never `app`), no deep relative imports, `import type` only. security-reviewer: U-1...U-4, U-6 are rendered as text; the browser check is a convenience, the API stays the gate.
- plan-verifier: the spec, §2, §13.

## 11. Risks & mitigations
- The browser check mirrors `diff-parser.ts` and `eval/helpers.ts:88-109`. If one changes alone, the modal and the API disagree. The API stays the gate, and its 400 message shows in the modal (AC-64). Change both together.
- LCS memory grows with prompt length; stripping the common prefix and suffix keeps the middle small for usual edits.
- The AC-69 link opens `/eval/<agentId>`, a 404 until the P3 plan builds that page (accepted by the user, 2026-12-10).
- With `retry: false`, one failed poll replaces the tab with the AC-79 error state; Retry recovers. A 5xx also raises the existing global toast (`providers.tsx:36-41`).
- RunsTable and CompareModal sit in `src/components/` with one importer (EvalsTab) until P3's agent page (AC-100) adds the second (Q5 = B, §5). Their props carry no agent-editor state, so P3 reuses them unchanged.

## 12. Decisions and recommendations
- **Decisions** (the user's answers, 2026-12-10):
  - Q1 = A: single-agent, as 014/015 -> T1...T6 in order.
  - Q2 = A: text that parses but has the wrong shape (not an array, a non-integer line, an unknown severity) shows `not valid JSON` -> T2.
  - Q3 = A: the CASES PASSED card has no delta and no "dataset changed", as in hw-design-5 -> T6. This is how the plan reads "Each card shows a delta" in AC-66: the delta there is defined as round(|new − old| × 100) pt, a formula for the three percentage metrics that does not fit the `<passed>/<total>` fraction, and the design gives that card no delta (`screen_agents.jsx:168`, "Traces passed" with delta `null`).
  - Q4 = A: a difference that rounds to zero in Compare shows no delta, as AC-66 does -> T1, T4.
  - Q5 = B: RunsTable and CompareModal go straight to `client/src/components/RunsTable/` and `client/src/components/CompareModal/` (sibling folders, no nesting), because AC-100 (P3, this branch) is their second consumer (§5) -> T4, T5, T6.
  - Planner readings (accepted with the plan):
    - no new route or contract field: every P2 AC reads the 9 routes (`routes.ts:36-114`) and C-1...C-17 as they are;
    - EvalCaseModal is in `src/components/`, because two pages open it;
    - "Finding skeleton" is disabled whenever AC-56 shows invalid, `[]` included;
    - AC-64 covers create; a failed PUT keeps the edit modal open with the existing global toast; a 200 closes it with no toast;
    - the modal title keeps the draft or case name and does not follow the Name field;
    - the agent picker sorts by name; "No description" covers a null or blank body;
    - the AC-74 cost uses the AC-80 cost format; the Compare Cost card shows both values in that format without "$";
    - in Compare, `pctDelta` and `costDelta` take (new, old), so ▲ means the newer run is higher;
    - AC-87 and the subtitle use a = old, b = new; the AC-88 completed count is `cases_passed + cases_failed`;
    - the "Eval metrics" and "Recent runs" section labels come from the designs.
- **Back to spec-creator:** none (Q2, Q3 and Q4 were answered A, so no user-visible text changes).

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-51 | T3 | H1 (unit); manual (stack) §9 | 8e24880 |
| AC-52 | T1, T2, T3 | H2 (unit) | 8e24880 |
| AC-53 | T2 | H3 (unit); manual (stack) §9 | 8e24880 |
| AC-54 | T2 | H4 (unit) | 8e24880 |
| AC-55 | T2 | H5 (unit) | 8e24880 |
| AC-56 | T2 | H6 (unit) | 8e24880 |
| AC-57 | T2 | H7 (unit) | 8e24880 |
| AC-58 | T2 | H8 (unit) | 8e24880 |
| AC-59 | T2 | H9 (unit) | 8e24880 |
| AC-60 | T2 | H10 (unit) | 8e24880 |
| AC-61 | T1, T2 | H11 (unit) | 8e24880 |
| AC-62 | T2 | H12 (unit) | 8e24880 |
| AC-63 | T2 | H13 (unit) | 8e24880 |
| AC-64 | T2 | H14 (unit) | 8e24880 |
| AC-65 | T6 | H15 (unit) | 8e24880 |
| AC-66 | T1, T6 | H16 (unit) | 8e24880 |
| AC-67 | T6 | H17 (unit) | 8e24880 |
| AC-68 | T6 | H18 (unit) | 8e24880 |
| AC-69 | T6 | H19 (unit) | 8e24880 |
| AC-70 | T6 | H20 (unit); manual (stack) §9 | 8e24880 |
| AC-71 | T6 | H21 (unit) | 8e24880 |
| AC-72 | T6 | H22 (unit) | 8e24880 |
| AC-73 | T2, T6 | H23 (unit) | 8e24880 |
| AC-74 | T1, T2 | H24 (unit) | 8e24880 |
| AC-75 | T6 | H25 (unit) | 8e24880 |
| AC-76 | T1, T6 | H26 (unit) | 8e24880 |
| AC-77 | T1, T6 | H27 (unit) | 8e24880 |
| AC-78 | T6 | H28 (unit) | 8e24880 |
| AC-79 | T1, T6 | H29 (unit) | 8e24880 |
| AC-80 | T1, T5 | H30 (unit); manual (stack) §9 | 8e24880 |
| AC-81 | T5 | H31 (unit) | 8e24880 |
| AC-82 | T5 | H32 (unit) | 8e24880 |
| AC-83 | T5 | H33 (unit) | 8e24880 |
| AC-84 | T1, T4, T5 | H34 (unit); manual (stack) §9 | 8e24880 |
| AC-85 | T4 | H35 (unit) | 8e24880 |
| AC-87 | T4 | H36 (unit) | 8e24880 |
| AC-88 | T4 | H37 (unit) | 8e24880 |
| AC-89 | T1, T4 | H38 (unit) | 8e24880 |
| NFR-4 (part) | T2, T4, T6 | H39 (unit) | 8e24880 |
| NFR-5 (part) | T1, T2, T3, T4, T5, T6 | H40 (unit) | 8e24880 |
| C-1 | T1, T6 | H41 (unit); field by field: Plan 014 H32 | 8e24880 |
| C-2 | T1, T2 | H42 (unit); Plan 014 H33 | 8e24880 |
| C-3 | T1, T6 | H43 (unit); Plan 014 H34 | 8e24880 |
| C-4 | T1, T6 | H44 (unit); Plan 014 H35 | 8e24880 |
| C-5 | T1, T2 | H45 (unit); Plan 014 H36 | 8e24880 |
| C-6 | T1, T2 | H46 (unit); Plan 014 H37 | 8e24880 |
| C-7 | T1, T2 | H47 (unit); Plan 014 H38 | 8e24880 |
| C-8 | T1, T5 | H48 (unit); Plan 015 H27 | 8e24880 |
| C-9 | T1, T5, T6 | H49 (unit); Plan 015 H28 | 8e24880 |
| C-10 | T1, T4 | H50 (unit); Plan 015 H29 | 8e24880 |
| C-16 | T1, T6 | H51 (unit); Plan 014 H39 | 8e24880 |
| C-17 (part) | T1, T2, T6 | H52 (unit) | 8e24880 |
| U-1 (part) | T2 | H4, H39 (via AC-54, NFR-4) | 8e24880 |
| U-2 (part) | T2 | H4, H39 (via AC-54, NFR-4) | 8e24880 |
| U-3 (part) | T2 | H6, H39 (via AC-56, NFR-4) | 8e24880 |
| U-4 (part) | T2 | H6 (via AC-56) | 8e24880 |
| U-6 | T4 | H35 (via AC-85) | 8e24880 |
