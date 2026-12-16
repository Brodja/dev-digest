# @devdigest/agent-runner

The **DevDigest CI runner** — a standalone CLI that runs a DevDigest review agent
inside a *target repository's own CI* (GitHub Actions), entirely outside this
repo's server, its DI graph, and its Postgres instance.

`src/index.ts` is `ncc`-bundled into `dist/`, embedded as `.devdigest/runner/` in
the exported `devdigest/ci` PR, and executed by the target repo's workflow as
`node .devdigest/runner/index.js`. The bundle is ESM: ship `dist/package.json`
(`{"type":"module"}`) next to `index.js`, or Node fails to load it in a repo whose
own `package.json` says `"type": "commonjs"`.

## What it does

1. **Lists** every manifest `.devdigest/agents/*.yaml` by file name, and for each agent
   **loads + validates** it and its skill bodies `.devdigest/skills/*.md` from the target
   repo's working tree (validated against `AgentManifest` before use).
2. **Resolves the PR context** (owner / repo / number / title / body / fork flag)
   from CI env vars + the `pull_request` event payload.
3. **Fetches the PR diff** via the GitHub REST API (native `fetch`, no octokit)
   and strips DevDigest's own exported files (`.devdigest/**`, the generated
   workflow) before parsing. A PR that touches them gets a warning on top of every post;
   with no other file left, no model call is made.
4. **Runs the exact same `reviewer-core` pipeline** a local studio review uses —
   `assemblePrompt` / `wrapUntrusted` / `completeStructured` / mandatory
   `groundFindings` gate — via `reviewPullRequest`, with an injected
   `OpenRouterProvider`.
5. **Computes a deterministic verdict** from the *grounded* findings + the
   manifest's `ci_fail_on` (`countBlockers` / `gateTriggered`), never from the
   model's self-reported verdict.
6. **Writes `devdigest-result.json`** once (an array of `CiResultItem`, one per agent) —
   the artifact the studio ingests — then **posts** one result per agent (`github_review` |
   `pr_comment` | `none`) and **exits non-zero** when an item is `failed`, a post was
   rejected, or the gate triggered `REQUEST_CHANGES` for any agent.

All orchestration lives in `src/run.ts` (`runCi`), which takes every side effect
(fs, `fetch`, LLM provider, clock, diff retrieval) as an injectable dependency so
it can be unit-tested hermetically. `src/index.ts` only wires those to the real
world and maps the result onto `process.exitCode`.

## Requirements — sibling source packages

This package is **not fully self-contained on its own**. It consumes
`reviewer-core` and the shared Zod contracts **as raw TypeScript source** via
`tsconfig.json` path aliases (exactly like the server does — this is intended,
not a workaround; `reviewer-core` emits no JS). To typecheck, test, or build the
runner, these folders **must exist as siblings** in the expected layout:

```
<repo-root>/
├── agent-runner/                      # this package
│   └── tsconfig.json                  # declares the aliases below
├── reviewer-core/
│   └── src/index.ts                   # → @devdigest/reviewer-core
└── server/
    └── src/vendor/shared/
        └── index.ts                   # → @devdigest/shared
```

Path aliases declared in `agent-runner/tsconfig.json`:

| Alias | Resolves to |
|-------|-------------|
| `@devdigest/reviewer-core` | `../reviewer-core/src/index.ts` |
| `@devdigest/reviewer-core/*` | `../reviewer-core/src/*` |
| `@devdigest/shared` | `../server/src/vendor/shared/index.ts` |
| `@devdigest/shared/*` | `../server/src/vendor/shared/*` |
| `zod`, `zod/*` | `./node_modules/zod` — the contracts import it, and `server/` need not be installed |

If you lift this module onto a fresh branch or repo, bring `reviewer-core/` and
`server/src/vendor/shared/` along (or re-point the aliases). `pnpm build` (`ncc`)
inlines both packages plus their transitive deps into `dist/index.js`, so the
**shipped bundle** has zero runtime imports from `node_modules/@devdigest/*` — the
sibling requirement is a **build/dev-time** requirement only.

## Commands

```bash
pnpm install        # install deps (yaml, zod + dev tooling)
pnpm typecheck      # tsc --noEmit -p tsconfig.json
pnpm test           # vitest run (hermetic; LLM stubbed, no network)
pnpm build          # ncc build src/index.ts -o dist  →  dist/index.js
```

`dist/` and `node_modules/` are git-ignored — `dist/index.js` is a generated
artifact, regenerate it with `pnpm build`.

## Runtime environment (set by the target repo's workflow)

The runner reads these directly from `process.env`. This is the **correct and
only** channel for secrets here: the bundle runs in someone else's CI, where
there is no `SecretsProvider` / DI graph to inject from (see `AGENTS.md`).

| Variable | Required | Purpose |
|----------|----------|---------|
| `OPENROUTER_API_KEY` | yes | LLM credential → `OpenRouterProvider`; empty → no model call, every review `failed`, the log names it |
| `GITHUB_TOKEN` | when `post_as` ≠ `none` | fetch the diff + post the review/comment |
| `GITHUB_REPOSITORY` | yes | `owner/name` of the target repo |
| `PR_NUMBER` | yes¹ | PR to review |
| `GITHUB_EVENT_PATH` | auto (GHA) | `pull_request` event payload (title/body/fork) |
| `DEVDIGEST_DIR` | no | override the `.devdigest` dir (default: `cwd/.devdigest`) |
| `DEVDIGEST_RESULT_PATH` | no | override artifact path (default: `cwd/devdigest-result.json`) |
| `DEVDIGEST_POST_AS` | no | `github_review` (default) \| `pr_comment` \| `none` |

¹ Falls back to `pull_request.number` from the event payload if `PR_NUMBER` is unset.

Secrets are never logged and never written to `devdigest-result.json` or any
posted comment; error texts pass through `src/redact.ts` before they are logged.

## Exit codes

- `0` — review completed; the deterministic gate did **not** request changes.
- `1` — the gate triggered `REQUEST_CHANGES` for any agent, an item is `failed`
  (invalid manifest, missing skill file, model error, empty key, unreadable diff), or a
  post was rejected. A failed agent never stops the others; the result file is written
  before the first post, and a failed item holds no finding text and no error text.
- `1` with `FAILED` and **no file** — no PR context or no manifest (never `[]`, which
  means "skipped").

## Invariants (do not break)

Because this package embeds `reviewer-core`'s pipeline into an artifact that
leaves this repo, it must preserve every reviewer-core invariant:

- The `groundFindings()` gate is mandatory — never skip or make it conditional.
  An all-dropped result is a valid zero-finding APPROVE, not an error.
- `wrapUntrusted()` + `INJECTION_GUARD` must wrap the diff and PR body before they
  reach the prompt — reuse `assemblePrompt`; never hand-roll it.
- The posted verdict and exit code come from the **deterministic** gate against
  the manifest's `ci_fail_on`, never the model's self-reported verdict.

See `AGENTS.md` for the full rationale and `INSIGHTS.md` for gotchas.
