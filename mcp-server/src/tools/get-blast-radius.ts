import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ToolFailure } from '../domain/resolve.js';
import { guard } from './result.js';
import { GetBlastRadiusOut, Pr, Repo } from './schemas.js';

export function registerGetBlastRadius(server: McpServer): void {
  server.registerTool(
    'get_blast_radius',
    {
      description:
        'DevDigest PR blast radius: changed symbols, their callers (file:line) and affected HTTP endpoints and crons. Not implemented yet: returns an error until homework L04.',
      inputSchema: { repo: Repo, pr: Pr },
      outputSchema: GetBlastRadiusOut,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      guard(async () => {
        throw new ToolFailure(
          'get_blast_radius is not implemented yet: it will be built in homework L04',
          [],
          'use get_findings for the review result, or read the PR diff with git or gh',
        );
      }),
  );
}
