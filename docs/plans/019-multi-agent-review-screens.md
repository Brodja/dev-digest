# Plan 019 - Multi-Agent Review, P2: menu item, pickers, Configure run, results (screens)
Status: approved · Date: 2026-12-16 · Mode: single-agent · Branch: feat/multi-agent-review
Spec: SPEC-2026-12-15-multi-agent-review · Path: [specs/2026-12-15-multi-agent-review.md](../../specs/2026-12-15-multi-agent-review.md) · Spec status at planning: approved (2026-12-15)

## 1. Goal
The user picks a PR and any set of agents, sees the expected time and cost, starts one launch and reads the run on one page: live statuses, Columns and Tabs, the disagreement block, finding actions and traces. Client only, on the API of Plan 018.

## 2. Acceptance criteria (from the spec)
- **AC-12** GLOBAL menu item, newest run or Configure run; **AC-13** agent picker on the PR page; **AC-14** Configure run; **AC-15** disabled run button; **AC-16** one launch, then the results page
- **AC-17** header, run selector, columns, Cancel; **AC-18** read again every 2 s while running; **AC-19** reload; **AC-20** no findings; **AC-21** all failed; **AC-22** Columns / Tabs; **AC-23** finding actions; **AC-24** disagreement block; **AC-25** trace drawer; **AC-26** failed requests
- **NFR-4** plain text; **NFR-5** message files
- **U-3** PR title -> AC-14 · **U-4** error text -> AC-17 · **U-1** (part: rendering) -> AC-22 · **U-5** (part: run id in the page URL) -> AC-26

## 3. Out of scope
- The spec's non-goals, the PR page's "Agent runs" tab among them; only the hint of its empty state changes (T3, §12).
- **Plan 018 (P1, in the code, commit 39814f1)** owns AC-1...AC-11, NFR-1, NFR-2, NFR-3, C-1...C-10, U-2, the grouping part of U-1 and the request part of U-5. No server, contract or migration change here.
- Not built, because no AC asks for it: keyboard shortcuts (j / k / a / d), severity filter and Cancel in the Tabs view.

## 4. Context
`PR/` = `client/src/app/repos/[repoId]/pulls/[number]/_components/`; `MA/` = `client/src/app/repos/[repoId]/multi-agent/`; `CO/` = `client/src/components/`; `HK/` = `client/src/lib/hooks/`.

- **API as built.** `server/src/modules/multi-agent/routes.ts:19-44` (run, list, estimates), `server/src/modules/reviews/routes.ts:27-51` (launch, at most 10 a minute), `:121-125` (cancel). A non-uuid id gives 422, an unknown one 404. Types: `client/src/vendor/shared/contracts/observability.ts:25-113`; `multi_agent_run_id` in `review-api.ts:66`.
- **Unordered lists.** `GET /agents` and `GET /repos/:id/pulls` have no ORDER BY (`server/src/modules/agents/repository.ts:79-86`, `server/src/modules/pulls/routes.ts:80-83`): the client sorts.
- **Active key.** `CO/app-shell/helpers.ts:28` already marks every `/multi-agent` path, and `shell.json:26` holds the label.
- **Design system limits.** `Dropdown` takes only items and closes on a click (`client/src/vendor/ui/kit/Dropdown.tsx:62-72`, `:12-15`), so the PR menu needs its own popover. `Tabs` takes a string label and a grey count (`kit/types.ts:3`, `kit/Tabs.tsx:45-49`), so coloured scores need an own tab row. The design system is not edited here except `nav.ts`.
- **Trace drawer.** `PR/RunTraceDrawer/RunTraceDrawer.tsx:27,45-49`: with `running` it opens on the live log, and reads the stored trace when the stream ends. The PR page does not pass `running` (`pulls/[number]/page.tsx:190-196`) and stays so.
- **Errors.** Every failed read with status 0 or 5xx is toasted (`client/src/lib/providers.tsx:36-41`); mutations too, unless `meta: LOCAL_ERROR_TOAST` (`:42-47`).
- **TanStack timing.** `isPending` reaches React one tick after `mutate`, so two clicks in one tick pass a `disabled` check. Callbacks given to `mutate` do not run after the calling component unmounts. The refetch interval is computed again after every fetch, a failed one too, from the last good `data` (`@tanstack/query-core/src/queryObserver.ts:534-566`).
- INSIGHTS, client: 2026-11-21 (only `import type` from `@devdigest/shared`: a value import breaks the Next page while tests pass) · 2026-11-26 (MutationCache toasts) · 2026-11-30 (`@/` imports work through bracket folders) · 2026-12-03 (vitest filters with brackets match nothing) · 2026-12-05 (a missing namespace fails when `useTranslations` is called) · 2026-12-10 (a failed poll keeps `data`: show the error only without data).

**NFR-4: what the reused components do today.** No change is needed in them.

| Field | Rendered by | How |
|---|---|---|
| finding title | `FindingCard.tsx:64` | JSX text |
| file path | `FindingCard.tsx:70-72` | JSX text; the link has a fixed host and encoded segments (`client/src/lib/github-urls.ts:8-13`) |
| rationale, suggestion | `FindingCard.tsx:82,88` | `Markdown`; react-markdown turns raw HTML into a text node (`react-markdown/lib/index.js:355-359`), an image into inert text (`Markdown.tsx:37-41`). The drawer prints both as JSX text (`FindingsSection.tsx:50-57`) |
| agent name, log, errors in the drawer | `RunTraceDrawer.tsx:72,102` | JSX text |
| PR title, agent name and description, summary, error text | new components | JSX text; `<option>` holds text only |

