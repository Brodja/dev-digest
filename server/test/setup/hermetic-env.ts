import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

/**
 * vitest `setupFiles` entry — runs before any test file imports `platform/config.ts`.
 *
 * No server test may reach a real provider or GitHub:
 *  - `dotenv/config` (config.ts) never overrides a variable that already exists, so
 *    setting every key to '' here keeps the values in `server/.env` out of the process;
 *  - `os.homedir()` follows USERPROFILE (Windows) / HOME (POSIX); pointing both at a
 *    fresh temp dir makes `config.secretsPath` and the default clone dir resolve there,
 *    so the real `~/.devdigest/` is neither read nor written.
 */
for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'GITHUB_TOKEN', 'GITHUB_PAT']) {
  process.env[key] = '';
}

const home = mkdtempSync(join(tmpdir(), 'devdigest-test-home-'));
process.env.USERPROFILE = home;
process.env.HOME = home;

// Remove the temp home once this test file is done (afterAll runs after the file's last
// test, so nothing in the file loses its home early); the exit hook is the backstop when
// the worker is torn down before hooks finish. `force` makes a second removal a no-op.
const removeHome = () => rmSync(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
afterAll(removeHome);
process.once('exit', removeHome);
