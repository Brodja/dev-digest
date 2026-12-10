# Eval pipeline (server)

The eval pipeline measures how well one reviewer agent finds known problems. A developer turns a decided finding (accepted or dismissed) into an **eval case**. A **run** replays every case of the agent through the review engine and scores the answers against the stored expectations. Scoring is plain code: no model grades the model.

Lookups (routes, error codes, limits, tables) are in [eval-api.md](eval-api.md). The client side is in [eval-ui.md](../../client/docs/eval-ui.md). Spec: [specs/2026-12-10-eval-pipeline.md](../../specs/2026-12-10-eval-pipeline.md).

## Context

- A case is built from a finding the user has already decided: an accepted finding becomes `must_find`, a dismissed one becomes `must_not_flag`. The case stores the diff of the finding's file and the expected line range, so it survives later changes to the PR.
- A run uses the same engine as a real review (`reviewPullRequest` from `@devdigest/reviewer-core`), so an eval measures what a review would do.

## How it works

### Module layout

`server/src/modules/eval/`:

| File | Role |
|------|------|
| `routes.ts` | Fastify plugin; Zod schemas on every route; calls the service |
| `service.ts` | `EvalService`: drafts, case CRUD, run start, dashboard, reaper entry |
| `repository.ts` | `EvalRepository`: all SQL; also implements the runner's storage port |
| `runner.ts` | `EvalRunner` plus the `EvalRunStore` port it reads and writes through |
| `scoring.ts` | Pure scorer (`scoreCase`, `scoreRun`): no I/O |
| `helpers.ts`, `constants.ts` | Pure helpers (names, ranges, snapshot) and limits, error codes, the eval task line |

Wiring: `Container.evals` in [container.ts](../src/platform/container.ts) builds `EvalService` lazily; `evalCases` in [modules/index.ts](../src/modules/index.ts) registers the routes.

### Starting a run

```mermaid
sequenceDiagram
  accTitle: Starting and executing an eval run
  accDescr: The POST creates a queued run with a full snapshot in one locked transaction and answers 202. The runner then executes the cases in the background, one engine call each.
  participant C as Client
  participant S as EvalService
  participant R as EvalRepository
  participant X as EvalRunner
  participant E as reviewPullRequest
  C->>S: POST /agents/:id/eval-runs
  S->>S: load agent, resolve provider key
  S->>R: createRun (dataset lock)
  R-->>S: queued run + snapshot rows
  S-->>C: 202 run record
  S--)X: execute(runId), not awaited
  loop each case, in snapshot order
    X->>E: diff + snapshot prompt, model, skills, EVAL_TASK_LINE
    E-->>X: findings, dropped, tokens, cost
    X->>R: saveCaseResult (result + counters)
  end
  X->>R: finishRun (status + metrics)
```

`startRun` checks, in this order: agent exists (404), provider key resolves (409 `eval_model_unconfigured`), the agent has cases (409 `eval_no_cases`), no run is queued or running (409 `eval_run_in_progress`). The last two checks and the inserts share one transaction holding the agent's `eval_datasets` row lock, so a concurrent case write or second POST waits and sees the result. Only this route resolves a provider; case routes make no model call.

The **snapshot** is stored at start: agent name and version, provider, model, system prompt, strategy, active skills, `dataset_version`, and for every case its diff, meta and expected ranges (copied into `eval_run_results`). The runner reads only the snapshot, never the live agent, case or skill rows, so editing an agent or case mid-run, or deleting a case afterwards, does not change a stored run.

The runner is started with `void runner.execute(...)` in `EvalService.startRun`, so the HTTP request does not wait for it.

### Per-case execution

For each result row in `position` order the runner makes one `reviewPullRequest` call with the snapshot prompt, model, strategy and skills, the case diff, the PR title (and body) as description, and the fixed `EVAL_TASK_LINE` (it contains no PR text). The call is wrapped in `withTimeout(…, 120 s)`. The result is scored, saved, and the run counters updated in one transaction.

A case that throws (provider error, invalid answer, key removed mid-run, timeout) becomes a case with status `error` and a message; the run continues. A timeout stores `timed out after 120 s`.

### Run status