`dangerouslySetInnerHTML` / `innerHTML` exist only in `client/src/app/layout.tsx:21` and `CO/mermaid-diagram/MermaidDiagram.tsx:47`.

## 5. Architecture fit
| Module / folder | Client layer | Change |
|---|---|---|
| `CO/FindingCard/`, `CO/RunTraceDrawer/` | shared components | moved from the PR page; one new card prop |
| `client/src/lib/run-format.ts` *new* | lib, pure | two formatters used by three places |
| `HK/multi-agent.ts` *new*, `HK/reviews.ts` | lib, server calls | reads, picker state, launch, invalidation |
| `PR/RunReviewDropdown/`, `PR/PrDetailHeader/`, `PR/FindingsTab/` | PR route | the picker; one hint text |
| `MA/` *new* | new route section | entry, configure, results |
| `client/src/vendor/ui/nav.ts` | design system | GLOBAL group |

Placement follows `frontend-architecture`: a piece used by two pages goes to `src/components/<Name>/`. Precedent: `CO/repo-not-found/` serves several pages under `/repos/[repoId]`. `EvalCaseModal` is already there and does not move; it is the only one of the three that feature B's agent page imports (`EvalsTab.tsx:11`). No moved file and no importer of one is in the B rows of either spec's "Boundaries"; B's spec does not list `client/src/components/` or `run-format.ts`.

## 6. Contracts & data
No contract, schema or API change. Types come from `@devdigest/shared` with `import type`.

**Routes and URL state** (spec, "State in the URL")

| Route | Shows | Query |
|---|---|---|
| `/repos/:repoId/multi-agent` | redirect to the newest run, or to Configure run | - |
| `/repos/:repoId/multi-agent/configure` | Configure run | `pr=<PR number>`: the picked PR |
| `/repos/:repoId/multi-agent/:runId` | results | `view=tabs` (absent or other: Columns) · `agent=<run_id>` selected tab (absent or unknown: the first) · `trace=<run_id>` open drawer (unknown: closed) |

Query changes use `router.replace(url, { scroll: false })`. The switch "Show only conflicts" and the ticks are component state.

**Shared code**
```ts
// client/src/lib/run-format.ts
formatSeconds(ms: number | null): string                         // "8.2s"; null -> "—"
lineLabel(r: { start_line: number; end_line: number }): string   // "12" or "12-15"
// FindingCard, one new optional prop; the PR page does not pass it
inactiveActions?: boolean                                        // adds disabled Learn and Reply to author
// HK/reviews.ts
MULTI_AGENT_RUN_KEY = ["multi-agent-run"]; MULTI_AGENT_RUNS_KEY = ["multi-agent-runs"]
RunReviewInput { prId: string; agentIds: string[] }              // final shape, after T3
// HK/multi-agent.ts; every read: retry false, staleTime 0
useMultiAgentRun(id: string)          // [...MULTI_AGENT_RUN_KEY, id], GET /multi-agent-runs/:id
useMultiAgentRuns(repoId: string)     // [...MULTI_AGENT_RUNS_KEY, repoId], GET /repos/:id/multi-agent-runs
useAgentEstimates()                   // ["agent-estimates"], GET /multi-agent/estimates
PickerRow { id; name; description; enabled: boolean; ticked: boolean; avgDurationMs: number | null; avgCostUsd: number | null }
useAgentPicker(): { agents: query of useAgents; rows: PickerRow[]; tickedIds: string[]; toggle(id); selectAll(); clear() }
useLaunchMultiAgent(repoId: string, prId: string | null): { launch(agentIds: string[]): void; busy: boolean; error: Error | null }
```

**Cache invalidation** (default `staleTime` is 30 s, `providers.tsx:29`)

| Action | Today | After this plan |
|---|---|---|
| launch | `["reviews", prId]`, smart-diff (`HK/reviews.ts:137-140`); active runs only through a page callback | also `["pr-active-runs", prId]`, `["pr-runs", prId]`, `MULTI_AGENT_RUNS_KEY`. Without them a PR page opened within 30 s shows the cached empty list, and an empty list is not polled (`:34`) |
| cancel | nothing (`:76-80`); the PR page waits for its 4 s poll | `MULTI_AGENT_RUN_KEY`, `["pr-active-runs"]`, `["pr-runs"]` |
| accept / dismiss | `["reviews", prId]`, smart-diff (`:163-168`) | also `MULTI_AGENT_RUN_KEY`, so both pages show the same decision |
| delete of a run on the PR page | `["pr-runs"]`, `["reviews"]`, smart-diff | no change: multi-agent reads are always stale on mount, and a 404 shows "not found" |

A run that ends while the user is on the results page needs nothing more: the launch already marked the PR page's data stale, and a PR page opened during the run refreshes itself (`pulls/[number]/page.tsx:61-70`).

