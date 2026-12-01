import { describe, expect, it } from 'vitest';
import { classifyFile } from '../src/modules/smart-diff/classify.js';

// Plan 003 §6.3 — classifier table. Rule order: boilerplate > tests > wiring > docs > core.
type Row = [path: string, role: string];

const boilerplate: Row[] = [
  ['pnpm-lock.yaml', 'boilerplate'],
  ['yarn.lock', 'boilerplate'],
  ['Cargo.lock', 'boilerplate'],
  // edge case 1: snapshot rule is above tests (path sits under __tests__/)
  ['src/__tests__/__snapshots__/x.snap', 'boilerplate'],
  // ours: migrations/meta
  ['server/src/db/migrations/meta/0001_snapshot.json', 'boilerplate'],
  ['server/src/db/migrations/meta/_journal.json', 'boilerplate'],
  ['reviewer-core/package-lock.json', 'boilerplate'],
  ['reviewer-core/dist/index.js', 'boilerplate'],
];

const tests: Row[] = [
  ['client/src/a.test.tsx', 'tests'],
  ['server/test/helpers/pg.ts', 'tests'],
  ['server/test/x.it.test.ts', 'tests'],
  // edge case 3: e2e rule is above docs (conscious decision)
  ['e2e/README.md', 'tests'],
];

const wiring: Row[] = [
  // edge case 2: .claude/** is above docs
  ['.claude/skills/security/SKILL.md', 'wiring'],
  ['client/src/components/diff-viewer/index.ts', 'wiring'],
  ['client/vitest.config.ts', 'wiring'],
  ['server/tsconfig.json', 'wiring'],
  ['.github/workflows/ci.yml', 'wiring'],
  ['docker-compose.yml', 'wiring'],
  // ours: package.json
  ['package.json', 'wiring'],
  ['client/package.json', 'wiring'],
  ['.env.example', 'wiring'],
];

const docs: Row[] = [
  ['README.md', 'docs'],
  ['docs/plans/003-smart-diff.md', 'docs'],
  ['LICENSE', 'docs'],
];

const core: Row[] = [
  ['server/src/modules/smart-diff/service.ts', 'core'],
  ['src/config.ts', 'core'],
  ['client/src/lib/test-utils.ts', 'core'],
];

describe('classifyFile (plan 003 §6.3)', () => {
  describe('boilerplate', () => {
    it.each(boilerplate)('%s -> %s', (path, role) => {
      expect(classifyFile(path)).toBe(role);
    });
  });
  describe('tests', () => {
    it.each(tests)('%s -> %s', (path, role) => {
      expect(classifyFile(path)).toBe(role);
    });
  });
  describe('wiring', () => {
    it.each(wiring)('%s -> %s', (path, role) => {
      expect(classifyFile(path)).toBe(role);
    });
  });
  describe('docs', () => {
    it.each(docs)('%s -> %s', (path, role) => {
      expect(classifyFile(path)).toBe(role);
    });
  });
  describe('core', () => {
    it.each(core)('%s -> %s', (path, role) => {
      expect(classifyFile(path)).toBe(role);
    });
  });
});
