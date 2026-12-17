# agent-runner — `@devdigest/agent-runner`

CI runner: a CLI that runs every DevDigest agent of the repo on a PR inside the **target repo's own GitHub Actions** — outside our
server, its DI graph and its Postgres. `ncc` bundles `src/index.ts` into `dist/`; the export to CI (server `ci` module)
ships it to the target repo as `.devdigest/runner/`.

Read first: [INSIGHTS.md](INSIGHTS.md). More: [README.md](README.md) (env vars, exit codes) ·
[../reviewer-core/README.md](../reviewer-core/README.md) (the pipeline it calls) · [../TESTING.md](../TESTING.md)

## Layout (`src/`)

- `index.ts` — CLI entry: wires real fs, `fetch` and `OpenRouterProvider` into `runCi`, maps the result to the exit code.
- `run.ts` — `runCi`, the only orchestrator: PR context + manifest list → diff, once → per agent (manifest → skills → review → item, each in its own `try`) → result file once → post per agent.
- `manifest.ts`, `skills.ts` — list every `.devdigest/agents/*.yaml` by file name (the slug is the name without extension; each validated with `AgentManifest`) and `.devdigest/skills/*.md`.
- `context.ts`, `diff.ts`, `github.ts` — PR context from the CI env, diff parser, GitHub REST over `fetch` (no octokit).
- `artifact.ts` — one item of `devdigest-result.json` (`CiResultItem`; the file is an array, `[]` means skipped). `redact.ts` — removes secret values from error texts.

## Commands (pnpm; run from the repo root)

- `pnpm -C agent-runner typecheck` · `pnpm -C agent-runner test` · `pnpm -C agent-runner build` (→ `dist/`, git-ignored).
- All three compile `reviewer-core/src`, so they need `reviewer-core/node_modules` (`npm ci` there first), but not
  `server/node_modules`.
- CI: `.github/workflows/agent-runner.yml` — the same three, then a smoke run of the bundle without `.devdigest`,
  which must exit 1 and print `FAILED`.
- Tests are hermetic and sit next to the code: stub LLM, fixture diff, injected `fetch`.

## Invariants — keep them

- Reuse reviewer-core's `reviewPullRequest`; never hand-roll prompt assembly, `wrapUntrusted` or grounding here. A run
  where grounding drops every finding is a valid zero-finding APPROVE, not an error.
- The posted event and the exit code come from `toReviewPayload` / `gateTriggered` and the manifest's `ci_fail_on`,
  never from the model's own verdict.
- Skills go to the engine with `trusted: false`: the job checks out the base branch, so a PR cannot change them, but the manifest does not say where a skill came from.
- One agent that fails (manifest, skill, model, empty `OPENROUTER_API_KEY`) gets a `failed` item with null counts and no finding or error text; the others still review and post, and the job exits 1 after the file is written. No PR context or no manifest → `FAILED`, exit 1, no file (never `[]`).
- A PR that changes `.devdigest/` or `.github/workflows/` gets the warning as the first line of every posted body; if nothing else changed, no model call and every agent gets `comment`.
- If reviewer-core would have to change or be bypassed to make the runner work, that is a spec discussion, not a workaround.

## Secrets

- `OPENROUTER_API_KEY` and `GITHUB_TOKEN` are read straight from `process.env`. This is correct here: CI has no other
  channel, and the server's `SecretsProvider` rule covers `server/` only. Don't add a `SecretsProvider`.
- Never log them or let them reach `devdigest-result.json`, a posted comment or an error. Error text from outside
  (`fetch`, GitHub, the LLM SDK) goes through `redactSecrets`; log the message, never the error object (its `cause` can hold the key).

## Do not touch without reading

- `src/index.ts` — its changes reach every target repo that installs the bundle.
- `tsconfig.json` aliases must point at raw source (`../reviewer-core/src`, `../server/src/vendor/shared`);
  `vitest.config.ts` repeats them, because Vite does not read tsconfig paths. The `zod` aliases keep the contracts
  off `server/node_modules`.
- `pnpm-lock.yaml` — change only via `pnpm -C agent-runner …`.