**Widths at 1440 px.** Sidebar 264 (`client/src/vendor/ui/shell/Sidebar.tsx:14`, border-box by `styles.css:121-123`) -> `main` 1176; its vertical scrollbar 10 (`styles.css:184-187`); page padding 32 + 32, as the PR header (`PR/PrDetailHeader/styles.ts:10`) -> **1102 px** for the content. Columns: `grid-template-columns: repeat(n, minmax(190px, 1fr))`, gap 14.

| Agents | Column | Fits |
|---|---|---|
| 3 | (1102 - 28) / 3 = 358 px | yes |
| 4 | (1102 - 42) / 4 = 265 px | yes |
| 5 | (1102 - 56) / 5 = 209 px | yes; the minimum 5 x 190 + 56 = 1006 px fits any window from 1344 px |
| 6 | minimum 6 x 190 + 70 = 1210 px | only the column strip scrolls (`overflow-x: auto`), not the page |

With 5 agents a finding has 209 - 2 - 20 - 4 - 18 = 165 px of text: titles and names wrap, paths (mono 11 px, about 25 characters a line) break with `overflowWrap: "anywhere"`; nothing is cut. Disagreement cells: `repeat(k, minmax(180px, 1fr))`, 5 cells = 220 px. Other widths, scaled from the frames by the sidebar: Configure run 780 centred, the finding list in Tabs 820, the PR menu 320.

**Messages, `client/messages/en/runs.json`** (T2 writes all; later tasks only read). Remove the block `page`: no component reads it. Keep and use `viewTrace`, `column.*`, `conflicts.*`, `tabs.noSummary`, `severity.*`. Add:
- `status`: running "Running", done "Done", failed "Failed", cancelled "Cancelled"
- `picker`: heading "Pick agents to run", clear "Clear", selectAll "Select all", disabled "disabled", run "Run multi-agent review ({count})", agentsError "Couldn't load the agents"
- `configure`: crumb "Configure run", title "Run a Multi-Agent Review", subtitle "Pick a pull request and choose which agents to fan out — they run in parallel and you compare their findings side by side.", stepPr "Pull request", selectPr "Select a pull request…", prOption "#{number} · {title}", pullsError "Couldn't load the pull requests", stepAgents "Agents to run", emptyTitle "Pick a pull request first", emptyBody "Choose which PR to review above, then select the agents to run on it.", mean "{time} · {cost}", estimate "≈ {time} · {cost} · parallel"
- `results`: title "Multi-Agent Review", selected "{count, plural, one {# selected agent} other {# selected agents}} · parallel", meta "{count, plural, one {# agent} other {# agents}} · parallel · {time} total · {cost}", configure "Configure run", runSelector "Multi-agent run", runOption "#{number} · {ranAt} · {count, plural, one {# agent} other {# agents}}", view "View", columns "Columns", tabs "Tabs", deletedAgent "Deleted agent", runFailed "Run failed", cancel "Cancel", notFound "Multi-agent run not found", loadError "Couldn't load the multi-agent run", listError "Couldn't load the multi-agent runs"
- `conflicts.needTwo` "At least two finished agents are needed to compare."

Unknown durations and costs read "—": `formatSeconds`, and the existing `formatCost` (`CO/RunCostBadge/helpers.ts:14-24`).

## 7. Data flow
The spec's "A multi-agent review" diagram holds. Client side: page -> view -> `HK/multi-agent.ts` / `HK/reviews.ts` -> `client/src/lib/api.ts`.

## 8. Tasks
#### T1 - Move FindingCard and RunTraceDrawer, shared formatters
- **Surface:** client · **AC:** AC-23, AC-25, NFR-4, U-1
- **Owns:** `PR/FindingCard/`, `CO/FindingCard/` *new*, `PR/RunTraceDrawer/`, `CO/RunTraceDrawer/` *new*, `client/src/lib/run-format.ts` *new*, `PR/FindingsPanel/FindingsPanel.tsx`, `PR/DiffTab/_components/InlineFinding/InlineFinding.tsx`, `client/src/app/repos/[repoId]/pulls/[number]/page.tsx`
- **Depends on:** -
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-11-30 (`@/` through bracket folders); 2026-11-21 (leave the borderColor oddity of the card alone)
- **Steps:**
  1. `git mv` both folders whole. FindingCard, 7 files: `FindingCard.tsx`, `index.ts`, `constants.ts`, `helpers.ts`, `styles.ts`, `FindingCard.test.tsx`, `FindingCard.evalcase.test.tsx`. RunTraceDrawer, 31 files: 5 sources and 3 tests at the top, `_components/atoms.tsx`, and the folders FindingsSection, IntentBlock, ProjectContextBlock, PromptBlock, PromptModalBody, SkillsBlock, SpecsRead, ToolCallRow, TraceBody, TraceSection.
  2. Fix the imports that the move breaks; no other line of a test changes:
     - `FindingCard.tsx:24` -> `@/lib/github-urls`; `FindingCard.test.tsx:5` -> `../../../messages/en/prReview.json`;
     - `RunTraceDrawer.test.tsx:5,6` and `RunTraceDrawer.intent.test.tsx:5,6` -> `../../../messages/en/runs.json`, `common.json`;
     - `vi.mock` paths -> `@/lib/hooks/trace`, `@/lib/hooks/reviews`: `RunTraceDrawer.test.tsx:25,28`, `RunTraceDrawer.intent.test.tsx:24,27`, `RunTraceDrawer.projectContext.test.tsx:50,53`.
  3. The three importers, all of feature A: `FindingsPanel.tsx:9`, `InlineFinding.tsx:7` -> `@/components/FindingCard`; `page.tsx:17` -> `@/components/RunTraceDrawer`.
  4. `run-format.ts` (§6): move `formatSeconds` from `RunTraceDrawer/helpers.ts:20-23` (reader `TraceBody.tsx:10,96`) and let it take null; move `lineLabel` from `FindingCard/helpers.ts`, then delete that file.
  5. `FindingCard`: with `inactiveActions` render two more `ghost` / `sm` buttons, always `disabled`, with no handler: Learn (icon `Brain`, `finding.learn`) after Dismiss, Reply to author (icon `MessageSquare`, `finding.replyToAuthor`) last. The order is Accept, Dismiss, Learn, Turn into eval case, Reply to author. The keys exist (`prReview.json:8-9`).
