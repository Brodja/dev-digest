# Eval API reference

Lookup tables for the eval module. How it works: [eval-pipeline.md](eval-pipeline.md). Zod contracts: `server/src/vendor/shared/contracts/eval.ts`. The package API map is in the [server README](../README.md).

## Routes

Source: [routes.ts](../src/modules/eval/routes.ts) (9 routes). All are workspace-scoped.

| Method and path | Success | Purpose |
|-----------------|---------|---------|
| `GET /findings/:id/eval-case-draft` | 200 `EvalCaseDraft` | Draft case from an accepted or dismissed finding |
| `GET /agents/:id/eval-cases` | 200 `EvalCaseList` | The agent's cases and its dataset version |
| `POST /agents/:id/eval-cases` | 201 `EvalCaseRecord` | Create a case from a finding |
| `PUT /eval-cases/:id` | 200 `EvalCaseRecord` | Rename and/or change expected ranges |
| `DELETE /eval-cases/:id` | 200 `{ ok: true }` | Delete a case |
| `POST /agents/:id/eval-runs` | 202 `EvalRunRecord` | Start a run (the only route that resolves a provider) |
| `GET /agents/:id/eval-runs` | 200 `EvalRunList` | The agent's newest runs, at most 50 |
| `GET /eval-runs/:id` | 200 `EvalRunDetail` | One run with its per-case results |
| `GET /eval/dashboard` | 200 `EvalDashboard` | Agents with latest and active run, recall series, recent runs |

Unknown agent, case, run or finding: 404 (`NotFoundError`).

## Error codes

Source: [constants.ts](../src/modules/eval/constants.ts) (`EVAL_ERROR`, `EVAL_RUN_ERROR`).

| Code | Status | When |
|------|--------|------|
| `eval_case_finding_open` | 409 | Finding is neither accepted nor dismissed |
| `eval_case_no_diff` | 409 | No stored patch for the finding's file |
| `eval_case_diff_too_large` | 409 | Patch over 64 KiB |
| `eval_case_invalid` | 400 | Bad name or ranges |
| `eval_case_exists` | 409 | The agent already has a case from this finding |
| `eval_case_name_taken` | 409 | Another case of the agent has this name |
| `eval_case_limit` | 409 | The agent already has 50 cases |
| `eval_no_cases` | 409 | Run requested for an agent with no case |
| `eval_run_in_progress` | 409 | A run of the agent is queued or running |
| `eval_model_unconfigured` | 409 | No API key for the agent's provider |

## Limits and constants

| Constant | Value | Meaning |
|----------|-------|---------|
| `MAX_CASES_PER_AGENT` | 50 | Cases per agent |
| `MAX_RANGES` | 10 | Expected ranges per case |
| `MAX_NAME_LENGTH` | 80 | Case name, code points after trim |
| `MAX_PATCH_BYTES` | 65 536 | UTF-8 size of the stored patch |
| `MAX_RUN_LIST` | 50 | Runs returned per agent |
| `DASHBOARD_RECENT_RUNS` | 20 | `recent_runs` on the dashboard |
| `RECALL_SERIES_POINTS` | 10 | Newest done or partial runs per agent in `recall_series` (null recalls dropped, oldest first) |
| `EVAL_CASE_TIMEOUT_MS` | 120 000 | Time one case may take |
| `CASE_TIMEOUT_MESSAGE` | `timed out after 120 s` | Case error text on timeout |
| `INTERRUPTED_MESSAGE` | `interrupted by server restart` | Reaper text |
| `STORE_ERROR_MESSAGE` | `stopped by a storage error` | Runner store-failure text |

## Statuses

| Entity | Values |
|--------|--------|
| Run (`eval_runs.status`) | `queued`, `running`, `done`, `partial`, `failed` |
| Case result (`eval_run_results.status`) | `pending`, `pass`, `fail`, `error` |
| Case kind | `must_find`, `must_not_flag` |

## Tables (migration 0016)

| Table | Role |
|-------|------|
| `eval_datasets` | One row per agent: `version`, bumped by every case create, change or delete |
| `eval_cases` | Cases (owner kind and id, name, kind, diff, expected ranges, source finding); unique per owner on name and on source finding |
| `eval_runs` | One row per run: snapshot, counters, metrics, `error`; index on `(agent_id, ran_at)` |
| `eval_run_results` | One row per case per run, unique on `(run_id, position)`; holds the case copy and the result |
