// Deterministic checks for the pure routing helpers of lib.mjs (routing.md §2–§4) — no git, no files.
//
//   node --test .claude/skills/pr-self-review/scripts/lib.test.mjs

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { surfaceOf, packageOf, tagsOf, skillsOf } from './lib.mjs';

const route = (p, status = 'M') => {
  const surface = surfaceOf(p);
  const tags = tagsOf(p, status);
  return { surface, pkg: packageOf(p), tags, skills: skillsOf(p, surface, tags) };
};

describe('surfaces and packages', () => {
  test('mcp-server is its own surface and package, with zod and security', () => {
    assert.deepEqual(route('mcp-server/src/tools/schemas.ts'), { surface: 'mcp', pkg: 'mcp-server', tags: [], skills: ['zod', 'security'] });
    assert.equal(route('mcp-server/test/tools.test.ts').pkg, 'mcp-server');
  });
  test('agent-runner is its own surface and package, with zod and security', () => {
    assert.deepEqual(route('agent-runner/src/manifest.ts'), { surface: 'runner', pkg: 'agent-runner', tags: [], skills: ['zod', 'security'] });
    assert.deepEqual(route('agent-runner/src/run.test.ts').tags, ['test']);
    assert.deepEqual([surfaceOf('agent-runner/README.md'), packageOf('agent-runner/README.md')], ['rest', null]);
  });
  test('docs anywhere are rest with no package', () => {
    assert.deepEqual([surfaceOf('mcp-server/README.md'), packageOf('mcp-server/README.md')], ['rest', null]);
  });
  test('client, backend, e2e and rest keep their routing', () => {
    assert.equal(route('client/src/app/page.tsx').surface, 'client');
    assert.ok(route('client/src/app/page.tsx').skills.includes('next-best-practices'));
    assert.deepEqual([route('reviewer-core/src/prompt.ts').surface, route('reviewer-core/src/prompt.ts').pkg], ['backend', 'reviewer-core']);
    assert.ok(route('server/src/modules/x/routes.ts').skills.includes('zod'));
    assert.equal(route('e2e/flows/x.ts').surface, 'e2e');
    assert.deepEqual([route('.claude/skills/run-plan/scripts/plan.mjs').surface, route('.claude/skills/run-plan/scripts/plan.mjs').pkg], ['rest', null]);
  });
  test('hard-flag tags still fire', () => {
    assert.ok(route('server/package-lock.json').tags.includes('wrong-lockfile'));
    assert.ok(route('mcp-server/package-lock.json').tags.includes('wrong-lockfile'));
    assert.ok(route('agent-runner/package-lock.json').tags.includes('wrong-lockfile'));
    assert.deepEqual(route('agent-runner/pnpm-lock.yaml').tags, ['lockfile']);
    assert.ok(route('server/src/db/migrations/0000_init.sql').tags.includes('migration-edit'));
    assert.ok(route('server/src/db/migrations/0009_new.sql', '?').tags.includes('migration-new'));
  });
});