- **Acceptance:** - [ ] nothing is left in the two old folders - [ ] without `inactiveActions` the card renders what it did before - [ ] no file in `client/src/components` or `client/src/lib` imports `client/src/app`
- **Verify:** `pnpm -C client exec vitest run FindingCard RunTraceDrawer FindingsPanel DiffTab ProjectContextBlock SpecsRead`

#### T2 - Hooks, cache invalidation, messages
- **Surface:** client · **AC:** AC-13, AC-14, AC-16, AC-17, AC-18, AC-23, AC-26, NFR-5, U-5
- **Owns:** `HK/multi-agent.ts` *new*, `HK/reviews.ts`, `client/messages/en/runs.json`
- **Depends on:** -
- **Skills:** frontend-architecture, react-best-practices, security
- **INSIGHTS:** client 2026-12-10 (a failed poll keeps `data`); 2026-11-26 (`LOCAL_ERROR_TOAST`: the caller shows the error)
- **Steps:**
  1. `runs.json`: the changes of §6.
  2. `reviews.ts`: the two exported keys and the invalidations of the §6 table. `RunReviewInput` also takes `agentIds`, sent as in C-1 (`agentId` and `all` stay until T3). `useRunReview` gets `meta: LOCAL_ERROR_TOAST`.
  3. `multi-agent.ts`, the three reads. `useMultiAgentRun`: `refetchInterval` is 2000 while a column of `query.state.data` is `running`, else false. A failed repeated read keeps `data`, so the reading goes on by itself (AC-26); a failed first read has no data and is not repeated. Put the id into the path with `encodeURIComponent`. Do not add the file to `hooks/index.ts`: feature B may add its own line there, and `hooks/brief.ts` is not in it either.
  4. `useAgentPicker`: rows = agents sorted by name, then id, joined with the estimates (missing, loading or failed -> null). Ticks are component state, null at first = the enabled agents. `tickedIds` in row order.
  5. `useLaunchMultiAgent`: `launch` returns at once when a ref lock is set, `prId` is null or the list is empty; otherwise it sets the lock and calls `mutate`. Success -> `router.push("/repos/<repoId>/multi-agent/<multi_agent_run_id>")`, and the lock stays. Error -> release the lock. `busy` = pending or succeeded.
- **Acceptance:** - [ ] every read has `retry: false` and `staleTime: 0` - [ ] two `launch` calls in one tick send one POST - [ ] only `import type` from `@devdigest/shared`
- **Verify:** `pnpm -C client exec vitest run hooks RunTraceDrawer RunReviewDropdown`

#### T3 - Agent picker on the PR page
- **Surface:** client · **AC:** AC-13, AC-15, AC-16, AC-26, NFR-4, NFR-5
- **Owns:** `PR/RunReviewDropdown/`, `PR/PrDetailHeader/PrDetailHeader.tsx`, `PR/FindingsTab/FindingsTab.tsx`, `client/src/app/repos/[repoId]/pulls/[number]/page.tsx`, `HK/reviews.ts`, `client/messages/en/prReview.json`
- **Depends on:** T1, T2
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** -
- **Steps:**
  1. `RunReviewDropdown({ repoId, prId, warnMerged })`: the trigger button as today (loading while `busy`), its own open state, closed by a mousedown outside (as `Dropdown.tsx:75-81`). It calls `useLaunchMultiAgent`: the trigger stays mounted, so the launch still navigates when the menu is closed during the request.
  2. `_components/AgentPickerMenu/` *new*, mounted only while open, so each opening starts with the enabled agents ticked (frame lab-mar-1, width 320):
     - the merged / closed warning first when `warnMerged` (`runReview.mergedWarning`);
     - the heading with one link: `selectAll` when no agent is ticked, else `clear`;
     - rows: `Checkbox` with the agent name as `ariaLabel` and as label content: icon `Cpu`, name, the tag `disabled` for a disabled agent, `formatSeconds(avgDurationMs)` at the right. The list scrolls above 320 px of height;
     - the full-width primary button (icon `Users`), disabled with no tick or while `busy`; under it the launch error as text, `role="alert"`;
     - "Configure agents…" -> `/agents`, as today.
     Agents loading -> `Skeleton` rows; agents failed without data -> `ErrorState` with Retry.
  3. `PrDetailHeader`: drop `onRunStart` / `onRunsStarted`, take and pass `repoId`. `page.tsx`: pass `repoId`, drop the two callbacks (a start no longer switches the tab: the results page opens), fix the header comment.
  4. `RunReviewInput` becomes `{ prId, agentIds }`: `agentId` and `all` have no caller left. Remove `runReview.runAll` from `prReview.json`.
  5. `RunReviewDropdown.test.tsx`: replace the mocks of `hooks/agents` and `hooks/reviews` with one mock of `@/lib/hooks/multi-agent` and pass `repoId`: the component no longer uses the two old hooks. The assertion stays.
  6. `FindingsTab.tsx:152`, the empty state: the second sentence becomes "Use Run Review ▾ above and pick the agents to run."; "Run a review to generate findings." before it stays. It remains a literal like the other texts of this tab. Nothing else in the tab changes.
