// Covers:
// - NFR-3: the server and client copies of contracts/eval-ci.ts are byte-identical (read as text)
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const read = (pkg: string) => readFileSync(resolve(root, pkg, 'src/vendor/shared/contracts/eval-ci.ts'));

describe('eval-ci contract copies (NFR-3)', () => {
  it('server and client contracts/eval-ci.ts are byte-identical', () => {
    const server = read('server');
    expect(server.length).toBeGreaterThan(0);
    expect(read('client').equals(server)).toBe(true);
  });
});
