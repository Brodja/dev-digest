# DevDigest MCP server

`@devdigest/mcp-server` is a local stdio [MCP](https://modelcontextprotocol.io) server named `devdigest`. It is a thin
adapter over the DevDigest API: Claude Code can list reviewer agents, run one on a GitHub PR, and read findings and
repository conventions without the browser. Reviews, grounding and scores stay on the API.

## Run

1. Start the API: `./scripts/dev.sh` (the MCP server does not start with it).
2. Open Claude Code in the repo root. The root `.mcp.json` launches the server:
   `node mcp-server/node_modules/tsx/dist/cli.mjs mcp-server/src/index.ts` (`timeout` 120000 ms).
3. Standalone: `pnpm -C mcp-server start` (waits on stdin; closing stdin exits).

First time: `pnpm -C mcp-server install`.

| Env | Default | Notes |
|-----|---------|-------|
| `DEVDIGEST_API_URL` | `http://127.0.0.1:3001` | loopback only (`localhost`, `127.0.0.1`, `[::1]`); use `127.0.0.1` on Windows |

## Tools

`list_agents` · `run_agent_on_pr` · `get_findings` · `get_conventions` · `get_blast_radius` (changed symbols, callers, endpoints and crons from the prebuilt repo index).
Details: [docs/tools.md](docs/tools.md).

## Try it

- List the tools without Claude Code (Node `>=22.19`):
  `npx -y @modelcontextprotocol/inspector@2.13.0 --cli node mcp-server/node_modules/tsx/dist/cli.mjs mcp-server/src/index.ts --method tools/list`
- In Claude Code, with the API running and the repo added in DevDigest:
  - "List the DevDigest reviewer agents."
  - "Run the Security Reviewer on PR 3 of `<owner/name>` and show the CRITICAL findings."
  - "What conventions does DevDigest have for `<owner/name>`?"
- An unknown repo, PR or agent returns a hint with the valid values.

## Checks

`pnpm -C mcp-server typecheck` · `pnpm -C mcp-server test` · CI: `.github/workflows/mcp-server.yml`.
Token cost of the server and the optional GitHub MCP: [docs/token-audit.md](docs/token-audit.md).
