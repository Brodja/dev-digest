import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { log } from '../log.js';
import { ToolFailure, apiErrorToFailure, formatFailure } from '../domain/resolve.js';

/** Success: the data as structuredContent and the same JSON as text. */
export function ok<T extends Record<string, unknown>>(data: T): CallToolResult {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
}

/** Failure the model can act on: `<reason>. Valid: … Next: ….` */
export function fail(failure: ToolFailure): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: formatFailure(failure) }] };
}

/** Runs a tool body; expected failures become isError results, anything else a generic one. */
export async function guard(body: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await body();
  } catch (err) {
    if (err instanceof ToolFailure) return fail(err);
    const mapped = apiErrorToFailure(err);
    if (mapped) return fail(mapped);
    log(`unexpected error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    return fail(
      new ToolFailure('Unexpected error in the DevDigest MCP server', [], 'retry; see the server stderr log'),
    );
  }
}
