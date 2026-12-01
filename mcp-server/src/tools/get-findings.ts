import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { DevDigestApi } from '../api/port.js';
import { readFindings } from '../domain/get-findings.js';
import { guard, ok } from './result.js';
import { Agent, GetFindingsOut, Pr, Repo, Sev } from './schemas.js';

export function registerGetFindings(server: McpServer, api: DevDigestApi): void {
  server.registerTool(
    'get_findings',
    {
      description:
        'DevDigest review findings for a pull request: verdict, score, severity counts and findings (severity, title, file, lines, short rationale), CRITICAL first. Pass run_id from run_agent_on_pr, or agent for its latest completed run.',
      inputSchema: {
        repo: Repo,
        pr: Pr,
        run_id: z.string().uuid().optional().describe('run_id from run_agent_on_pr'),
        agent: Agent.optional(),
        min_severity: Sev.default('SUGGESTION').describe('Lowest severity to return'),
        limit: z.number().int().min(1).max(50).default(10).describe('Max findings returned'),
      },
      outputSchema: GetFindingsOut,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      guard(async () =>
        ok({
          ...(await readFindings(api, {
            repo: args.repo,
            pr: args.pr,
            runId: args.run_id,
            agent: args.agent,
            minSeverity: args.min_severity,
            limit: args.limit,
          })),
        }),
      ),
  );
}
