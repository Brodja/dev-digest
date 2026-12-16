# Multi-agent review UI (client)

The screens that start a multi-agent review and show its results: pick agents, launch once, compare the answers side by side. How the server launches, cancels and groups is in [multi-agent.md](../../server/docs/multi-agent.md). Requirements and design frames are in the spec: [specs/2026-12-15-multi-agent-review.md](../../specs/2026-12-15-multi-agent-review.md).

## Where it appears

| Place | Component | What it does |
|-------|-----------|--------------|
| `/repos/:repoId/multi-agent` | `LatestRunView` | Waits for a fresh run list, then replaces the URL with the newest run, or with Configure run when the repository has none |
| `/repos/:repoId/multi-agent/configure` | `ConfigureRunView` | Step 1 picks a PR, step 2 the agents, one Run button |
| `/repos/:repoId/multi-agent/:runId` | `RunResultsView` | Header, Columns or Tabs, "Where agents disagree", trace drawer |
| PR page, Run Review button | `RunReviewDropdown` | The same picker as a menu; launches for that PR |
| Sidebar, GLOBAL section | item "Multi-Agent Review" in `src/vendor/ui/nav.ts` | Links to `/repos/:repoId/multi-agent` |

The run header lists the repository's recent runs and has a Configure action that opens Configure run with that run's PR picked.

## State in the URL

| Page | Param | Meaning | Unknown or missing value |
|------|-------|---------|--------------------------|
| Configure run | `?pr=<number>` | Picked pull request | Counts as not picked; the agent step shows its empty state |
| Results | `?view=tabs` | Tabs instead of Columns | Anything else is Columns (the param is removed for Columns) |
| Results | `?agent=<run id>` | Selected tab | The first agent |
| Results | `?trace=<run id>` | Open trace drawer of that column | No drawer |

Changes use `router.replace` without scrolling, so they add no history entries. The one piece of state outside the URL is "Show only conflicts" in `Disagreements`: it is component state, so it survives a switch between Columns and Tabs but not a reload.

## Polling and errors

`useMultiAgentRun` reads the run with `staleTime: 0` and no retry, and re-reads every 2 s while any column is `running`.

- It stops when no column is running.
- It stops after a 404, or a 422 (an id that is not a uuid); the page then shows "run not found" with a link to Configure run.
- A failed repeated read keeps the last data on screen, so polling goes on by itself. The global `QueryCache` handler in `providers.tsx` toasts it only for network errors and 5xx.
- A failed first read has no data: the page shows an error state with Retry.

## The agent picker

`useAgentPicker` serves both the PR menu and Configure run.

- **Rows:** all agents, sorted by name then id; disabled agents are shown, tagged, and can be ticked.
- **Default ticks:** the enabled agents, until the user touches a tick. Select all and Clear replace the set.
- **Estimates:** each row shows the agent's mean duration from `GET /multi-agent/estimates`, on Configure run the mean cost too. Configure run also shows a total: the largest mean duration (they run in parallel) and the sum of the mean costs. A total is "—" when nothing is ticked or one ticked agent has no mean for it.
- **Launch:** `useLaunchMultiAgent` ignores a second click while one launch is pending or done, then goes to `/repos/:repoId/multi-agent/:runId`. The button is disabled with no PR or no tick.
- **Launch error:** shown under the Run button, in the menu or on Configure run. The launch mutation has its own error display instead of the global toast.
- **Menu after a failure:** `RunReviewDropdown` stays mounted, so a launch still goes on after the menu is closed. When it fails, the menu opens again with the same agents ticked and shows the error.

## Cache keys

| Action | Invalidates |
|--------|-------------|
| Launch (`useRunReview`) | `reviews` and `pr-runs` of the PR, `pr-active-runs` of the PR, the smart diff, `multi-agent-runs` |
| Cancel one column (`useCancelRun`) | `multi-agent-run`, `pr-active-runs`, `pr-runs` |
| Accept or Dismiss (`useFindingAction`) | `multi-agent-run`; with a `prId` also `reviews` and the smart diff of the PR |

Accept and Dismiss are available in Tabs only. The keyboard: in the tab list, Left and Right select the previous or next agent and move the focus (it wraps around); only the selected tab is in the Tab order.

## Code map

| Path | Role |
|------|------|
| `src/lib/hooks/multi-agent.ts` | Reads, `useAgentPicker`, `useLaunchMultiAgent`; not re-exported from `hooks/index.ts` |
| `src/lib/hooks/reviews.ts` | `useRunReview`, `useCancelRun`, `useFindingAction`, the query keys |
| `src/app/repos/[repoId]/multi-agent/` | The three pages and their views (`ColumnsView`, `TabsView`, `Disagreements`, `RunHeader`) |
| `src/app/repos/[repoId]/pulls/[number]/_components/RunReviewDropdown/` | The PR menu and `AgentPickerMenu` |
| `src/components/FindingCard`, `src/components/RunTraceDrawer` | Shared with the PR page |
