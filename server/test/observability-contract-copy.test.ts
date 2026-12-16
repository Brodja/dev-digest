// Covers:
// - NFR-3 (H14, copy part): the server and client copies of contracts/observability.ts are byte-identical (read as bytes)
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const read = (pkg: string) =>
  readFileSync(resolve(root, pkg, 'src/vendor/shared/contracts/observability.ts'));

describe('observability contract copies (NFR-3)', () => {
  it('server and client contracts/observability.ts are byte-identical', () => {
    const server = read('server');
    const client = read('client');
    expect(server.length).toBeGreaterThan(0);
    expect(client.equals(server)).toBe(true);
  });
});