- **Acceptance:** - [ ] a failed launch keeps the menu open with the same ticks and shows the error - [ ] no request is sent before the button is clicked, except the reads of agents and averages - [ ] `FindingsTab.tsx` differs in one string only
- **Verify:** `pnpm -C client exec vitest run RunReviewDropdown AgentPickerMenu --passWithNoTests`

#### T4 - Menu item, entry page, Configure run
- **Surface:** client · **AC:** AC-12, AC-14, AC-15, AC-16, AC-21, AC-26, NFR-4, NFR-5, U-3
- **Owns:** `client/src/vendor/ui/nav.ts`, `MA/page.tsx` *new*, `MA/_components/LatestRunView/` *new*, `MA/configure/page.tsx` *new*, `MA/configure/_components/ConfigureRunView/` *new*
- **Depends on:** T1, T2
- **Skills:** frontend-architecture, next-best-practices, react-best-practices, security
- **INSIGHTS:** client 2026-12-03 (nav wiring exists before the item)
- **Steps:**
  1. `nav.ts`: after SKILLS LAB the group `GLOBAL` with one item: key `multi-agent`, label "Multi-Agent Review", icon `Users`, href `/repos/:repoId/multi-agent`. Nothing else: feature B adds CI Runs.
  2. Thin pages (`useParams`, one view), as `conventions/page.tsx`. Each view shows `RepoNotFound` inside `AppShell` when `useRepoNotFound(repoId)`. The first crumb is `results.title`, linked to `/repos/:repoId/multi-agent`.
  3. `LatestRunView`: `useMultiAgentRuns`. While fetching -> `Skeleton` (a cached list may name a deleted run, so wait for the fresh one); error -> `ErrorState` (`results.listError`) with Retry; else `router.replace` to the first run, or to `/configure` when the list is empty.
  4. `ConfigureRunView` (frames lab-mar-2 and lab-mar-3), `useAgentPicker` and `useLaunchMultiAgent`:
     - title, subtitle, numbered steps 1 and 2 (the number of step 2 is muted before a PR is picked);
     - `_components/PrSelect/`: a native `<select>` without its default look, in a box with the icons `GitPullRequest` and `ChevronDown` as in the frame, accessible name `configure.stepPr`, first option `selectPr`, then the PRs by number, newest first. The picked PR is `?pr=`; an unknown number counts as not picked;
     - PR list loading -> `Skeleton`; failed without data -> `ErrorState` with Retry;
     - before a PR: a dashed box with `EmptyState` (icon `GitPullRequest`, `emptyTitle`, `emptyBody`);
     - after it: the link `selectAll` while an agent is not ticked, else `clear`; then `_components/AgentPickRow/` per agent: a card that toggles on a click anywhere, with `Checkbox` (its wrapper stops the click, so one click is one toggle), `Cpu` tile, name, `disabled` tag, description, `configure.mean`. A ticked card has the accent border and background;
     - the run button as in T3, also disabled without a PR; beside it `configure.estimate`, only once a PR is picked; the launch error as text, `role="alert"`.
  5. `ConfigureRunView/helpers.ts`: `sortPulls`, and `estimateTotals(ticked: PickerRow[])` = the largest mean duration and the sum of the mean costs; null when a ticked agent has no mean for it or nothing is ticked.
- **Acceptance:** - [ ] three groups in the order WORKSPACE, SKILLS LAB, GLOBAL - [ ] `/configure?pr=482` opens with PR #482 picked - [ ] no estimate before a PR is picked - [ ] changing the PR keeps the ticks
- **Verify:** `pnpm -C client exec vitest run Sidebar app-shell LatestRunView ConfigureRunView --passWithNoTests`

