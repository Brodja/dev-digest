# mcp-server — insights

Entry format: `YYYY-MM-DD · category · insight · file:line`

- 2026-12-01 · fix · Copying the `zod` / `zod/*` path mapping from reviewer-core/tsconfig.json:21-26 breaks the SDK types (tsc OOM exit 134, "ZodNumber not assignable to AnySchema"); map only `zod` to `./node_modules/zod/index.d.cts` · mcp-server/tsconfig.json:32-34
- 2026-12-01 · oddity · The SDK stdio transport does not end the process when stdin closes; explicit `process.stdin` `end`/`close` handlers are needed or the server hangs after the client leaves · mcp-server/src/index.ts:17-19
- 2026-12-01 · dependency · `runAndWait` must call `GET /pulls/:id` before `POST /pulls/:id/review`, otherwise a fresh PR is reviewed on an empty diff (see server/INSIGHTS.md 2026-11-26) · mcp-server/src/domain/run-review.ts:41-42
- 2026-12-01 · oddity · On this machine bare `node` fails in the Bash tool (fnm env) and `cd` breaks fnm; run from the repo root as `pnpm -C mcp-server exec node …` · mcp-server/package.json:6-8
- 2026-12-01 · dependency · MCP Inspector 2.14.0+ requires Node ^22.23.4; `@modelcontextprotocol/inspector@2.13.0` runs on Node 22.22.2 (`--cli … --method tools/list` listed 5 tools, exit 0) · mcp-server/docs/token-audit.md:35-36
- 2026-12-01 · dependency · SDK v1 Client.callTool validates structuredContent against outputSchema only for tools whose validators it cached in listTools — a test that calls callTool without a prior listTools proves nothing about A5 output validation; call listTools first (limits-budget-schema.test.ts does) · mcp-server/test/limits-budget-schema.test.ts:184
- 2026-12-01 · dependency · Claude Code silently skips the project devdigest server when the approval dialog was declined once: it writes disabledMcpjsonServers ["devdigest"] to .claude/settings.local.json (git-ignored) and /mcp then does not list the server at all — remove that entry (or claude mcp reset-project-choices) and restart · .mcp.json:3
- 2026-12-01 · oddity · Windows PowerShell 5.1 drops the bare -- in 'claude mcp add NAME ... -- docker run ...', so the server command is parsed as claude flags — use 'claude --% mcp add ...' (stop-parsing token) · mcp-server/docs/token-audit.md:57
