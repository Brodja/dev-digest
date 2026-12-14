# Eval UI (client)

The client side of the eval pipeline: where a user turns findings into eval cases, runs them, and reads the numbers. How the server scores and runs is in [eval-pipeline.md](../../server/docs/eval-pipeline.md); routes and error codes are in [eval-api.md](../../server/docs/eval-api.md).

## Where it appears

| Place | Component | What it does |
|-------|-----------|--------------|
| `/eval` | `EvalDashboardView` (`src/app/eval/_components/`) | One row per agent (latest numbers, recall sparkline from 2 points up, active run) and the workspace's recent runs. Sidebar item "Eval Dashboard" in `src/vendor/ui/nav.ts` |
| `/eval/[agentId]` | `AgentEvalView` (`src/app/eval/[agentId]/_components/`) | Header with agent switcher and Run eval, `RegressionBanner`, `MetricCards` (recall, precision, grounding; change against the previous run; sparkline), `TrendChart`, `RunsTable` with Compare. "Agent not found" for a non-uuid id or a 404/422 from the API (no request is sent for a non-uuid id) |
| `/agents/[id]?tab=evals` | `EvalsTab` in `AgentEditor` | Metric strip of the last two finished runs, the case list (edit through `EvalCaseModal`, delete with confirm), Run all evals, compact `RunsTable` |
| PR page, finding card | `FindingCard` | "Turn into eval case" button, shown on an accepted or dismissed finding; opens `EvalCaseModal` in create mode |

Shared components in `src/components/`: `EvalCaseModal` (create from a draft, or edit a case), `RunsTable` (two-run selection, only done or partial runs are selectable) with `CompareModal`, `RunEvalButton` with `useRunWatcher`, `EvalMetricBar`, `EvalRunStatus`.

## How it fits together

```mermaid
flowchart LR
  accTitle: Eval UI to API
  accDescr: Pages and shared components call hooks in lib/hooks/eval.ts, and each hook calls one API route.
  subgraph UI
    Dash[EvalDashboardView]
    Agent[AgentEvalView]
    Tab[EvalsTab]
    Card[FindingCard]
    Modal[EvalCaseModal]
    Btn[RunEvalButton]
    Cmp[CompareModal]
  end
  subgraph Hooks
    hDash[useEvalDashboard]
    hCases[useEvalCases]
    hRuns[useEvalRuns]
    hStart[useStartEvalRun]
    hDraft[useEvalCaseDraft]
    hCUD[create / update / delete case]
    hDet[useEvalRunDetails]
  end
  Dash --> hDash
  Agent --> hCases
  Agent --> hRuns
  Tab --> hCases
  Tab --> hRuns
  Tab --> hCUD
  Card --> Modal
  Modal --> hDraft
  Modal --> hCUD
  Agent --> Btn
  Tab --> Btn
  Btn --> hStart
  Agent --> Cmp
  Cmp --> hDet
  hDash -->|GET /eval/dashboard| API[(API)]
  hCases -->|GET /agents/:id/eval-cases| API
  hRuns -->|GET /agents/:id/eval-runs| API
  hStart -->|POST /agents/:id/eval-runs| API
  hDraft -->|GET /findings/:id/eval-case-draft| API
  hCUD -->|POST, PUT, DELETE cases| API
  hDet -->|GET /eval-runs/:id| API
```

`CompareModal` is opened from `RunsTable`, which both pages render.

## Hooks

All in [src/lib/hooks/eval.ts](../src/lib/hooks/eval.ts). Reads use `retry: false`, so an error and Retry show at once.

| Hook | API route | Notes |
|------|-----------|-------|
| `useEvalCaseDraft(findingId)` | `GET /findings/:id/eval-case-draft` | `gcTime: 0`, one GET per opening |
| `useEvalCases(agentId)` | `GET /agents/:id/eval-cases` | key `["eval-cases", agentId]` |
| `useCreateEvalCase()` | `POST /agents/:id/eval-cases` | error handled inline; invalidates the cases key |
| `useUpdateEvalCase()` | `PUT /eval-cases/:id` | invalidates the cases key |
| `useDeleteEvalCase()` | `DELETE /eval-cases/:id` | invalidates the cases key |
| `useEvalRuns(agentId)` | `GET /agents/:id/eval-runs` | polls every 2 s while any run is queued or running |
| `useStartEvalRun()` | `POST /agents/:id/eval-runs` | error inline; runs list re-read on success and on error (a 409 `eval_run_in_progress` means a run started elsewhere) |
| `useEvalRunDetails(ids)` | `GET /eval-runs/:id` | one query per id, used by Compare |
| `useEvalDashboard()` | `GET /eval/dashboard` | polls every 2 s while an agent has an active run or a recent run is active |

`RunEvalButton` is disabled with no cases, while a run is active, or while the POST is pending. It maps `eval_model_unconfigured` to a link to API-key settings, `eval_run_in_progress` and `eval_no_cases` to text. `useRunWatcher` remembers the active run; when it ends it toasts the outcome and invalidates the cases key so "last result" refreshes (it also adopts a run found active on first load, so the toast survives a reload).

The regression banner compares the two newest done or partial runs and only when both have the same `dataset_version`; it lists each metric that fell by 1 or more whole points (`regressionDips` in `AgentEvalView/helpers.ts`).

## Contracts

The eval Zod contracts are copied to [src/vendor/shared/contracts/eval.ts](../src/vendor/shared/contracts/eval.ts). The file must stay byte-identical to the server copy; `server/test/eval-contract-copy.test.ts` fails otherwise. Change the server file first, then mirror it.

## Limits and known gaps

- **"n runs" is at most 50.** The agent-page subtitle shows `runs.length` of the list response, which the API caps at 50 runs (`MAX_RUN_LIST`).
- **Recall moves in coarse steps** with few `must_find` cases (2 expected ranges: only 0, 50 %, 100 %). One case flipping can trigger the regression banner, which fires at a drop of 1 point or more between two runs on the same dataset version.
- **A timed-out case still runs on the provider** and is billed; the UI only shows the case error `timed out after 120 s`. See [eval-pipeline.md](../../server/docs/eval-pipeline.md#limits-and-known-gaps).

## Code map

`src/app/eval/` · `src/app/agents/[id]/_components/AgentEditor/_components/EvalsTab/` · `src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/` · `src/components/{EvalCaseModal,RunsTable,CompareModal,RunEvalButton,EvalMetricBar,EvalRunStatus}/` · `src/lib/hooks/eval.ts` · `src/lib/eval-format.ts` (pure number and run helpers).
