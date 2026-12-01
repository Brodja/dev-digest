import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RunDeps } from '../domain/run-review.js';
import { runAndWait } from '../domain/run-review.js';
import { guard, ok } from './result.js';
import { Agent, Pr, Repo, RunAgentOut } from './schemas.js';

export function registerRunAgentOnPr(server: McpServer, deps: RunDeps): void {
  server.registerTool(
    'run_agent_on_pr',
    {
      description:
        'DevDigest PR review: run one reviewer agent on a GitHub pull request and wait up to 90 s. Returns run_id, status, verdict, score, severity counts; findings via get_findings. Paid LLM call, max 10 runs/min.',
      inputSchema: { repo: Repo, pr: Pr, agent: Agent },
      outputSchema: RunAgentOut,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    (args) => guard(async () => ok({ ...(await runAndWait(deps, args)) })),
  );
}
