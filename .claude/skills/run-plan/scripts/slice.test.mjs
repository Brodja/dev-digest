// slice.mjs CLI on the fixture plan: --agent writes the slice file and prints one line. Writes only under
// .run-plan/<test run id>/ (git-ignored) and removes it afterwards. No git, no LLM.
//
//   node --test .claude/skills/run-plan/scripts/slice.test.mjs

import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, runDir } from './io.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SLICE = path.join(here, 'slice.mjs');
const PLAN = path.join(here, 'fixtures', 'docs', 'plans', '006-sample-feature.md');
const RUN = `slice-test-${process.pid}`;
const run = (...args) => spawnSync(process.execPath, [SLICE, PLAN, ...args], { cwd: ROOT, encoding: 'utf8' });

after(() => fs.rmSync(runDir(RUN), { recursive: true, force: true }));

describe('slice.mjs --agent', () => {
  test('writes .run-plan/<run>/slices/<agent>.md and prints only one line', () => {
    const r = run('--tasks', 'T3', '--agent', 'implementer-B', '--run', RUN);
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.trim();
    assert.equal(out.split('\n').length, 1);
    assert.match(out, new RegExp(`^slice \\.run-plan/${RUN}/slices/implementer-B\\.md · [\\d.]+ KB · tasks T3 · §12 decisions 2$`));
    const text = fs.readFileSync(path.join(runDir(RUN), 'slices', 'implementer-B.md'), 'utf8');
    assert.match(text, /#### T3 — Samples list/);
    assert.match(text, /samples\.empty/);
  });
  test('a side handoff slice names its counts', () => {
    const r = run('--handoff', '--side', 'server', '--agent', 'test-writer-server', '--run', RUN);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /test-writer-server\.md · [\d.]+ KB · H 3 of 3 \(server\) · §12 decisions 3/);
    assert.match(fs.readFileSync(path.join(runDir(RUN), 'slices', 'test-writer-server.md'), 'utf8'), /Your side: server/);
  });
  test('without --agent the slice goes to stdout, as before', () => {
    const r = run('--handoff');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^# Handoff slice — Plan 006 \(test-writer\)/);
  });
  test('an agent name that is a path is refused', () => {
    const r = run('--tasks', 'T1', '--agent', '../x', '--run', RUN);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--agent takes a file name/);
  });
});
