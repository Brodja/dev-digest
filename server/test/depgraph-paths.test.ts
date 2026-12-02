import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { toRel } from '../src/adapters/depgraph/index.js';

/**
 * Plan 005 R11 — dependency-cruiser reports `\`-separated paths on Windows while
 * walk.files / DB rows are `/`; toRel must return repo-relative POSIX whatever the
 * OS. `path.win32` / `path.posix` are injected so this bites on Linux CI too.
 */
describe('toRel (depgraph path normalisation)', () => {
  it('turns an absolute Windows path into a repo-relative POSIX path', () => {
    expect(toRel('C:\\repo', 'C:\\repo\\src\\a.ts', path.win32)).toBe('src/a.ts');
    expect(toRel('C:\\repo', 'C:\\repo\\src\\deep\\nested\\b.tsx', path.win32)).toBe(
      'src/deep/nested/b.tsx',
    );
  });

  it('never emits a backslash and leaves POSIX paths POSIX', () => {
    expect(toRel('C:\\repo', 'C:\\repo\\a\\b\\c.ts', path.win32)).not.toContain('\\');
    expect(toRel('/work/repo', '/work/repo/src/a.ts', path.posix)).toBe('src/a.ts');
  });

  it('yields ../ for a path outside the root so the fileSet check rejects it', () => {
    expect(toRel('C:\\repo', 'C:\\other\\z.ts', path.win32).startsWith('..')).toBe(true);
  });
});
