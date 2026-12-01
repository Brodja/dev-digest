# Token audit

How much context the `devdigest` MCP server costs, and how to add the GitHub MCP for PR lists and diffs
(DevDigest has no "list PRs" tool: use git, `gh` or GitHub MCP).

## Measure

1. In Claude Code, run `/context` before and after enabling the server (`/mcp` shows its state). Note the MCP tools row.
2. Tool Search defers tool schemas: with it on, only names are loaded until a tool is needed. Don't change
   `ENABLE_TOOL_SEARCH` or `alwaysLoad` for this lab.
3. Repeat in the states you compare (server off, devdigest only, devdigest + GitHub MCP, …) and record the numbers below.

## Results (2026-12-01)

Claude Code 2.1.333, Opus 5.5, 1M context window. States 1–4 ran with `ENABLE_TOOL_SEARCH=false` to see the full
schema cost; states 5–6 use the default (Tool Search on). Numbers are `/context` rows in tokens.

| # | State | Total | MCP tools | MCP instructions | System tools |
|---|-------|-------|-----------|------------------|--------------|
| 1 | No MCP (`claude --strict-mcp-config`) | 79.3k | 0 | 0 | 62.7k |
| 2 | devdigest only (`--strict-mcp-config --mcp-config .mcp.json`) | 80.6k | 1.1k | 130 | 62.7k |
| 3 | devdigest + full GitHub MCP (47 tools) + claude.ai connectors (53) | 149.3k | 64.7k | 2.7k | 63.5k |
| 4 | devdigest + GitHub `GITHUB_TOOLSETS=repos,pull_requests` + `GITHUB_READ_ONLY=1` (16 tools) + claude.ai | 137.2k | 52.6k | 2.6k | 63.5k |
| 5 | Same as 4, Tool Search on (default) | 55.4k | 666 | 2.6k | 31.8k |
| 6 | After prompt 6 (calls `list_agents` + `list_pull_requests`) | 65.8k | 758 | 2.6k | 32.6k |

devdigest per tool (state 2): `get_findings` 382 · `run_agent_on_pr` 256 · `get_blast_radius` 202 ·
`get_conventions` 176 · `list_agents` 119.

**Conclusions**

- devdigest costs ≈ 1.1k tokens even without Tool Search (5 tools + 130 tokens of instructions).
- Narrowing GitHub MCP from 47 to 16 tools saves 12.1k tokens and removes every write tool — read-only is a
  deterministic barrier (the tools are not registered), unlike Tool Search, which only defers schemas.
- Tool Search cuts MCP tools from 64.7k to 0.67k (−99%) and also defers built-in System tools (63.5k → 31.8k).
- In state 6 only the two tools actually called were loaded (MCP tools 666 → 758).

**Scenario in Claude Code (desktop)**

- `list_agents` → `run_agent_on_pr` (PR #3, Security Reviewer: `done` in 15 s, verdict `request_changes`, score 18)
  → `get_findings` (latest run: 2 CRITICAL + 1 WARNING).
- Unknown agent → an error with the valid names and `Next: call list_agents`.
- Prompt 6: reviewer agents come from devdigest, the PR list from GitHub MCP in read-only mode.

## Optional: GitHub MCP (your own setup, not in the repo)

Add it yourself in the local or user scope so no token or config lands in git. Keep it read-only and narrow:

```sh
claude mcp add --scope user github \
  --env GITHUB_PERSONAL_ACCESS_TOKEN=<your token> \
  --env GITHUB_READ_ONLY=1 \
  --env GITHUB_TOOLSETS=repos,pull_requests \
  -- <command that starts the GitHub MCP server>
```

- In Windows PowerShell 5.1 write `claude --% mcp add …`: without the stop-parsing token PowerShell drops the `--`
  before the server command (e.g. `-- docker run …`).
- `GITHUB_READ_ONLY=1` drops every write tool; `GITHUB_TOOLSETS=repos,pull_requests` loads only those toolsets.
- The project `.mcp.json` contains `devdigest` only. Never commit tokens or a GitHub MCP entry.

## Inspector

The latest MCP Inspector (2.14.0+) needs Node `^22.23.4 || ^24.22.1 || >=26.12.1`. `@modelcontextprotocol/inspector@2.13.0`
needs `>=22.19.0` and was checked on Node 22.22.2 (command in the package README).
