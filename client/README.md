# `@devdigest/web` — the studio (Next.js 15)

The DevDigest UI: import repos, browse pull requests, run and read AI reviews,
and author agents. App Router + React Server/Client components, data via
**TanStack Query** hooks over the Fastify API. (This is the starter surface plus
the Skills, Conventions, Eval, Multi-Agent Review and CI screens; later milestones
add Memory, Blast/Brief and other dashboard screens.)

- **Stack:** Next.js 15 (App Router), React 19, TanStack Query, `next-intl`
  (messages in `messages/<locale>/*.json`), `recharts`, `mermaid`,
  `react-markdown`. UI primitives are vendored under `src/vendor/ui`
  (`@devdigest/ui`) and shared Zod contracts under `src/vendor/shared`
  (`@devdigest/shared`).
- **API base:** `NEXT_PUBLIC_API_BASE` (default `http://localhost:3001`), used by
  `src/lib/api.ts`. Every data hook lives in `src/lib/hooks/*`.
- **Run:** `pnpm dev` (`:3000`). **Test:** `pnpm test` (vitest + jsdom, fetch
  mocked — no API needed). **Typecheck:** `pnpm typecheck`.

## UI route map

Routes (`src/app/**/page.tsx`) and the API surface each leans on (via
`src/lib/hooks/*` → `src/lib/api.ts`):

```mermaid
flowchart TD
  ROOT["/"] -->|"useRepos → GET /repos"| PULLS["/repos/:repoId/pulls<br/>PR list"]
  ONB["/onboarding<br/>add repo"] -->|"POST /repos"| API[("Fastify API")]
  PULLS --> PR["/pulls/:number<br/>review detail<br/>(overview · diff · findings)"]

  AGENTS["/agents"] --> AGENT["/agents/:id<br/>editor (config · skills · context · evals · ci)"]
  SKILLS["/skills<br/>skill list · pick a skill"] --> SKILL["/skills/:id<br/>config · preview · versions · stats"]
  CONV["/repos/:repoId/conventions<br/>scan · one list · accept / reject / edit · Accept as Skill"]
  SETTINGS["/settings/:section<br/>API keys · models"]
  EVAL["/eval<br/>Eval Dashboard: agents · recent runs"] --> EVALAGENT["/eval/:agentId<br/>metric cards · regression banner · trend · runs · Compare"]
  PR -. "Turn into eval case<br/>(accepted / dismissed finding)" .-> AGENT
  MA["/repos/:repoId/multi-agent<br/>opens the newest run or Configure run"] --> MACONF["/multi-agent/configure<br/>pick a PR (?pr=) and agents"]
  MA --> MARUN["/multi-agent/:runId<br/>Columns · Tabs · where agents disagree · trace"]
  MACONF -->|"run"| MARUN
  PR -->|"Run Review: agent picker"| MARUN
  AGENT -->|"ci tab: All CI runs"| CIRUNS["/ci-runs<br/>CI Runs: verdict · findings · cost · job"]

  PULLS -->|"GET /repos/:id/pulls · /repos/:id/index-state"| API
  PR -->|"GET /pulls/:id · /reviews · /pulls/:id/comments<br/>POST /pulls/:id/review · /findings/:id/(accept|dismiss)"| API
  AGENTS -->|"/agents · /agents/:id · /agents/:id/skills"| API
  SKILLS -->|"/skills · /skills/import"| API
  SKILL -->|"/skills/:id · /versions · /restore · /stats"| API
  CONV -->|"/repos/:id/conventions · /extract · /:conventionId · /skill"| API
  SETTINGS -->|"/settings · /providers"| API
  PR -->|"GET /findings/:id/eval-case-draft · POST /agents/:id/eval-cases"| API
  AGENT -->|"evals tab: /agents/:id/eval-cases · /eval-cases/:id (PUT · DELETE)<br/>/agents/:id/eval-runs (GET · POST) · GET /eval-runs/:id"| API
  AGENT -->|"ci tab: GET /agents/:id/ci-installations · /ci-runs?agent_id= · PUT /agents/:id<br/>POST /ci-runs/refresh · /agents/:id/export-ci (also /preview · /zip)"| API
  CIRUNS -->|"GET /ci-runs · POST /ci-runs/refresh"| API
  MA -->|"GET /repos/:id/multi-agent-runs"| API
  MACONF -->|"GET /repos/:id/pulls · /agents · /multi-agent/estimates<br/>POST /pulls/:id/review"| API
  MARUN -->|"GET /multi-agent-runs/:id · /runs/:id/trace<br/>POST /runs/:id/cancel · /findings/:id/(accept|dismiss)"| API
  EVAL -->|"GET /eval/dashboard"| API
  EVALAGENT -->|"GET /agents/:id/eval-cases · /agents/:id/eval-runs · /eval-runs/:id<br/>POST /agents/:id/eval-runs"| API
```

**Multi-Agent Review** (spec [`../specs/2026-12-15-multi-agent-review.md`](../specs/2026-12-15-multi-agent-review.md)):
pick agents in Run Review on the PR page or on Configure run, then compare their
findings in Columns or Tabs. Routes, URL state, polling and the picker:
[`docs/multi-agent-ui.md`](docs/multi-agent-ui.md).

**Export to CI** (spec [`../specs/2026-12-15-export-to-ci.md`](../specs/2026-12-15-export-to-ci.md)):
export an agent from the CI tab of its editor, then read its GitHub Actions runs
there and on CI Runs. The wizard, the refresh and the cache keys:
[`docs/ci-ui.md`](docs/ci-ui.md).

**Eval pipeline** (spec [`../specs/2026-12-10-eval-pipeline.md`](../specs/2026-12-10-eval-pipeline.md),
details in [`docs/eval-ui.md`](docs/eval-ui.md)):

- `/eval` — the Eval Dashboard (sidebar item "Eval Dashboard"): each agent's
  latest eval numbers and the workspace's recent runs.
- `/eval/:agentId` — one agent: RECALL / PRECISION / GROUNDING PASS RATE cards,
  a regression banner, the metric trend, the runs table with Compare, and
  Run eval. An unknown id shows "Agent not found".
- `/agents/:id?tab=evals` — the **Evals** tab of the agent editor: the agent's
  cases (edit, delete), Run eval, runs and Compare.
- **Turn into eval case** — a button on an accepted or dismissed finding in the
  PR review; it opens the case modal (draft from the finding → Save).
- Reads poll every 2 s while a run is `queued` or `running`
  (`src/lib/hooks/eval.ts`).
- Limits: the agent page's "n runs" counts at most 50 runs (the API returns the
  50 newest); recall moves in coarse steps when an agent has few `must_find`
  cases.

Cross-cutting chrome lives in `src/components/app-shell` (nav, breadcrumbs,
`g`-then-key shortcuts). Pages are thin; feature logic sits in colocated
`_components/<Name>/` folders, each with its own `*.test.tsx`.

## Testing

Component/interaction tests (`*.test.tsx`) run under vitest + jsdom with `fetch`
mocked, so they need neither the API nor a browser. The real browser journeys
(client + API + seeded DB) are covered by the deterministic agent-browser suite
in [`../e2e`](../e2e/README.md) and the `e2e-web.yml` workflow. See
[`../TESTING.md`](../TESTING.md).
