# Multi-agent review (server)

A multi-agent review runs several reviewer agents on one pull request at once and lets the reader compare their answers. The launch reuses the normal review pipeline; the new part is a parent row that ties the runs together and a read API that lines the results up and groups findings by file and lines. Grouping never calls a model.

The client side is in [multi-agent-ui.md](../../client/docs/multi-agent-ui.md). Requirements, data shapes and reasons are in the spec: [specs/2026-12-15-multi-agent-review.md](../../specs/2026-12-15-multi-agent-review.md).

## Launch

`POST /pulls/:id/review` with `{ "agentIds": [...] }` (module `reviews`, [routes.ts](../src/modules/reviews/routes.ts)). The body is checked by `RunRequest` in `contracts/platform.ts`.

- **Agents.** Disabled agents are allowed. An id repeated in the list counts once, compared case-insensitively. The order of the list is the column order.
- **Errors.** An unknown agent id, or one of another workspace, is 404 and nothing is written. An empty list, a non-uuid id, or `agentIds` together with `agentId` or `all` is 422. A body with none of the three fields is 400 `invalid_run_request`. An unknown pull request is 404. The route is limited to 10 calls a minute.
- **Created at once.** In one transaction: one `multi_agent_runs` row and one `agent_runs` row per agent, status `running`, with `multi_agent_position` set to the column order.
- **Answer.** The response carries `multi_agent_run_id` and the `run_id` of each agent, and comes back before any review ends. The reviews run in the background.
- **Other launches.** `agentId` and `all` work as before and create no multi-agent run, so the response has no `multi_agent_run_id`.

## Running

Code: `ReviewRunExecutor.executeRuns` in [run-executor.ts](../src/modules/reviews/run-executor.ts).

```mermaid
sequenceDiagram
  accTitle: Background execution of a launch
  accDescr: The diff and the PR intent are prepared once, then every agent runs at the same time. Each agent stores its own result.
  participant X as executeRuns
  participant D as Diff and intent
  participant A as Agent 1..n
  participant R as Run rows
  X->>D: load the diff once
  X->>D: get or compute the intent once
  par every agent at once
    X->>A: runJob (own try/catch)
    A->>R: finish run, review, findings in one transaction
  end
```

- **Once per launch:** the diff and the PR intent. All agents read the same copies.
- **At once:** every job starts together, with no limit on their number. This is also true for `all`.
- **Isolated:** a job catches its own error, so one failure or cancel does not stop the others. If the diff cannot be loaded, every run of the launch fails with that message.
- **GitHub fallback.** Only a launch with `agentIds` uses `loadLaunchDiff` ([diff-loader.ts](../src/modules/reviews/diff-loader.ts)). When neither `git diff` nor the stored files give a changed file, it fetches the PR's files and description from GitHub, stores them and reads them back. Still no file: the launch fails with "the PR has no changed files". Other launches use `loadDiff` without the fallback.

## Cancel

`POST /runs/:id/cancel` takes one agent run (one column), not the whole launch.

- **The row decides.** `cancelRunIfRunning` and `finishAgentRun` update the run only while its status is `running` ([run.repo.ts](../src/modules/reviews/repository/run.repo.ts)). `finishAgentRun` does this first, inside the transaction that stores the run, the review and the findings. After a cancel the update matches nothing, so nothing else is stored and the late model answer is dropped.
- **The flag stays.** `RunBus.cancel` adds the run id to a set, and `complete` does not clear it ([sse.ts](../src/platform/sse.ts)). `cancelRun` calls `complete` right after `cancel`; clearing the flag there would make the runner miss it and still pay for a model call. The set grows until restart on purpose.
- **Trace.** The trace of a cancelled run is saved when the runner stops, at its next checkpoint or when the dropped answer arrives, not at the moment of the click. A run orphaned by a restart is marked `failed` at boot and has no trace.
- **Error text.** The cancel route sets only the status, so a cancelled column normally has no `error` text.

## Grouping

Code: `groupFindings` in [helpers.ts](../src/modules/multi-agent/helpers.ts). It runs on every read of `GET /multi-agent-runs/:id`. It calls no model and stores nothing; accepted or dismissed state changes no result.

- Only `done` agents count. A failed, cancelled or running column has no findings in a group and no take.
- A group is a chain of findings in one file whose line ranges overlap, both ends included.
- Each group has one **take** per `done` agent: the highest severity of that agent's findings in the group, or `ignored` when it has none, plus the ids of those findings.
- `conflict` is true when the takes are not all the same, `ignored` included.

Known limits (spec labels):

| Label | Limit |
|-------|-------|
| L-1 | Chains: lines 10-12, 12-20 and 18-25 form one group although the first and last do not touch |
| L-2 | A finding on a whole file joins every finding of that file into one group |
| L-3 | No tolerance for neighbour lines: 27 and 28 are two groups |
| L-4 | Content is not compared: two different problems on overlapping lines are one group |

Totals use `done` columns only: `total_duration_ms` is the longest duration (the agents ran in parallel); `total_cost_usd` is the sum, or null when no column is done or one done column has no price.

## Routes

Reads are in [routes.ts](../src/modules/multi-agent/routes.ts); all are workspace-scoped. Contracts: `contracts/observability.ts`.

| Method and path | Success | Purpose and notable errors |
|-----------------|---------|----------------------------|
| `POST /pulls/:id/review` | 200 | Launch; see above |
| `GET /multi-agent-runs/:id` | 200 `MultiAgentRun` | Columns in launch order, totals, groups. 404 when the run is unknown, of another workspace, or has no agent run left (a non-uuid id is 422) |
| `GET /repos/:id/multi-agent-runs` | 200 `MultiAgentRunList` | The repository's newest runs, at most 20, newest first, with the agent count. 404 for an unknown repo |
| `GET /multi-agent/estimates` | 200 `AgentEstimates` | Per agent of the workspace: number of `done` runs, mean duration, mean cost. An agent with no done run has `runs: 0` and null means; a null duration or cost is skipped in the mean |

The estimate averages every `done` run of the agent on any pull request, not only multi-agent runs.

## Code map

| Path | Role |
|------|------|
| `src/modules/multi-agent/` | Read routes, `MultiAgentService`, pure helpers (columns, totals, groups) |
| `src/modules/reviews/` | Launch (`service.ts`), background run (`run-executor.ts`), diff loading, cancel |
| `src/modules/reviews/repository/multi-agent.repo.ts` | Create the parent and runs, read a run, list, averages |
| `src/db/schema/runs.ts` | `multi_agent_runs`; `agent_runs.multi_agent_run_id` and `multi_agent_position` |
