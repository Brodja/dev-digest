# agent-runner — `@devdigest/agent-runner`

CI runner: a CLI that runs one DevDigest agent on a PR inside the **target repo's own GitHub Actions** — outside our
server, its DI graph and its Postgres. `ncc` bundles `src/index.ts` into `dist/`; the export to CI (server `ci` module,
not in this repo yet) ships it to the target repo as `.devdigest/runner/`.

Read first: [INSIGHTS.md](INSIGHTS.md). More: [README.md](README.md) (env vars, exit codes) ·
[../reviewer-core/README.md](../reviewer-core/README.md) (the pipeline it calls) · [../TESTING.md](../TESTING.md)

## Layout (`src/`)

- `index.ts` — CLI entry: wires real fs, `fetch` and `OpenRouterProvider` into `runCi`, maps the result to the exit code.
- `run.ts` — `runCi`, the only orchestrator: manifest → skills → PR context → diff → review → artifact → post.
- `manifest.ts`, `skills.ts` — read `.devdigest/agents/<slug>.yaml` (validated with `AgentManifest`) and `.devdigest/skills/*.md`.
- `context.ts`, `diff.ts`, `github.ts` — PR context from the CI env, diff parser, GitHub REST over `fetch` (no octokit).
- `artifact.ts` — `devdigest-result.json` (`CiResultArtifact`). `redact.ts` — removes secret values from error texts.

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
- Skills go to the engine with `trusted: false`: the PR author can edit the files in the checked-out tree.
- Any failure before a grounded review exists → exit 1, nothing posted, no artifact, no synthetic review.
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
