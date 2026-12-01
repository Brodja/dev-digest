/** stdout carries the MCP protocol: every diagnostic goes to stderr. */
export function log(message: string): void {
  process.stderr.write(`[devdigest-mcp] ${message}\n`);
}