#### T5 - Results page: header, states, Columns, trace
- **Surface:** client · **AC:** AC-17, AC-18, AC-19, AC-20, AC-21, AC-25, AC-26, NFR-4, NFR-5, U-4, U-5
- **Owns:** `MA/[runId]/page.tsx` *new*, `MA/[runId]/_components/RunResultsView/` *new*
- **Depends on:** T1, T2
- **Skills:** frontend-architecture, next-best-practices, react-best-practices, security
- **INSIGHTS:** client 2026-12-10 (error state only without data)
- **Steps:**
  1. `RunResultsView({ repoId, runId })` owns `useMultiAgentRun`, the URL state of §6 and the trace drawer. Order of states: unknown repo; loading; an `ApiError` 404 or 422 -> `EmptyState` with `results.notFound` and a `Link` to `/configure`; failed without data -> `ErrorState` with Retry; else the run. The failure of a repeated read shows nothing on the page.
  2. `_components/RunHeader/` (frame lab-mar-4). Row 1: "Configure run" (icon `Settings`) -> `/configure?pr=<pr_number>` for every run, the h1 `results.title`, `results.selected`; at the right the run selector and the switch Columns / Tabs (two buttons with `aria-pressed`, as `PR/OverviewTab/_components/BlastRadiusCard/BlastRadiusCard.tsx:36-54`). Row 2: `#<pr_number>`, the PR title; at the right the `Cpu` icon and `results.meta`.
  3. Run selector: `SelectInput` (`mono={false}`, `ariaLabel` = `results.runSelector`) with `useMultiAgentRuns`; `ranAt` = `ranAtText` (`client/src/lib/eval-format.ts:43`). The shown run is added as the first option when the list lacks it or is not there, or the select would name another run. A pick pushes `/multi-agent/<id>` without a query.
  4. `_components/ColumnsView/`: the grid of §6, equal heights, one `_components/AgentColumnCard/` per column in the API's order, with an accent top line as in the frame:
     - head: `Cpu` tile, `agent_name` or `deletedAgent`, duration and cost, the status; at the right `CircularScore` size 34, or "—" without a score. The status is `_components/RunStatusBadge/`: `Badge` with a dot; running accent, done ok, failed crit, cancelled muted;
     - body: `done` -> a small block per finding (left line and icon from `SEV`, the icon named with `severity.*`, title, `file:line` by `lineLabel`), or `column.noFindings`; `failed` -> `error` or `runFailed`; `cancelled` -> `error` when there is one; `running` -> `Skeleton`. Error text: pre-wrap, breaks anywhere;
     - foot: "View trace" for every status; at the right `column.findingsCount` when `done`, the Cancel button when `running`. `useCancelRun` is called in the card, so each Cancel has its own pending state.
  5. The drawer: `trace` names a column -> `RunTraceDrawer` with `key` and `runId` = its run id, its agent name, PR number, findings and `running={status === "running"}`. Closing removes only `trace`.
- **Acceptance:** - [ ] the page sends no POST except Cancel and the finding actions - [ ] the read stops when no column is `running` - [ ] the page itself has no horizontal overflow with 6 columns: only the strip has `overflow-x: auto`
- **Verify:** `pnpm -C client exec vitest run RunResultsView AgentColumnCard --passWithNoTests`

#### T6 - Tabs view and the disagreement block
- **Surface:** client · **AC:** AC-20, AC-22, AC-23, AC-24, AC-25, NFR-4, NFR-5, U-1
- **Owns:** `MA/[runId]/_components/RunResultsView/`
- **Depends on:** T1, T5
- **Skills:** frontend-architecture, react-best-practices, security
- **INSIGHTS:** client 2026-11-21 (severity has three levels, no INFO)
- **Steps:**
  1. `_components/TabsView/` (frame lab-mar-5): a row of own tabs (`role="tablist"`, `tab`, `aria-selected`; the look of `Tabs.tsx:24-50`, scrolls when long): `Cpu`, the name, the score in the colour of `scoreColor` or "—". `scoreColor` in `RunResultsView/helpers.ts` uses the limits of `CircularScore.tsx:14` (75 and 50).
  2. The panel of the selected agent, at most 820 px wide. A card with an accent left line: `CircularScore` or "—", the name, then for `done` the summary as plain text (pre-wrap) or `tabs.noSummary`, for `failed` and `cancelled` the error as in T5; at the right "View trace", duration and cost, the status, and for `done` `column.findingsCount`.
  3. Under it, for `done`, `column.noFindings` or one `FindingCard` per finding in the API's order, the first one expanded: `inactiveActions`, `pending` and `onAction` from `useFindingAction` with `prId: run.pr_id` (as `FindingsPanel.tsx:76-85`); `repoFullName` from the active repo and `headSha` of the run's PR from `usePulls`, so the file link works as on the PR page.
  4. `_components/Disagreements/`, rendered by `RunResultsView` under both views, so the switch keeps its state when the view changes:
     - `SectionLabel` (icon `Activity`, `conflicts.title`); at the right `conflicts.onlyConflicts` and `Toggle` with that label, off at load;
     - fewer than two `done` columns -> `conflicts.needTwo`; no entry to show, with the switch on or off -> `conflicts.empty`;
     - an entry per group: `Code` icon, `file:line` by `lineLabel`, the title; under it one cell per take in the API's order (grid of §6): the agent name by `run_id`, then for each id of `finding_ids` the severity in capitals with its colour dot and the finding's title, or only `conflicts.didNotFlag`.
- **Acceptance:** - [ ] switching the view changes only the URL and the view - [ ] an accepted finding shows the mark after the run is read again - [ ] a cell of an `ignored` take holds the name and "did not flag" only
- **Verify:** `pnpm -C client exec vitest run RunResultsView TabsView Disagreements FindingCard FindingsPanel --passWithNoTests`

