# Plan 017 - Eval Pipeline, P3: Eval Dashboard, agent page, trend chart, P2 polish (client)
Status: approved · Date: 2026-12-10 · Mode: single-agent · Branch: hw/l06-eval-pipeline
Spec: SPEC-2026-12-10-eval-pipeline · Path: [specs/2026-12-10-eval-pipeline.md](../../specs/2026-12-10-eval-pipeline.md) · Spec status at planning: approved (2026-12-10)

## 1. Goal
One Eval Dashboard shows every agent's latest eval run and the workspace's recent runs. An agent page shows its metric cards with deltas and sparklines, a regression banner, the runs table with Compare, and (optional, last) a metric trend chart. The AC-69 link from the Evals tab stops being a 404. Four small fixes from the user's live check of P2 come first. Client only: `GET /eval/dashboard` (Plan 015) and the P1/P2 routes serve every read.

## 2. Acceptance criteria (from the spec)
- **AC-90** sidebar item, Gauge, after Conventions, active on `/eval*`; **AC-91** `/eval` crumb, title, subtitle, AGENTS rows; **AC-92** agent row texts, sparkline from 2 points, opens `/eval/<id>`; **AC-93** 20 recent runs, bars, AC-81 labels; **AC-94** no run text; **AC-95** 2 s polling while a run is active; **AC-96** load error + Retry
- **AC-97** agent page header, selector, Run eval as AC-76...AC-78; **AC-98** three cards, "↑ 0.04", "dataset changed", sparkline of 10 runs; **AC-99** regression banner; **AC-100** runs table + Compare; **AC-101** "Agent not found"
- **AC-103** trend lines, "Run at least two evals…"; **AC-104** point tooltip; **AC-105** dataset-change marker (optional, T6)
- Polish of P2 code (user's live check): **AC-80** table fits; **AC-84** Cost card without "$"; Esc closes Compare; accessible names in the case modal (**AC-55**, **AC-59**)
- **NFR-4** (part: names, models, errors on the P3 pages) plain text; **NFR-5** (part: `shell` sidebar item, `eval` pages)
- **C-14**, **C-15** dashboard · **C-4**, **C-8**, **C-9**, **C-10** read by the agent page · **C-17** (part: 404, run 409 codes) · **U-7** -> AC-101
- Edge cases: EC-28 (AC-98, AC-99, AC-105), EC-33 (AC-95), EC-36 (AC-101), EC-37 (AC-92, AC-98)

## 3. Out of scope
The spec's non-goals. The UI never shows "Run all agents", "30 days" or "Promote" - not even as disabled stubs. **Plans 014/015/016** (done): AC-1...AC-89, NFR-1...NFR-3, NFR-7, C-1...C-17 server side. **AC-102 -> Plan 015** (stub-model sensitivity test, pulled forward; no task here). AC-86 and NFR-6 are removed from the spec. The design's GLOBAL nav group and Onboarding Tour item are not in the spec.

## 4. Context
`AE/` = `client/src/app/agents/[id]/_components/AgentEditor/`; `DV/` = `client/src/app/eval/_components/EvalDashboardView/`; `EV/` = `client/src/app/eval/[agentId]/_components/AgentEvalView/`.
- `server/src/modules/eval/routes.ts:112-115` `GET /eval/dashboard`; `server/src/modules/eval/repository.ts:395-458`: agents by name (`:405`), newest done/partial (`:414-418`) and queued/running (`:419-423`) run, recall of the 10 newest done/partial runs oldest first with nulls dropped (`:426-458`), 20 newest runs (`:445-450`). `client/src/vendor/shared/contracts/eval.ts:240-258` (C-15, C-14), `:151-183` (C-8). **No server gap**: no route, contract or schema change.
- `client/src/lib/hooks/eval.ts:64-103` useEvalCases, useEvalRuns (2 s polling while active, `:73-81`), useStartEvalRun, useEvalRunDetails. `client/src/lib/eval-format.ts:8-60` pct, pctDelta, costText, ranAtText, isActiveRun, isFinishedRun, finishedPair. `client/src/lib/hooks/agents.ts:10-15` useAgents. `client/src/lib/providers.tsx:29` default staleTime 30 s.
- Nav: `client/src/vendor/ui/nav.ts:29-36` SKILLS LAB items; `client/src/vendor/ui/shell/Sidebar.tsx:64` label = `navLabel`; `client/src/components/app-shell/hooks/useShellContext.ts:73` navLabel = `shell` `nav.<key>`; `client/messages/en/shell.json:24` `nav.eval` = "Eval Dashboard"; `client/src/components/app-shell/helpers.ts:35` `/eval…` -> `eval`; `client/src/vendor/ui/icons.tsx:141` Gauge.
- `client/messages/en/eval.json:2-32` template `dashboard` section with no reader (Grep `dashboard.` in client/src: none); `:165-172` `page` crumbs `crumbSkillsLab`, `crumbEvalDashboard`.
- P2 code: `client/src/components/RunsTable/RunsTable.tsx:16-27` Metric, `:29-46` Status; `RunsTable/styles.ts:19-20` td padding 10 px, metric `minWidth: 110` (cell 130 px); `RunsTable/helpers.ts:11-31` statusLabel. `client/src/components/CompareModal/CompareModal.tsx:59-62` cost with "$", `:178` portal with no Esc; `CompareModal.test.tsx:53` expects "$0.31 → $0.12". `client/src/components/EvalCaseModal/EvalCaseModal.tsx:64-86` focus wrapper with Esc; `EvalCaseModal/styles.ts:4` focusWrap. `EvalCaseModal/_components/InputPane/InputPane.tsx:58-66` SelectInput with no name; `client/src/vendor/ui/kit/SelectInput.tsx:10-20` has no aria prop; `client/src/vendor/ui/kit/Checkbox.tsx:9-15` has `ariaLabel`; `EvalCaseModal/_components/CaseForm/CaseForm.tsx:103` passes only `label`.
- `AE/_components/EvalsTab/EvalsTab.tsx:63-77` run 409 texts, `:106-121` running text + Run all evals, `:34` useRunWatcher, `:133` `<RunsTable runs={runList} />`; `AE/_components/EvalsTab/hooks/useRunWatcher.ts:13-34`.
- Charts: `client/src/vendor/ui/charts/Sparkline.tsx:19` divides by `length - 1`; `MetricCard.tsx:53-66` shows a numeric delta with an icon and has no "dataset changed"; `LineChart.tsx:40-62` has no points, tooltip or marker and draws through ResponsiveContainer.
- Precedents: `client/src/app/agents/[id]/page.tsx:34-38` crumb with href; `client/src/app/skills/[id]/page.tsx:45-46` 404 -> not-found state; `client/src/app/skills/_components/SkillsView/SkillsView.test.tsx:7-12` mocks AppShell.
- Tests: `client/src/test/eval-fixtures.tsx:93` makeRun, `:139` makeAgent, `:172` stubApi, `:192-197` ALL_MESSAGES (no `shell`), `:204` renderEval.
- Design (data, not code): `screen_skills.jsx:343-391` AgentEvalOverview, `:393-477` ScreenEval (`:429` "run"/"runs", `:437-439` banner, `:442-454` cards and chart); `chrome.jsx:13` Gauge item.
- INSIGHTS client: 2026-11-21 (`import type` only from `@devdigest/shared`), 2026-12-03 (nav wiring exists before the item; vitest filters by a path fragment, not `[agentId]`; pre-formatted placeholder strings), 2026-12-05 (namespace loads when `useTranslations` is called), 2026-12-10 (eval-fixtures; polling tested in real time).

## 5. Architecture fit
| Package | Folder | Client layer | Change |
|---|---|---|---|
| client | `src/components/EvalMetricBar/`, `src/components/EvalRunStatus/` *new* | shared (RunsTable + dashboard) | bar + %, AC-81 label |
| client | `src/components/RunsTable/`, `CompareModal/`, `EvalCaseModal/`, `src/vendor/ui/kit/SelectInput.tsx` | shared, design system | P2 polish |
| client | `src/lib/hooks/eval.ts`, `src/vendor/ui/nav.ts`, `messages/en/eval.json` | lib, nav config, i18n | dashboard hook, item, keys |
| client | `src/components/RunEvalButton/` *new* (from EvalsTab) | shared (Evals tab + agent page) | Run, 409 texts, run watcher |
| client | `src/app/eval/page.tsx`, `DV/` *new* | route | `/eval` |
| client | `src/app/eval/[agentId]/page.tsx`, `EV/` *new* | route; inner sections in `EV/_components/` | `/eval/<id>`, cards, banner, chart |

Promotions follow frontend-architecture "used by 2+ pages": the bar and status cells (RunsTable on two pages + dashboard), the Run control (Evals tab + agent page). Direction `app -> components -> lib -> vendor`; no `src/components` file imports `src/app`.

Design deviations (the spec wins, Design references table): hw-design-2: CITE -> GROUND, no "Run all agents", AC-81 status labels added to recent runs. hw-design-3: no "30 days"; "Citation accuracy" -> "GROUNDING PASS RATE"; "20-trace gold set" -> "<k>-case set · d<v>"; the banner has no cause sentence; deltas as "↑ 0.04" text; table adds Model, Dataset, Status (P2).

## 6. Contracts & data
No contract, route or schema change; `import type` only.
```ts
useEvalDashboard() // ["eval-dashboard"], GET /eval/dashboard -> EvalDashboard; retry false; staleTime 0;
                   // refetchInterval 2000 while an agents[].active_run is set or a recent_runs[] run is queued/running, else false
EvalMetricBar({ value: number | null; color: string; barWidth?: number })   // barWidth px = fixed bar box; absent = fills the cell
RunsTable({ runs: EvalRunRecord[]; barWidth?: number })   // passes barWidth to its three EvalMetricBar; Evals tab 36, /eval/<id> none
EvalRunStatus({ run: EvalRunRecord })          // AC-81 label; nothing for done
RunEvalButton({ agentId: string; provider: string; runs: readonly EvalRunRecord[]; caseCount: number; label: string })
SelectInput({ ...; ariaLabel?: string })
// EV/helpers.ts (pure)
isUuid(id: string): boolean
metricSeries(runs, field): number[]           // 10 newest done/partial, oldest first, nulls dropped
absDelta(next, prev): { dir: "up" | "down"; text: string } | null   // |next - prev|.toFixed(2); null if a value is null or text is "0.00"
regressionDips(latest, previous): { metric: "recall" | "precision" | "grounding"; n: number }[]
// [] unless both exist with equal dataset_version; else each metric whose pctDelta(latest, previous) is down
// EV/_components/TrendChart/helpers.ts (pure)
trendPoints(runs): { run: EvalRunRecord; changedFrom: number | null }[]  // done/partial oldest first; changedFrom = previous point's dataset_version when different
```
`eval.json`: replace the template `dashboard` section; keep all other sections.
- `dashboard`: `title` "Eval Dashboard" · `subtitle` "Regression harness across all reviewer agents · pick an agent to see its runs" · `agents` "Agents" · `lastRun` "Last run v{version} · {ranAt} · {passed}/{total} pass" · `noRuns` "No eval runs yet" · `running` "Running {done}/{total}" · `recall` "RECALL" · `prec` "PREC" · `ground` "GROUND" · `recentRuns` "Recent eval runs · all agents" · `recentEmpty` "No eval runs yet. Turn findings into eval cases and run them from an agent's Evals tab." · `loadError` "Could not load the eval dashboard."
- `agentPage`: `allAgents` "All agents" · `subtitle` "Regression harness · {runs, plural, one {# run} other {# runs}} on the {cases}-case set · d{dataset}" · `runEval` "Run eval" · `recall` "RECALL" · `precision` "PRECISION" · `grounding` "GROUNDING PASS RATE" · `deltaUp` "↑ {n}" · `deltaDown` "↓ {n}" · `dip` "{metric} dipped {n} pts on v{version}" · `metricRecall` "Recall" · `metricPrecision` "Precision" · `metricGrounding` "Grounding pass rate" · `notFound` "Agent not found" · `backToDashboard` "Back to Eval Dashboard" · `loadError` "Could not load this agent's eval data."
- `trend`: `title` "Metric trend" · `recall` "Recall" · `precision` "Precision" · `grounding` "Grounding" · `needTwo` "Run at least two evals to see a trend" · `trial` "1 trial" · `datasetChanged` "Case set changed (d{a} → d{b}) — not comparable with the previous point"
- Reused: `format.*`, `runsTable.*`, `evalsTab.running`, `noKey`, `inProgress`, `noCases`, `invalidCitations`, `datasetChanged`, `page.crumbSkillsLab`, `page.crumbEvalDashboard`, `shell.nav.eval`.

## 7. Data flow
`/eval` reads `GET /eval/dashboard` and polls it every 2 s while a run is active. `/eval/<id>` reads `GET /agents`, `GET /agents/:id/eval-runs` (polled by useEvalRuns), `GET /agents/:id/eval-cases`, posts `POST /agents/:id/eval-runs` and, from Compare, `GET /eval-runs/:id`.

## 8. Tasks
#### T1 - P2 polish: runs table fit, shared run cells, Compare cost and Esc, case-modal names
- **Surface:** client · **AC:** AC-55, AC-59, AC-80, AC-81, AC-84, AC-93, AC-100, NFR-5, C-8
- **Owns:** `client/src/components/RunsTable/RunsTable.tsx`, `client/src/components/RunsTable/helpers.ts`, `client/src/components/RunsTable/styles.ts`, `client/src/components/EvalMetricBar/` *new*, `client/src/components/EvalRunStatus/` *new*, `client/src/components/CompareModal/CompareModal.tsx`, `client/src/components/CompareModal/styles.ts`, `client/src/components/CompareModal/CompareModal.test.tsx`, `client/src/components/EvalCaseModal/_components/InputPane/InputPane.tsx`, `client/src/components/EvalCaseModal/_components/CaseForm/CaseForm.tsx`, `client/src/vendor/ui/kit/SelectInput.tsx`, `AE/_components/EvalsTab/EvalsTab.tsx` (the RunsTable call only)
- **Depends on:** -
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-11-21 (`import type`)
- **Steps:**
  1. `EvalRunStatus/` (`EvalRunStatus.tsx`, `helpers.ts`, `index.ts`, `styles.ts`): move `StatusLabel` and `statusLabel` from `RunsTable/helpers.ts:11-31`; the component renders what `RunsTable.tsx:29-46` renders (`runsTable.*`, `failed` with `title` = `run.error`, nothing for `done`). `RunsTable/helpers.ts` keeps `toggleSelected`.
  2. `EvalMetricBar/` (`EvalMetricBar.tsx`, `index.ts`, `styles.ts`) from `RunsTable.tsx:16-27`: `format.na` when null; else ProgressBar + `format.pct`. With `barWidth` the bar box is that many px (`flex: none`); without it the bar fills the cell (`flex: 1`, `minWidth: 40`).
  3. RunsTable: new optional prop `barWidth?: number` (§6), passed to its three `EvalMetricBar`; without it the bars fill their cells. Use `EvalRunStatus` for the status cell. Drop the local Metric / Status and `s.metric` / `s.metricBar` (the `minWidth: 110` that makes each metric cell 130 px). `th` / `td` horizontal padding 8 px. Model cell `maxWidth: 140`, `overflow: hidden`, `textOverflow: ellipsis`, `title={r.model}`. Ran at cell `className="mono"`, fontSize 12 (as `screen_skills.jsx:469`).
  4. `EvalsTab.tsx:133`: `<RunsTable runs={runList} barWidth={36} />` (compact). Change only this line: T4 edits the same file later (single-agent order T1 -> T4) and rewrites its Run button block, not this call. Target: no horizontal scroll on the Evals tab at a 1440 px window (container ≈ 828 px; §9).
  5. Compare Cost card (`CompareModal.tsx:59-62`, `:104-109`): both values are `costText(v)` or `format.na`, with no "$" (AC-84 Verify "0.21 → 0.23 ▲ 0.02"; Plan 016 §12). In `CompareModal.test.tsx:53` change only the expected text to `"0.31 → 0.12"`: that line pinned the "$" this step removes.
  6. Compare Esc: wrap the portaled node as `EvalCaseModal.tsx:64-86` does - a `div` with `tabIndex={-1}`, focused on mount, whose `onKeyDown` stops propagation and calls `onClose` on Escape; style `focusWrap: { outline: "none" }`.
  7. `SelectInput`: optional `ariaLabel` -> `aria-label` on the `<select>`. `InputPane.tsx:58` passes `ariaLabel={t("caseModal.agent")}` ("Agent"); `CaseForm.tsx:103` Checkbox gets `ariaLabel={t("caseModal.confirmNegative")}`. Existing keys only.
- **Acceptance:** - [ ] `RunsTable.test.tsx`, `CompareModal.test.tsx` (one edited line), `EvalCaseModal.test.tsx`, `SelectInput.test.tsx`, `EvalsTab.test.tsx` pass - [ ] no Promote control - [ ] no file in `src/components` imports `src/app`
- **Verify:** `pnpm -C client exec vitest run src/components/RunsTable src/components/CompareModal src/components/EvalCaseModal src/vendor/ui/kit/SelectInput EvalsTab`

#### T2 - Dashboard hook, sidebar item, P3 messages
- **Surface:** client · **AC:** AC-90, AC-95, AC-96, NFR-5, C-14, C-15
- **Owns:** `client/src/lib/hooks/eval.ts`, `client/src/vendor/ui/nav.ts`, `client/messages/en/eval.json`
- **Depends on:** -
- **Skills:** frontend-architecture, react-best-practices
- **INSIGHTS:** client 2026-12-03 (nav wiring already exists), 2026-11-21 (`import type`)
- **Steps:**
  1. Add `useEvalDashboard` by §6. `staleTime: 0`, so a run started on the agent page shows on the next visit to `/eval` (AC-95, EC-33).
  2. `nav.ts` SKILLS LAB: after `conventions` add `{ key: "eval", label: "Eval Dashboard", icon: "Gauge", href: "/eval" }`, no gKey. The shown label comes from `shell.nav.eval` through navLabel; `activeKeyFor` already maps `/eval…`. No change to `shell.json` or `helpers.ts`.
  3. `eval.json`: the §6 keys.
- **Acceptance:** - [ ] `shell.json` unchanged - [ ] `eval.json` is valid JSON with the §6 texts
- **Verify:** `pnpm -C client exec vitest run hooks/eval Sidebar --passWithNoTests`

#### T3 - Eval Dashboard page `/eval`
- **Surface:** client · **AC:** AC-91, AC-92, AC-93, AC-94, AC-95, AC-96, NFR-4, NFR-5, C-8, C-14, C-15
- **Owns:** `client/src/app/eval/page.tsx` *new*, `DV/EvalDashboardView.tsx` *new*, `DV/index.ts` *new*, `DV/styles.ts` *new*, `DV/_components/AgentRow/` *new*, `DV/_components/RecentRunRow/` *new*
- **Depends on:** T1, T2
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-12-03 (pre-formatted strings)
- **Steps:**
  1. `page.tsx` renders `<EvalDashboardView />` only (as `app/skills/page.tsx`).
  2. `EvalDashboardView` (`"use client"`): `AppShell` crumb `page.crumbSkillsLab` › `page.crumbEvalDashboard`; container padding `20px 28px 40px`, maxWidth 980, centred (`screen_skills.jsx:355`); h1 `dashboard.title`, subtitle. No "Run all agents" button, not even disabled. `useEvalDashboard()`: loading -> Skeletons; error -> ErrorState (title `dashboard.loadError`, body `error.message`, onRetry `refetch`) (AC-96).
  3. `SectionLabel` (Cpu) `dashboard.agents`, then one `AgentRow` per `agents`, API order (name order). `AgentRow`: a `next/link` to `/eval/<agent_id>` styled as `screen_skills.jsx:364-379`: Cpu tile; name; model chip (mono); `lastRun` (`agent_version`, `ranAtText(ran_at)`, `cases_passed`, `cases_total` of `latest_run`) or `noRuns`; with `active_run` also `dashboard.running` (`cases_done`, `cases_total`); `Sparkline` (w 60, h 24, accent) only when `recall_series` has 2+ values; RECALL / PREC / GROUND = `format.pct` of `latest_run` or `format.na` (accent / ok / warn); ChevronRight.
  4. `SectionLabel` (History) `dashboard.recentRuns`; no run -> `recentEmpty`. Else one `RecentRunRow` per run: a `next/link` to `/eval/<agent_id>`, a grid as `screen_skills.jsx:383` plus a status column: `agent_name` (ellipsis), `ranAtText` (mono), `format.version`, three `EvalMetricBar` (no `barWidth`; accent / ok / warn), `format.ratio`, `EvalRunStatus`.
  5. Text nodes only (NFR-4); polling is the hook's (T2).
- **Acceptance:** - [ ] no "Run all agents" control - [ ] `page.tsx` holds no logic
- **Verify:** `pnpm -C client exec vitest run EvalDashboardView --passWithNoTests`

#### T4 - Shared Run control (from the Evals tab)
- **Surface:** client · **AC:** AC-76, AC-77, AC-78, AC-97, NFR-5, C-8, C-9, C-17
- **Owns:** `client/src/components/RunEvalButton/` *new*, `AE/_components/EvalsTab/EvalsTab.tsx`, `AE/_components/EvalsTab/styles.ts`, `AE/_components/EvalsTab/hooks/` (deleted)
- **Depends on:** -
- **Skills:** frontend-architecture, react-best-practices, next-best-practices
- **INSIGHTS:** client 2026-11-26 (LOCAL_ERROR_TOAST: useStartEvalRun's caller shows the error)
- **Steps:**
  1. Move `useRunWatcher.ts` unchanged to `RunEvalButton/hooks/` (+ `hooks/index.ts`); delete `AE/_components/EvalsTab/hooks/`.
  2. `RunEvalButton` (`RunEvalButton.tsx`, `index.ts`, `styles.ts`) by §6: `useStartEvalRun`, `useRunWatcher(agentId, runs)`. A row: while a run is queued or running `evalsTab.running` (`cases_done`, `cases_total`); Button primary sm Play with `label`, disabled when `caseCount` is 0, a run is active or the POST is pending; one click -> one POST. Below, right-aligned, the error of `EvalsTab.tsx:63-77` (`noKey` link to `/settings/api-keys` with `provider`, `inProgress`, `noCases`, else `error.message`). Move `runStatus`, `inlineError`, `link` styles with it.
  3. EvalsTab: render `<RunEvalButton agentId provider runs caseCount label={t("evalsTab.runAll")} />` in place of `:106-121` and the error row; drop the moved code.
- **Acceptance:** - [ ] `EvalsTab.test.tsx` passes unchanged - [ ] `RunEvalButton` imports nothing from `src/app`
- **Verify:** `pnpm -C client exec vitest run EvalsTab --passWithNoTests`

#### T5 - Agent eval page `/eval/<agentId>`
- **Surface:** client · **AC:** AC-96, AC-97, AC-98, AC-99, AC-100, AC-101, NFR-4, NFR-5, C-4, C-8, C-9, C-10, C-17, U-7
- **Owns:** `client/src/app/eval/[agentId]/page.tsx` *new*, `EV/AgentEvalView.tsx` *new*, `EV/helpers.ts` *new*, `EV/index.ts` *new*, `EV/styles.ts` *new*, `EV/_components/MetricCards/` *new*, `EV/_components/RegressionBanner/` *new*
- **Depends on:** T1, T2, T4
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-12-03 (pre-formatted strings: `absDelta` text)
- **Steps:**
  1. `page.tsx` (`"use client"`): `useParams<{ agentId: string }>()` -> `<AgentEvalView agentId={agentId} />`.
  2. `EV/helpers.ts` by §6; `isUuid` = 8-4-4-4-12 hex.
  3. `AgentEvalView`: `AppShell` crumb `crumbSkillsLab` › `crumbEvalDashboard` (href `/eval`) › agent name; container as T3. Not found (AC-101, U-7) -> `notFound` + `next/link` `/eval` `backToDashboard`, crumb without the third item, when: `!isUuid(agentId)` (no request is sent: the data part is a child component mounted only for a uuid); the runs or cases GET fails with status 404 or 422; or `useAgents()` has no such agent. The raw id is never rendered. Other failure -> ErrorState (`agentPage.loadError`, message, Retry = refetch of the failed query). Loading -> Skeletons.
  4. Header (`screen_skills.jsx:422-435`): `next/link` `/eval` ChevronLeft `allAgents`; h1 name + model chip (current agent from `useAgents`); `subtitle` (runs = C-9 `runs.length`, cases = C-4 `cases.length`, dataset = C-4 `dataset_version`); Dropdown (trigger Button secondary sm Cpu, iconRight ChevronDown, the agent name; items = agents by name -> `router.push("/eval/<id>")`); `RunEvalButton` (`agent.provider`, runs, `caseCount` = cases length, label `agentPage.runEval`). No "30 days" control.
  5. `RegressionBanner({ latest, previous })` (`finishedPair`): when `regressionDips` is not empty, warn border and background with AlertTriangle and the `dip` sentences (`metricRecall` / `metricPrecision` / `metricGrounding`, n, `latest.agent_version`) joined by " · "; no cause sentence.
  6. `MetricCards({ runs })`: RECALL / PRECISION / GROUNDING PASS RATE (accent / ok / warn): `format.pct` of the newest done/partial run or `format.na`; then `evalsTab.datasetChanged` (muted) when both runs exist with different `dataset_version`, else `absDelta` as `deltaUp` (ok) / `deltaDown` (crit); `Sparkline` (w 56, h 20) of `metricSeries` when it has 2+ values; the grounding card adds `evalsTab.invalidCitations` (`invalid_citations`) when a finished run exists.
  7. `runs.length > 0` -> `<RunsTable runs={runs} />` with no `barWidth`, so the bars fill the cells of the full-width page as in hw-design-3 (AC-100, Compare from it); else `dashboard.noRuns`. Text nodes only (NFR-4).
- **Acceptance:** - [ ] no "30 days" or "Run all agents" control - [ ] a non-uuid id sends no request
- **Verify:** `pnpm -C client exec vitest run AgentEvalView --passWithNoTests`

#### T6 - Metric trend chart (optional, last)
- **Surface:** client · **AC:** AC-103, AC-104, AC-105, NFR-5, C-8
- **Owns:** `EV/_components/TrendChart/` *new*, `EV/AgentEvalView.tsx` (one mount line, after T5)
- **Depends on:** T5
- **Skills:** frontend-architecture, react-best-practices, security
- **INSIGHTS:** -
- **Steps:**
  1. `helpers.ts`: `trendPoints` by §6; `xOf(i, n)` = 40 + i × 820 / (n − 1); `yOf(v)` = 10 + (1 − v) × 180 (viewBox 0 0 900 200, domain 0-1).
  2. `TrendChart({ runs })` in a Card: `SectionLabel` (TrendingUp) `trend.title`, legend swatches `trend.recall` / `precision` / `grounding` (accent / ok / warn). Fewer than 2 points -> `needTwo`. Else an `<svg viewBox="0 0 900 200" width="100%">`: gridlines at 0, 0.25, 0.5, 0.75, 1; per series a `polyline` through its non-null points and a `circle data-series=<key>` per non-null point; per point i a `g` with `tabIndex={0}`, `aria-label` = `ranAtText`, a transparent hit rect; `onMouseEnter` / `onFocus` set the active index, `onMouseLeave` / `onBlur` clear it; a point with `changedFrom` gets a dashed vertical `line data-marker`.
  3. Tooltip (`role="tooltip"`, HTML over the svg at `xOf / 900`): `ranAtText`, model, `format.version`, `format.dataset`, `format.cost` of `costText` or `format.na`, `trend.trial`; with `changedFrom` also `trend.datasetChanged` (a = `changedFrom`, b = `dataset_version`).
  4. `AgentEvalView`: mount `<TrendChart runs={runs} />` between MetricCards and the runs table.
- **Acceptance:** - [ ] no Recharts import in TrendChart - [ ] text nodes only
- **Verify:** `pnpm -C client exec vitest run TrendChart --passWithNoTests`

## 9. Verification
- `pnpm -C client typecheck` · `pnpm -C client test` (PowerShell: prefix `fnm env --shell powershell | Out-String | Invoke-Expression;`). Baseline: `checks.mjs baseline`.
- No server or contract change: `git diff --name-only HEAD -- server reviewer-core client/src/vendor/shared` prints nothing.
- manual (stack): AC-90, AC-91 - the sidebar item and `/eval` vs hw-design-2 - `./scripts/dev.sh`, then `/eval`
- manual (stack): AC-97 - `/eval/<id>` vs hw-design-3 (no "30 days", no "Run all agents") - same stack, click an agent row
- manual (stack): AC-80 - window 1440 px, `/agents/<id>?tab=evals`: the runs table has no horizontal scroll - existing homework runs, no extra paid run
- manual (stack): AC-84 - Compare: Cost "0.21 → 0.23"-style values without "$"; Esc closes - same page, tick two runs
- manual (stack): AC-103 - the trend chart vs hw-design-3's chart, tooltip on hover - `/eval/<id>`

## 10. Handoff
- test-writer (client, unit, Vitest + RTL): files `client/src/vendor/ui/shell/Sidebar.eval.test.tsx` *new*, `client/src/components/app-shell/helpers.test.ts` *new*, `DV/EvalDashboardView.test.tsx` *new*, `EV/AgentEvalView.test.tsx` *new*, `EV/helpers.test.ts` *new*, `EV/_components/TrendChart/TrendChart.test.tsx` *new*, `client/src/lib/hooks/eval.test.tsx`, `RunsTable.test.tsx`, `CompareModal.test.tsx`, `EvalCaseModal.test.tsx` (add cases). Use `renderEval` and `stubApi` (`eval-fixtures.tsx`; add a C-14 fixture there), mock `@/components/app-shell` as `SkillsView.test.tsx:7-12` and `next/navigation` (`useRouter().push`). Polling in real time (INSIGHTS 2026-12-10), though the spec Verify says fake timers. A few cases each (lab scope).
- **H1** AC-90 · unit: NAV item `eval` after `conventions`, icon Gauge, href `/eval`, label from navLabel; `activeKeyFor("/eval/<id>")` is `eval`.
- **H2** AC-91 · unit: crumb, title, subtitle, 3 rows in the API's name order; no "Run all agents".
- **H3** AC-92 · unit: with runs, without runs ("No eval runs yet"), active ("Running 1/3"); a 1-value series -> no sparkline svg; row href `/eval/<id>`.
- **H4** AC-93 · unit: done, running, failed runs -> cells, "Running…" and "Failed" labels, nothing for done; row href.
- **H5** AC-94 · unit: empty `recent_runs` -> the text.
- **H6** AC-95 · unit: an active run -> GET every 2000 ms; after it ends no further GET; a mount during a run polls (EC-33).
- **H7** AC-96 · unit: a 500 -> error and Retry; Retry -> a second GET.
- **H8** AC-97 · unit: "All agents" href `/eval`, crumb, name + model chip, "Regression harness · 2 runs on the 3-case set · d4", selector item -> push `/eval/<other>`, Run eval -> one POST, a running run -> disabled + "Running 1 / 3 cases…", a 409 `eval_no_cases` -> "Add an eval case first", a running -> done sequence -> one toast; no "30 days".
- **H9** AC-98 · unit: recall 0.78 -> 0.82 "82%" "↑ 0.04"; d3 -> d4 "dataset changed"; "2 invalid citations"; `absDelta` null for equal values (EC-28).
- **H10** AC-99 · unit: precision 0.93 -> 0.91 on v7 -> "Precision dipped 2 pts on v7"; two dips joined " · "; another dataset or a 0.4-point drop -> no banner.
- **H11** AC-100 · unit: the table renders; tick two runs, Compare -> the modal.
- **H12** AC-101 · unit: a 404 on the runs GET -> "Agent not found" and a link to `/eval`; a non-uuid id -> the same with no request (U-7, EC-36).
- **H13** AC-103 · unit: 5 finished runs -> 3 series of 5 circles; 1 run -> the text.
- **H14** AC-104 · unit: focus the third point -> its ran at, model, v, d, cost ("—" when null), "1 trial".
- **H15** AC-105 · unit: d3, d3, d4 -> a marker on the third point only, with the case-set line.
- **H16** NFR-4 · unit: an agent name `<img src=x onerror=alert(1)>` and a failed-run error `**bold**` stay literal on the dashboard and the agent page (no `img`, no `strong`).
- **H17** NFR-5 · unit: the new components render under StrictIntl with no missing key; `shell.json` holds `nav.eval`.
- **H18** C-4 · unit: the agent page fixtures parse with the client contract; subtitle reads `dataset_version` and the case count.
- **H19** C-8 · unit: run fixtures parse with `EvalRunRecord`.
- **H20** C-9 · unit: the agent page reads `GET /agents/:id/eval-runs`.
- **H21** C-10 · unit: Compare from the agent page reads `GET /eval-runs/:id` twice.
- **H22**...**H23** C-14...C-15 · unit (hooks): `useEvalDashboard` sends `GET /eval/dashboard` and the fixture parses with `EvalDashboard`; the field-by-field check stays Plan 015's server test and `client/src/test/eval-contract.test.ts` (copies byte-identical).
- **H24** C-17 (part) · unit: a 404 envelope reaches the agent page as `ApiError.status` 404.
- **H25** AC-80 (polish) · unit: in the Evals tab the metric bar box is 36 px wide; `RunsTable` without `barWidth` (as the agent page renders it) has no fixed bar width - the bar fills its cell; the Model cell's `title` holds the full model; the fit itself is §9 manual.
- **H26** AC-84 (polish) · unit: the spec's v6/v7 fixture -> "0.21 → 0.23" and "▲ 0.02" in `--crit`; Escape -> onClose once, and the keydown does not reach a window listener.
- **H27** AC-55 (polish) · unit: the picker is `getByRole("combobox", { name: "Agent" })`.
- **H28** AC-59 (polish) · unit: the confirmation checkbox has `aria-label` "I confirm the agent must not comment on this range".
- architecture-reviewer: placement of the promoted `EvalMetricBar`, `EvalRunStatus`, `RunEvalButton`; `src/components` never imports `src/app`; `import type` only. security-reviewer: U-7 (the URL id goes only into request paths after `isUuid`, never rendered); names and errors as text.
- plan-verifier: the spec, §2, §13.

## 11. Risks & mitigations
- The Evals-tab fit (T1 steps 3-4) is estimated, not measured: 36 px bars give about −120 px, padding −44, the Model cap about −40 to −60. The §9 manual check decides. The agent page has room (≈ 924 px), so its bars fill the cells.
- T1 and T4 both edit `EvalsTab.tsx` (T1 only the RunsTable call, before T4); T4 moves P2 code; `EvalsTab.test.tsx` (Plan 016, AC-76...AC-78) must pass unchanged.
- The agent page polls only the runs (2 s, active run); `/eval` polls only the dashboard.
- `useAgents` keeps the global retry 1: an agents-list failure shows after one retry.
- TrendChart adds one tab stop per finished run (at most 50, C-9).

## 12. Decisions and recommendations
- **Decisions:**
  - 2026-12-10 — Q: execution mode → A: «Q1 — A (single-agent).» T1...T6 in order; T2 precedes T3, T5, T6; T4 precedes T5 → T1...T6
  - 2026-12-10 — Q: how the runs table fits the Evals tab at 1440 px → A: «Q2 — A (падінги комірок 8 px + Model обрізається на 140 px з title). Мета — без горизонтальної прокрутки у вкладці Evals при 1440.» (with 36 px bars and mono 12 px Ran at) → T1
  - 2026-12-10 — Q: what "<k>-case set · d<v>" counts on the agent page → A: «Q3 — A (поточний набір кейсів агента, C-4) — так само, як шапка вкладки Evals.» → T5
  - 2026-12-10 — Q: Run eval on the agent page → A: «Q4 — A (спільний RunEvalButton).» → T4, T5
  - 2026-12-10 — Q: bar width per page → A: «RunsTable отримує проп ширини смужок (напр. `barWidth?: number`). Вкладка Evals передає 36 px (компактно). Сторінка /eval/<agentId> на всю ширину — без пропа (смужка заповнює комірку), як у hw-design-3.» → T1, T5
  - Planner readings (accepted with the plan):
    - P3 is client only; no server gap (§4).
    - AC-99 "at least 1 point lower (after rounding to whole percent)" = `pctDelta(latest, previous)` down: round(|Δ| × 100) ≥ 1. Rounding each value first could raise a banner on a 0.4-point drop across a .5 boundary (0.926 -> 0.922), against the AC-99 Verify. → T5
    - AC-98: no delta when a value is null, there is no previous finished run, or |Δ| is 0.00 at 2 decimals (as AC-66); a sparkline needs 2+ values (as AC-92; `Sparkline.tsx:19` divides by n − 1). → T5
    - AC-101: a non-uuid id, a 422 or a 404 all show "Agent not found"; a non-uuid id sends no request (U-7). → T5
    - AC-97 subtitle says "1 run" for one run, as `screen_skills.jsx:429` and Plan 016's plural badges. → T5
    - The trend chart is a small hand-written SVG: `LineChart.tsx` has no points, tooltip or marker. Its y domain is 0-1 (the design's 0.6-1.0 would clip real values). → T6
    - Polish items 3 and 4 (Compare Esc, two accessible names) are the user's request in the plan brief. → T1
- **Back to spec-creator:** both items accepted by the user as informational, not returned to the spec («Примітки «Back to spec-creator» приймаю як інформаційні, у спеку не повертаємо.»).
  - (informational, not blocking) Compare closing on Esc and accessible names for the case modal's agent select and confirmation checkbox go beyond AC-62 (Esc only for the case modal) and the struck NFR-6; built at the user's request (T1). spec-creator may add them as ACs.
  - (informational, not blocking) AC-97 "<n> runs" counts the runs of C-9, which holds at most 50 (AC-37); an agent with more runs shows 50. A true total needs a count field in C-9 or C-15 - a contract change for spec-creator. The plan builds n = C-9 length.

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-90 | T2 | H1 (unit); manual (stack) §9 | 7b9e6de |
| AC-91 | T3 | H2 (unit); manual (stack) §9 | 7b9e6de |
| AC-92 | T3 | H3 (unit) | 7b9e6de |
| AC-93 | T1, T3 | H4 (unit) | 7b9e6de |
| AC-94 | T3 | H5 (unit) | 7b9e6de |
| AC-95 | T2, T3 | H6 (unit) | 7b9e6de |
| AC-96 | T2, T3, T5 | H7 (unit) | 7b9e6de |
| AC-97 | T4, T5 | H8 (unit); manual (stack) §9 | 7b9e6de |
| AC-98 | T5 | H9 (unit) | 7b9e6de |
| AC-99 | T5 | H10 (unit) | 7b9e6de |
| AC-100 | T1, T5 | H11 (unit) | 7b9e6de |
| AC-101 | T5 | H12 (unit) | 7b9e6de |
| AC-103 | T6 | H13 (unit); manual (stack) §9 | 7b9e6de |
| AC-104 | T6 | H14 (unit) | 7b9e6de |
| AC-105 | T6 | H15 (unit) | 7b9e6de |
| AC-76...AC-78 (moved code) | T4 | `EvalsTab.test.tsx` (Plan 016) unchanged; H8 | 7b9e6de |
| AC-55 (polish) | T1 | H27 (unit) | 7b9e6de |
| AC-59 (polish) | T1 | H28 (unit) | 7b9e6de |
| AC-80 (polish) | T1 | H25 (unit); manual (stack) §9 | 7b9e6de |
| AC-81 (moved code) | T1 | `RunsTable.test.tsx` (Plan 016) unchanged; H4 | 7b9e6de |
| AC-84 (polish) | T1 | H26 (unit); manual (stack) §9 | 7b9e6de |
| NFR-4 (part) | T3, T5, T6 | H16 (unit) | 7b9e6de |
| NFR-5 (part) | T1...T6 | H17 (unit) | 7b9e6de |
| C-4 | T5 | H18 (unit) | 7b9e6de |
| C-8 | T1, T3, T4, T5, T6 | H19 (unit) | 7b9e6de |
| C-9 | T4, T5 | H20 (unit) | 7b9e6de |
| C-10 | T5 | H21 (unit) | 7b9e6de |
| C-14 | T2, T3 | H22 (unit); field by field: Plan 015 server test | 7b9e6de |
| C-15 | T2, T3 | H23 (unit); field by field: Plan 015 server test | 7b9e6de |
| C-17 (part) | T4, T5 | H24 (unit) | 7b9e6de |
| U-7 | T5 | H12 (via AC-101) | 7b9e6de |
