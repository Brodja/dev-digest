import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { HttpDevDigestApi } from './api/http.js';
import { loadConfig } from './config.js';
import { log } from './log.js';
import { createServer } from './server.js';

/** Composition root: config → HTTP adapter → server → stdio. */
async function main(): Promise<void> {
  const config = loadConfig();
  const api = new HttpDevDigestApi({ baseUrl: config.apiUrl, timeoutMs: config.httpTimeoutMs });
  const server = createServer({
    api,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
  });

  // The client closing stdin is the shutdown signal (the SDK does not exit on it).
  process.stdin.on('end', () => process.exit(0));
  process.stdin.on('close', () => process.exit(0));

  await server.connect(new StdioServerTransport());
  log(`ready, API ${config.apiUrl}`);
}

main().catch((err: unknown) => {
  log(`fatal: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  process.exit(1);
});
