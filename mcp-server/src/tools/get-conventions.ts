import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { DevDigestApi } from '../api/port.js';
import { readConventions } from '../domain/conventions.js';
import { guard, ok } from './result.js';
import { GetConventionsOut, Repo } from './schemas.js';

export function registerGetConventions(server: McpServer, api: DevDigestApi): void {
  server.registerTool(
    'get_conventions',
    {
      description:
        'DevDigest repository conventions: house coding rules extracted from the repo, with evidence file and lines, accepted first. Use to check code or a finding against team conventions.',
      inputSchema: { repo: Repo },
      outputSchema: GetConventionsOut,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      guard(async () => ok({ ...(await readConventions(api, args.repo)) })),
  );
}