## 9. Verification
- `pnpm -C client typecheck` · `pnpm -C client test`
- Boundary, no server, contract, dependency or feature B file: `git diff --name-only fab901f -- server/src server/test server/package.json reviewer-core mcp-server agent-runner client/package.json client/pnpm-lock.yaml client/src/vendor/shared client/src/vendor/ui/ExportWizardSteps.tsx client/src/vendor/ui/AutoTriggerStatus.tsx client/src/app/agents client/messages/en/agents.json client/messages/en/ci.json client/messages/en/shell.json` prints nothing

Stack for the checks below: API and database of this worktree with migration 0017 applied; web on its own port. Window 1440 px wide. The seed has three agents; for 4 and 5 columns add two on `/agents`. Keep a record (screenshot or recording) of each.
- manual (stack): lab-mar-1-pr-agent-picker.png (AC-13) - Run Review on the PR page: heading and Clear, checkbox rows with icon and time, the full-width button with the count, "Configure agents…". Differences by the spec: no Compose review, times as "8.2s" - `pnpm -C client exec next dev -p <port>`
- manual (stack): lab-mar-2-configure-run-empty.png (AC-14, AC-15) - Configure run without a PR: centred column, steps 1 and 2, the PR box, the dashed block. Differences: the button is disabled - same app
- manual (stack): lab-mar-3-configure-run-agents.png (AC-14) - a PR picked, one agent unticked: cards, "Select all", mean time and cost at the right, "≈ time · cost · parallel". Differences: descriptions instead of summaries, one icon and one colour - same app
- manual (stack): lab-mar-4-results-columns.png (AC-17, AC-24) - a finished run: header rows, columns of equal height, rings, findings, "View trace" and the count, the disagreement block. Differences: status and run selector added, "parallel", no reason under "did not flag" - same app
- manual (stack): lab-mar-5-results-tabs.png (AC-22, AC-23) - the same run in Tabs: tabs with scores, the summary card, the first card open, five actions after Accept, the block under it - same app
- manual (stack): widths (§6) - 3, 4 and 5 columns at 1440 px without a horizontal scrollbar - same app
- manual (stack): a live run with 3 agents (AC-18, AC-19, AC-25) - statuses change without a reload; reload during the run; cancel one agent; "View trace" of a running and of a finished agent - same app
- manual (stack): Accept on the results page, then open the PR page, and the other way round (AC-23): both show the same decision; no Learn or Reply to author on the PR page - same app
- manual (before the merge of A): every row of the spec's "Check commands", the server suite, `pnpm -C server verify:l06` and the `main...HEAD` boundary among them

## 10. Handoff
- test-writer: client only, tests next to the code; shared fixtures in `client/src/test/multi-agent-fixtures.tsx` *new*, parsed with the client contract as in `eval-fixtures.tsx` (reuse its `stubApi`, `newClient`). Render under `StrictIntl` with `runs`, `prReview`, `eval` and `common`; mock `next/navigation`, `@/components/app-shell` and `@/lib/repo-context`, as `ProjectContextView.test.tsx:22-29`. Polling is tested in real time (`waitFor` hangs under fake timers); jsdom has no `EventSource`: stub it. Each item follows its spec Verify; additions:
- **H1** AC-12 · unit: also an existing cached list is not used before the fresh one arrives; a failed list -> error and Retry.
- **H2** AC-13 · unit: also closing and opening the menu restores the default ticks; rows sorted by name.
- **H3** AC-14 · unit (with U-3): no "≈" text before a PR is picked, the estimate after the pick; also the link reads "Select all" with one agent unticked and "Clear" with all ticked; one click on a card or on its checkbox is one toggle.
- **H4** AC-15 · unit.
- **H5** AC-16 · unit: two clicks in one tick; the menu closed during the request still navigates; after it `["pr-active-runs", prId]`, `["pr-runs", prId]`, `["reviews", prId]` and the run list are stale.
- **H6** AC-17 · unit (with U-4): also a deleted agent; a shown run that is not in the list is the selected option; after Cancel the run is read again.
- **H7** AC-18 · unit.
- **H8** AC-19 · unit.
- **H9** AC-20 · unit.
- **H10** AC-21 · unit: also 3 cancelled columns without an error text.
- **H11** AC-22 · unit (with U-1).
- **H12** AC-23 · unit: the PR side through `FindingsPanel`: no Learn, no Reply to author, the same decision after the reviews are read again; `useFindingAction` marks the run stale.
- **H13** AC-24 · unit: also all agents without findings -> the empty text; two findings of one agent in one cell; the switch keeps its state when the view changes.
- **H14** AC-25 · unit: also an unknown `trace` id opens nothing.
- **H15** AC-26 · unit (with U-5): also a failed repeated read, then a good one: the data stays, then changes; 422 for a non-uuid id -> "not found".
- **H16** NFR-4 · unit: each field of the §4 table, also in the PR select, the PR menu and the launch error.
- **H17** NFR-5 · unit: every new component renders under `StrictIntl`.
- architecture-reviewer: the two moves, `src/components` and `src/lib` never import `src/app`, `import type` only. security-reviewer: U-1, U-3, U-4, U-5. plan-verifier: the spec, §2, §13.
- main session, after the run: stale paths and maps outside the implementer's scope: `.claude/skills/frontend-architecture/SKILL.md:16` and `component-organization.md:9` (FindingCard as a precedent), `client/docs/eval-ui.md:97`, `client/AGENTS.md:12`, the route map of `client/README.md`.

