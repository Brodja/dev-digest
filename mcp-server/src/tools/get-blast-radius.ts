import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { DevDigestApi } from '../api/port.js';
import { readBlast } from '../domain/blast.js';
import { guard, ok } from './result.js';
import { GetBlastRadiusOut, Pr, Repo } from './schemas.js';

export function registerGetBlastRadius(
  server: McpServer,
  deps: { api: DevDigestApi; now: () => number },
): void {
  server.registerTool(
    'get_blast_radius',
    {
      description:
        'DevDigest PR blast radius: changed symbols, their callers (file:line) and affected HTTP endpoints and crons. Reads the prebuilt repo index (no model call); degraded/reason mark an incomplete index.',
      inputSchema: { repo: Repo, pr: Pr },
      outputSchema: GetBlastRadiusOut,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => guard(async () => ok({ ...(await readBlast(deps, args)) })),
  );
}
