# Testing & CI strategy

DevDigest is six independent packages (no workspace), so testing is organised
as **one suite per package**, each with its own CI workflow, runner, and path
filter. A package's suite runs only when that package (or a package it depends
on at type-check time) changes.

## Philosophy — typological, not exhaustive

We do **not** chase line coverage. Each suite covers the *kinds* of things that
can break in that layer — one happy path plus the edge that actually matters per
workflow — and deliberately skips the rest. Concretely:

- **Test behaviour at the seams**, not implementation details. Routes, adapters,
  contracts, the review pipeline, the rendered component.
- **Mock the outside world.** LLMs, GitHub, and git are stubbed via
  `server/src/adapters/mocks.ts` so unit tests are hermetic and key-free.
- **One real integration per data-backed workflow**, against a real Postgres —
  not a mock DB — because the bugs there live in SQL, migrations, and wiring.
- **A few end-to-end browser flows** over the *main* user journeys, on seeded
  data, with no LLM in the loop.

If a test wouldn't catch a class of regression we care about, we don't write it.

## Suite map

| Suite | Package | Kind | Runner | Workflow | Docker? |
|-------|---------|------|--------|----------|---------|
| client | `client/` | component / unit (jsdom) | vitest | `client.yml` | no |
| server-unit | `server/` | unit (hermetic) | vitest | `server-unit.yml` | no |
| server-integration | `server/` | integration (real Postgres) | vitest | `server-integration.yml` | **yes** |
| reviewer-core | `reviewer-core/` | unit (engine) | vitest | `reviewer-core.yml` | no |
| mcp-server | `mcp-server/` | unit (MCP tools, fake API) | vitest | `mcp-server.yml` | no |
| agent-runner | `agent-runner/` | unit (CI runner, stub LLM + fixture diff) + bundle smoke | vitest | `agent-runner.yml` | no |
| e2e web | `e2e/` | browser e2e (deterministic) | agent-browser + `run.ts` | `e2e-web.yml` | yes (stack) |

## What each suite covers

**client** — components render and react to interaction (React Testing Library
+ jsdom). `fetch` is mocked; no API, DB, or browser. Covers the PR-review
surface (list, diff, findings, run controls), the agent editor and the eval
screens (case modal, Evals tab, runs table, Compare, `/eval`, `/eval/:agentId`).

**server-unit** — the DB-free majority: adapters, prompt assembly, grounding,
repo-intel ranking & indexing, pricing, route smoke. The `typecheck` job also
runs on Windows, which doubles as the `@ast-grep/napi` prebuilt gate (install
fails there if the win32 prebuilt is missing).

**server-integration** — the `*.it.test.ts` files. Each starts a real Postgres
(pgvector) via testcontainers, builds the Fastify app, migrates + seeds, and
drives routes end-to-end: reviews + run lifecycle (incl. grounding), agents CRUD,
repo-intel symbol clamping, pulls comments, settings models, eval cases and eval
runs. They self-skip when Docker is unavailable.

**Eval pipeline check (`pnpm verify:l06`)** — a named slice of the server suites
that checks the eval pipeline with no model (spec
[`specs/2026-12-10-eval-pipeline.md`](specs/2026-12-10-eval-pipeline.md), AC-49,
AC-50, NFR-7):

| File | Lane | Checks |
|------|------|--------|
| `test/eval-scoring.test.ts` | unit | matching (same file + overlapping range), recall, precision, grounding pass rate, `error` cases left out |
| `test/eval-snapshot.test.ts` | unit | the runner works only from the snapshot taken at run start: one engine call per case, PR text only inside untrusted blocks, a provider error or a 120 s timeout fails that case only |
| `test/eval-contract-copy.test.ts` | unit | server and client `contracts/eval.ts` are byte-identical |
| `test/eval-sensitivity.it.test.ts` | integration | sensitivity with a stub model (below) |
| `test/eval.it.test.ts` | integration | migrations apply to an empty DB, the eval routes answer, a run with no key → `409 eval_model_unconfigured` |

It runs under the hermetic setup with no provider key and makes no model call.
Without Docker the two `.it` files are reported as skipped and the command exits
0 when the three unit files pass — so a green run without Docker has not checked
the database or the sensitivity test.

The **sensitivity test** proves the metrics react to the prompt. A scripted
`StubLLM` (`test/helpers/eval-stub.ts`) answers by the system prompt: the
baseline prompt cites the expected range; a "changed" prompt adds a grounded
finding outside it; a "bad" prompt cites only that outside line. Three runs on
the same two-case dataset then give recall/precision 1/1, 1/0.5 and 0/0: precision
drops for the changed prompt, recall for the bad one, and all three runs share
one `dataset_version` and record the prompt each started with.

**reviewer-core** — the pure engine: `toReview` selection, prompt construction,
and a `run` with a stubbed model → grounded findings. No DB / GitHub / FS.

**e2e web** — see `e2e/README.md`. Deterministic agent-browser flows over the
main journeys (boot → PR list → PR detail; agents) against a real seeded stack.
No `chat`, no model key.

## Running locally

```sh
# per package
cd client        && pnpm test           # + pnpm typecheck
cd reviewer-core && npm test
pnpm -C mcp-server test                # + pnpm -C mcp-server typecheck
pnpm -C agent-runner test              # + typecheck, build (needs reviewer-core/node_modules)

# server — the unit/integration split (see note below)
cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'   # unit, no Docker
cd server && pnpm exec vitest run .it.test                      # integration, needs Docker
cd server && pnpm test                                          # both
cd server && pnpm verify:l06                                    # eval pipeline check (.it files skip without Docker)

# browser e2e (needs the full stack + agent-browser CLI)
./scripts/dev.sh
npm i -g agent-browser && agent-browser install
cd e2e && npm install && npm test
```

## Conventions

- **Integration tests end in `*.it.test.ts`.** The unit lane excludes that glob
  (`vitest run --exclude '**/*.it.test.ts'`); the integration lane selects only
  it (`vitest run .it.test`). A DB-backed test that imports `test/helpers/pg.ts`
  must use the `.it.test.ts` suffix.
- **`server/package.json` is `skip-worktree`** (a local variant diverges from the
  committed file). CI therefore invokes the split with
  `pnpm exec vitest run …` rather than relying on committed `test:unit` /
  `test:integration` scripts.
- **Hermetic by default.** Reach for `src/adapters/mocks.ts` (MockLLMProvider,
  MockGitClient) rather than real network/keys.
- **E2E specs are deterministic batch JSON** (`e2e/specs/*.flow.json`) using
  only `--url` / `--text` / `find` locators — never the AI `chat` command.
- **CI is path-filtered per package.** Cross-package source aliases are encoded
  in each workflow's `paths:` (e.g. `reviewer-core/**` triggers `server-unit`
  because the server type-checks against `../reviewer-core/src`).
- **`server/clones/**` is runtime data** (git-ignored) and never collected by
  any suite.
