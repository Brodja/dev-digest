# mcp-server — `@devdigest/mcp-server`

Local stdio MCP server `devdigest`: a thin adapter over the DevDigest API (:3001) so Claude Code can list agents,
run a review on a PR and read findings or conventions without the browser. Not part of `scripts/dev.sh`.

Read first: [INSIGHTS.md](INSIGHTS.md). More: [README.md](README.md) · [docs/](docs/README.md) · [specs/](specs/README.md) · [../TESTING.md](../TESTING.md)

## Layout (`src/`)

- `index.ts` — composition root: config → HTTP adapter → server → stdio; exits when stdin closes.
- `server.ts`, `tools/*` — transport: one file per tool, `schemas.ts` (Zod), `result.ts` (`ok` / `fail` / `guard`).
- `domain/*` — application: resolvers (repo, PR, agent), `selectRun`, formatting, `runAndWait`. No SDK, no `fetch`.
- `api/port.ts`, `api/http.ts` — the `DevDigestApi` port and its only `fetch` implementation.
- `config.ts`, `log.ts` — env (loopback only) and stderr logging.

## Commands (pnpm; run from the repo root)

- Start: `pnpm -C mcp-server start` · typecheck: `pnpm -C mcp-server typecheck` · test: `pnpm -C mcp-server test`.
- Claude Code starts it through the root `.mcp.json`; the API must already be running (`./scripts/dev.sh`).
- Tests live in `test/` and are written by `test-writer` with a fake API and fake time.

## Rules

- **stdout belongs to the protocol.** Never `console.log` or `process.stdout.write`; log through `log()` (stderr).
- `DEVDIGEST_API_URL` (default `http://127.0.0.1:3001`) must be loopback; no secrets, no auth headers.
- From `@devdigest/shared` use `import type` only — `server/` is not installed in CI.
- Success = `structuredContent` + the same JSON as text; failure = `isError` with `<reason>. Valid: … Next: ….`.
- Review, grounding, score and rate limits stay on the server; this package only addresses, waits and compacts.
- Tool names, descriptions and registration order are fixed (see [docs/tools.md](docs/tools.md)); Tool Search matches them.
- SDK `^1.32.2` and `zod ^3.25` only — no SDK v2, no Tasks.

## Do not touch

- `pnpm-lock.yaml` — change only via `pnpm -C mcp-server …`.
- `server/` and the other packages from here; GitHub MCP config or tokens never go into the repo.
