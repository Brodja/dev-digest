// Covers:
// - NFR-2: the server and client copies of contracts/eval.ts are byte-identical (read as text)
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const read = (pkg: string) =>
  readFileSync(resolve(root, pkg, 'src/vendor/shared/contracts/eval.ts'));

describe('eval contract copies (NFR-2)', () => {
  it('server and client contracts/eval.ts are byte-identical', () => {
    const server = read('server');
    const client = read('client');
    expect(server.length).toBeGreaterThan(0);
    expect(client.equals(server)).toBe(true);
  });
});