```mermaid
stateDiagram-v2
  accTitle: Eval run status
  accDescr: A run is queued, becomes running when the first case starts, and ends as done, partial or failed. The reaper and the storage error path can fail a queued or running run.
  [*] --> queued: POST eval-runs
  queued --> running: first case starts
  running --> done: no case errored
  running --> partial: some errors, at least one pass or fail
  running --> failed: every case errored
  queued --> failed: restart or storage error
  running --> failed: restart or storage error
  done --> [*]
  partial --> [*]
  failed --> [*]
```

Per case: `pending` → `pass` | `fail` | `error`. A `failed` run from the case rule stores no metrics (null).

If the store itself throws, `EvalRunner.execute` catches it and calls `failRun` (message `stopped by a storage error`): the run becomes `failed` and pending results become `error`. If `failRun` also fails, the run stays queued or running until the next restart.

### Scoring without a model

[scoring.ts](../src/modules/eval/scoring.ts) is pure:

- A finding **matches** an expected range when the file is identical and the line ranges overlap, both ends inclusive.
- `must_find` case: passes when every expected range is matched by some kept finding.
- `must_not_flag` case: passes when no kept finding overlaps any of its ranges.
- Run metrics, summed over pass and fail cases only (error cases are excluded):
  - recall = matched must-find ranges / total must-find ranges
  - precision = true positives / (true positives + false positives), where a true positive is a kept finding that overlaps a `must_find` range and every other kept finding (no match, or a hit on a `must_not_flag` range) is a false positive
  - grounding pass rate = (candidates − invalid citations) / candidates, where candidates = kept + dropped by the grounding gate
- Each ratio is `null` when its denominator is 0.

### Interrupted runs

At boot [app.ts](../src/app.ts) calls `container.evals.reapInterrupted()`: every queued or running run becomes `failed` with `interrupted by server restart`, its pending results become `error`, and counters are recomputed, in one transaction. A failure here is logged as a warning and does not stop the server.

### Storage

Migration `0016_tranquil_kree.sql` adds the tables `eval_datasets` (per-agent dataset version, bumped by every case write) and `eval_run_results` (one row per case per run, unique on run and position), and extends `eval_cases` (kind, source finding, timestamps) and `eval_runs` (agent, status, snapshot, counters, metrics, error; `case_id` now nullable). It also adds unique constraints on case name per owner and on source finding per owner, and an `(agent_id, ran_at)` index on `eval_runs`.

## Verifying it: `pnpm verify:l06`

Runs five test files from `server/` ([package.json](../package.json)): `eval-scoring`, `eval-snapshot` and `eval-contract-copy` (unit), `eval-sensitivity.it` and `eval.it` (real Postgres through testcontainers). It needs no provider key and makes no model call. Without Docker the two `.it` files are skipped (`describe.skip` when `dockerAvailable()` is false) and the command still exits 0 when the rest pass.

## Limits and known gaps

1. **The timeout does not cancel the provider call.** `withTimeout` only races a timer ([resilience.ts](../src/platform/resilience.ts)). After 120 s the case is marked `error`, but the call keeps running, is billed, and its late answer is dropped.
2. **"n runs" is capped at 50.** The agent page shows `runs.length` of `GET /agents/:id/eval-runs`, which returns at most `MAX_RUN_LIST` = 50 runs.
3. **Recall moves in coarse steps** when an agent has few `must_find` ranges: with 2 expected ranges recall can only be 0, 50 % or 100 %. One case flipping changes recall by a large step, and the client's regression banner fires at a drop of 1 point or more between two runs on the same dataset version.
4. **`eval_runs.skills` is cast.** The Drizzle column is typed `{name, version}[]`, but the run stores the full skill snapshot through `as unknown as`; any other reader must cast the same way ([INSIGHTS.md](../INSIGHTS.md)).
5. **Orphan cases.** `eval_cases.owner_id` has no foreign key, so a hard-deleted agent leaves its cases behind; they are never listed and answer 404, and are never cleaned up.

## Code map

[routes.ts](../src/modules/eval/routes.ts) · [service.ts](../src/modules/eval/service.ts) · [repository.ts](../src/modules/eval/repository.ts) · [runner.ts](../src/modules/eval/runner.ts) · [scoring.ts](../src/modules/eval/scoring.ts) · [constants.ts](../src/modules/eval/constants.ts) · contracts `server/src/vendor/shared/contracts/eval.ts` (canonical; the client copy must be byte-identical, enforced by `server/test/eval-contract-copy.test.ts`).