## 11. Risks & mitigations
- **A failing repeated read** toasts every 2 s through the global QueryCache, as on the eval pages; a toast lives 4 s. Not changed.
- **Trace right after the end.** The API sets `done` a moment before it stores the trace (`server/src/modules/reviews/run-executor.ts:344`, `:435`), and a cancelled run gets its trace only after the late model answer. The drawer can then say "No trace available yet."; opening it again reads it.
- **A hidden window** pauses the 2 s read (TanStack default) and goes on when it is shown again.
- **T1 moves 38 files.** It is the first task, its tests change only in paths, and the PR page tests run right after it.

## 12. Decisions and recommendations
- **Decisions:**
  - The user, 2026-12-16 (brief): at most 6 tasks and about 40 KB, no new dependency, no server change, feature B's files untouched, `nav.ts` gets only GLOBAL, the simplest solution.
  - The user, 2026-12-16 (Q1): A - one implementer, T1...T6 in order through `/run-plan`. Rejected: three waves by hand (T1 + T2, T3 + T4 + T5, T6); T3, T4 and T5 all need T1 and T2, so `/run-plan` cannot run the groups in parallel.
  - The user, 2026-12-16 (Q2): B - the estimate on Configure run is shown only after a PR is picked, as in lab-mar-2. The spec's AC-14 says so since the same day -> T4, H3
  - The user, 2026-12-16: the empty-state hint of the "Agent runs" tab names the picker instead of "run all enabled agents or a specific one"; the rest of the tab stays a non-goal -> T3
  - Planner: FindingCard and RunTraceDrawer go to `src/components/` (skill `frontend-architecture`, placement table); `EvalCaseModal` stays where it is -> T1
  - Planner: the run is a path segment, the rest is query; `configure` is a static segment next to `[runId]` -> T4, T5
  - Planner: 404 and 422 mean "not found" also on a repeated read (AC-26 names the 404 for an unknown run); every other failed repeated read keeps the last data -> T5
  - Planner: "Select all" / "Clear" in the PR menu by AC-13 (Clear while something is ticked). On Configure run AC-14 names only the two labels, and lab-mar-3 shows "Select all" with 4 of 5 ticked, so there "Clear" appears when all are ticked -> T3, T4
  - Planner: mean times read "8.2s", not "~6s" as in lab-mar-1: the spec fixes one decimal for all durations -> T3
  - Planner: agents have no icon and no colour of their own (a non-goal), so every agent has the `Cpu` icon of lab-mar-1 and the accent colour -> T3, T4, T5, T6
  - Planner: "by name" in AC-13 = the agent's name is shown and sorts the rows; this is the "list order" of AC-16 -> T2
  - Planner: the launch error is shown next to the button, without a toast -> T2, T3, T4
- **Back to spec-creator:** none.

## 13. Traceability
AC-1...AC-11, NFR-1, NFR-2, NFR-3, C-1...C-10, U-2: Plan 018 §13 (commit 39814f1).

| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-12 | T4 | H1 (unit) | 26201da |
| AC-13 | T2, T3 | H2 (unit); manual (stack) lab-mar-1 | 26201da |
| AC-14 | T2, T4 | H3 (unit); manual (stack) lab-mar-2, lab-mar-3 | 26201da |
| AC-15 | T3, T4 | H4 (unit) | 26201da |
| AC-16 | T2, T3, T4 | H5 (unit) | 26201da |
| AC-17 | T2, T5 | H6 (unit); manual (stack) lab-mar-4, widths | 26201da |
| AC-18 | T2, T5 | H7 (unit); manual (stack) live run | 26201da |
| AC-19 | T5 | H8 (unit); manual (stack) live run | 26201da |
| AC-20 | T5, T6 | H9 (unit) | 26201da |
| AC-21 | T4, T5 | H10 (unit) | 26201da |
| AC-22 | T6 | H11 (unit); manual (stack) lab-mar-5 | 26201da |
| AC-23 | T1, T2, T6 | H12 (unit); manual (stack) both pages | 26201da |
| AC-24 | T6 | H13 (unit); manual (stack) lab-mar-4 | 26201da |
| AC-25 | T1, T5, T6 | H14 (unit); manual (stack) live run | 26201da |
| AC-26 | T2, T3, T4, T5 | H15 (unit) | 26201da |
| NFR-4 | T1, T3, T4, T5, T6 | H16 (unit) | 26201da |
| NFR-5 | T2, T3, T4, T5, T6 | H17 (unit) | 26201da |
| U-1 (rendering) | T1, T6 | H11 (via AC-22), H16; grouping: Plan 018 | 26201da |
| U-3 | T4 | H3 (via AC-14), H16 | 26201da |
| U-4 | T5 | H6 (via AC-17), H16 | 26201da |
| U-5 (page URL) | T2, T5 | H15 (via AC-26); request: Plan 018 | 26201da |
