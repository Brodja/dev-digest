import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..', '..');

describe('stdio entry point', () => {
  it('exits 0 with empty stdout when stdin is closed', async () => {
    // Command from plan 004 §6.4 (.mcp.json), run from the repo root; execPath instead of a bare `node`.
    const child = spawn(
      process.execPath,
      ['mcp-server/node_modules/tsx/dist/cli.mjs', 'mcp-server/src/index.ts'],
      {
        cwd: root,
        env: { ...process.env, DEVDIGEST_API_URL: 'http://127.0.0.1:1' },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stdin.end();
    const code = await new Promise<number | null>((res, rej) => {
      const t = setTimeout(() => {
        child.kill();
        rej(new Error('did not exit after stdin closed'));
      }, 20_000);
      child.on('exit', (c) => {
        clearTimeout(t);
        res(c);
      });
    });
    expect(code).toBe(0);
    expect(out).toBe('');
  }, 30_000);
});
