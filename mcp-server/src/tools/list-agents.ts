import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { DevDigestApi } from '../api/port.js';
import { formatAgents } from '../domain/agents.js';
import { ListAgentsOut } from './schemas.js';
import { guard, ok } from './result.js';

export function registerListAgents(server: McpServer, api: DevDigestApi): void {
  server.registerTool(
    'list_agents',
    {
      description:
        'DevDigest reviewer agents: list the configured AI code-review agents (name, enabled, model, skills). Call first to pick the agent for run_agent_on_pr or get_findings.',
      inputSchema: {},
      outputSchema: ListAgentsOut,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      guard(async () => ok({ ...formatAgents(await api.listAgents()) })),
  );
}
