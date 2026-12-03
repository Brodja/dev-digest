// Deterministic checks for results.mjs — no LLM, no processes, no files written.
//
//   node --test .claude/skills/run-plan/scripts/results.test.mjs

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { firstLine, relTo, parseVitestJson, parseTsc, classify, formatCheck, diffSnapshots } from './results.mjs';

const PKG = 'D:\\AI Course\\dev-digest\\server';
const vitestReport = {
  numPassedTests: 3,
  numFailedTests: 2,
  numPendingTests: 1,
  numTodoTests: 0,
  testResults: [
    {
      name: 'D:/AI Course/dev-digest/server/test/a.test.ts',
      status: 'failed',
      assertionResults: [
        { fullName: 'a › adds', status: 'passed', failureMessages: [] },
        { fullName: 'a › fails', status: 'failed', failureMessages: ['\u001b[31mAssertionError: expected 1 to be 2\u001b[39m\n    at a.test.ts:4'] },
      ],
    },
    {
      name: 'D:\\AI Course\\dev-digest\\server\\test\\b.test.ts',
      status: 'failed',
      message: 'Error: Cannot find module ./x',
      assertionResults: [],
    },
    {
      name: 'D:/ai course/dev-digest/server/test/c.test.ts',
      status: 'passed',
      assertionResults: [{ ancestorTitles: ['c'], title: 'works', status: 'failed', failureMessages: ['boom'] }],
    },
  ],
};

describe('helpers', () => {
  test('firstLine strips colours, skips blank lines and caps the length', () => {
    assert.equal(firstLine('\n\u001b[31m  red \u001b[0m\nnext'), 'red');
    assert.equal(firstLine('x'.repeat(200), 10).length, 10);
  });
  test('relTo is case-insensitive on the prefix and keeps the rest', () => {
    assert.equal(relTo('D:/ai course/dev-digest/server/test/c.test.ts', PKG), 'test/c.test.ts');
    assert.equal(relTo('/elsewhere/x.ts', PKG), '/elsewhere/x.ts');
  });
});

describe('parseVitestJson', () => {
  test('counts, failing tests keyed by file › name, a file that failed outside a test', () => {
    const r = parseVitestJson(vitestReport, PKG);
    assert.equal(r.files, 3);
    assert.equal(r.passed, 3);
    assert.equal(r.skipped, 1);
    assert.equal(r.failed, 3);
    assert.deepEqual(r.failures.map((f) => f.key), [
      'test/a.test.ts › a › fails',
      'test/b.test.ts › (file failed outside a test)',
      'test/c.test.ts › c works',
    ]);
    assert.equal(r.failures[0].message, 'AssertionError: expected 1 to be 2');
  });
  test('an empty or missing report gives zero', () => {
    assert.deepEqual(parseVitestJson(null), { files: 0, passed: 0, failed: 0, skipped: 0, failures: [] });
  });
});

describe('parseTsc', () => {
  test('error lines keyed without line numbers; global errors too', () => {
    const out = [
      '> tsc --noEmit',
      "src\\a.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      '  Continuation line.',
      'error TS5083: Cannot read file tsconfig.base.json.',
      ' ELIFECYCLE  Command failed with exit code 2.',
    ].join('\r\n');
    const e = parseTsc(out);
    assert.equal(e.length, 2);
    assert.equal(e[0].key, "src/a.ts: TS2322 Type 'string' is not assignable to type 'number'.");
    assert.equal(e[0].where, 'src/a.ts:12');
    assert.equal(e[1].key, 'TS5083 Cannot read file tsconfig.base.json.');
  });
});

describe('classify and format', () => {
  const failures = parseVitestJson(vitestReport, PKG).failures;
  test('NEW is what the baseline lacks; no baseline → unclassified', () => {
    const c = classify(failures, ['test/b.test.ts › (file failed outside a test)']);
    assert.equal(c.NEW.length, 2);
    assert.equal(c.OLD.length, 1);
    assert.equal(classify(failures, null).unclassified.length, 3);
  });
  test('head line, NEW lines, cap with a pointer to the log', () => {
    const cls = classify(failures, []);
    const lines = formatCheck({ pkg: 'server', kind: 'vitest', exit: 1, summary: '3 files · 3 passed · 3 failed', cls, log: 'logs/x.log' }, 2);
    assert.equal(lines[0], 'server        vitest    exit 1 · 3 files · 3 passed · 3 failed (3 NEW · 0 OLD)');
    assert.equal(lines[1], '  NEW  test/a.test.ts › a › fails — AssertionError: expected 1 to be 2');
    assert.equal(lines.length, 4);
    assert.equal(lines[3], '  … +1 more — logs/x.log');
  });
  test('only OLD failures print just the head line', () => {
    const cls = classify(failures, failures.map((f) => f.key));
    const lines = formatCheck({ pkg: 'server', kind: 'vitest', exit: 1, summary: 's', cls });
    assert.deepEqual(lines, ['server        vitest    exit 1 · s (0 NEW · 3 OLD)']);
  });
  test('typecheck lines show where and the message', () => {
    const errs = parseTsc("src/a.ts(3,1): error TS1005: ';' expected.");
    const lines = formatCheck({ pkg: 'client', kind: 'typecheck', exit: 2, summary: '1 error', cls: classify(errs, []) });
    assert.equal(lines[1], "  NEW  src/a.ts:3 TS1005 ';' expected.");
  });
});

describe('diffSnapshots', () => {
  test('changed, added and removed (reverted or deleted) paths', () => {
    const d = diffSnapshots({ a: '1', b: '2', c: '3' }, { a: '1', b: '9', d: '4' });
    assert.deepEqual(d, { changed: ['b'], added: ['d'], removed: ['c'] });
  });
});
