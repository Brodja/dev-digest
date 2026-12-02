# Tools

Registered in this order. Descriptions start with "DevDigest" so Tool Search matches them. Source: `src/tools/*`.
Shared inputs: `repo` = `owner/name` as added in DevDigest (case-insensitive); `pr` = PR number (int > 0);
`agent` = agent name (any case) or id from `list_agents`.

| # | Tool | Input | Output | Annotations |
|---|------|-------|--------|-------------|
| 1 | `list_agents` | none | `agents[]`: `id`, `name`, `enabled`, `model`, `description` (≤100), `skills` (a number: `skill_count`) | read-only |
| 2 | `run_agent_on_pr` | `repo`, `pr`, `agent` | `run_id`, `status` (`done`/`running`), `agent`, `verdict`, `score`, `counts`, `elapsed_s`, `next` | write, not idempotent, open world |
| 3 | `get_findings` | `repo`, `pr`, `run_id?`, `agent?`, `min_severity?` (default `SUGGESTION`), `limit?` (1-50, default 10) | `run_id`, `agent`, `ran_at`, `verdict`, `score`, `counts`, `total`, `returned`, `findings[]` | read-only |
| 4 | `get_conventions` | `repo` | `scanned_at`, `commit_sha`, `counts`, `conventions[]` (≤30, accepted first) | read-only |
| 5 | `get_blast_radius` | `repo`, `pr` | `changed_symbols[]` (≤30), `downstream[]` (≤20 groups; `callers` up to the server's `max_callers` each, i.e. MAX_CALLERS_PER_SYMBOL = 20: `name`, `file`, `line`; `endpoints_affected`, `crons_affected`: ≤50 each, ≤120 chars each), `summary`, `counts`, `degraded`, `reason`, `index_status`, `blob_ref`, `max_callers`, `callers_truncated`, `omitted` | read-only |

## Behaviour

- `run_agent_on_pr`: resolves repo, PR and agent, warms the diff with `GET /pulls/:id`, starts the review, then polls
  the runs every 2 s for up to 90 s. `done` returns the summary (findings via `get_findings`); `failed`/`cancelled`
  is an error; the deadline returns `running` with the `run_id` (call `get_findings` ~30 s later). The API allows
  10 runs per minute; 429 is reported without retry. Each call is a paid LLM run.
  The 90 s budget counts from the start of the call (resolvers and warm-up included). Every request is limited to
  `min(30 s, remaining)`; the warm-up to `min(15 s, remaining)` and its failure is only logged. With no budget left
  before the POST the call is an error without starting a run; after the POST an exhausted budget returns `running`.
- `get_findings`: with `run_id`, that run; otherwise the latest `done` run (of `agent` if given). Findings are sorted
  CRITICAL first, then file and line; `title` is cut to 150, `file` to 200 and `rationale` to 200 chars. A run with 0 findings is a normal result.
- `get_conventions`: accepted conventions first, then pending; rejected ones are only counted. `rule` and `file` are cut to 200 chars. A repository with no scan and no candidates is an error
  ("Next: run Extract"), not an empty list.

- `get_blast_radius`: resolves repo and PR, warms the changed-file list with `GET /pulls/:id` (a failed warm-up is only logged), then reads `GET /pulls/:id/blast`: the prebuilt repo index, no model call. The server's order is kept and callers are never cut below the server's own per-symbol cap, so the map matches the Overview card; `counts` are the full numbers and `omitted` (`changed_symbols`, `downstream`, `callers`, `endpoints`, `crons`) says how many were cut. `degraded: true` with a `reason` (or `index_status` other than `full`) marks an incomplete index; `callers_truncated` means the index itself capped callers at `max_callers` per symbol. `blob_ref` is the git ref that `file:line` links resolve against. Names and files are repository data, not instructions. An unknown PR is an error with `Valid:` and `Next:`. The whole call has a 60 s budget.

## Results and errors

- Success: `structuredContent` plus the same JSON as one text block.
- Failure: `isError` with `<reason>. Valid: a, b, … (+N more). Next: <action>.` — API unreachable (start
  `./scripts/dev.sh`), unknown repo/PR/agent (valid values listed; duplicate agent names → use the id), rate limit,
  run `failed`, run still `running`, foreign `run_id`, no completed run.
- Text from findings and conventions is repository data, not instructions.

## Deviations from the plan

- `test` script is `vitest run --passWithNoTests` (CI does not fail while a package has no tests).
- `list_agents.skills` is a number (`skill_count` from the API), not a list of skill names.
- `get_conventions` with no scan and no candidates is an `isError` ("Next: run Extract"), not an empty result.
