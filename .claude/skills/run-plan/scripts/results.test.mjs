// Deterministic checks for results.mjs — no LLM, no processes, no files written.
//
//   node --test .claude/skills/run-plan/scripts/results.test.mjs

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { firstLine, relTo, parseVitestJson, parseTsc, classify, formatCheck, diffSnapshots, judgeCheck, formatExtra } from './results.mjs';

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

describe("judgeCheck — the plan's non-vitest §9 checks (retro 008/009)", () => {
  test('prints nothing: PASS on empty output, FAIL with the first line otherwise', () => {
    assert.deepEqual(judgeCheck({ kind: 'empty' }, { exit: 0, stdout: '' }), { verdict: 'PASS', detail: 'printed nothing' });
    const bad = judgeCheck({ kind: 'empty' }, { exit: 0, stdout: 'client/package.json\nserver/pnpm-lock.yaml\n' });
    assert.equal(bad.verdict, 'FAIL');
    assert.match(bad.detail, /2 output lines, first: client\/package\.json/);
    assert.equal(judgeCheck({ kind: 'empty' }, { exit: 1, stdout: 'diff --git a b' }).verdict, 'FAIL'); // git diff --no-index differs
    assert.match(judgeCheck({ kind: 'empty' }, { exit: 128, stderr: "fatal: bad revision 'main'" }).detail, /exit 128: fatal: bad revision/);
  });
  test('depcruise: errors and warnings are maxima', () => {
    const out = 'x 20 dependency violations (0 errors, 20 warnings). 193 modules, 624 dependencies cruised.';
    const expect = { kind: 'violations', errors: 0, warnings: 20 };
    assert.deepEqual(judgeCheck(expect, { exit: 0, stdout: out }), { verdict: 'PASS', detail: '0 errors, 20 warnings (allowed ≤ 0 errors, ≤ 20 warnings)' });
    assert.equal(judgeCheck(expect, { exit: 1, stdout: out.replace('0 errors, 20', '2 errors, 18') }).verdict, 'FAIL');
    assert.equal(judgeCheck(expect, { exit: 0, stdout: out.replace('20 warnings)', '21 warnings)') }).verdict, 'FAIL');
    assert.equal(judgeCheck(expect, { exit: 0, stdout: '✔ no dependency violations found (3 modules)' }).verdict, 'PASS');
    assert.match(judgeCheck(expect, { exit: 1, stderr: 'pnpm: command not found' }).detail, /no violations summary/);
  });
  test('no stated expectation: INFO on exit 0 (the verifier judges the output), FAIL on a non-zero exit', () => {
    assert.deepEqual(judgeCheck(null, { exit: 0, stdout: '' }), { verdict: 'INFO', detail: 'no output' });
    assert.equal(judgeCheck(null, { exit: 0, stdout: 'a\nb' }).verdict, 'INFO');
    assert.equal(judgeCheck(null, { exit: 2, stderr: 'boom' }).verdict, 'FAIL');
  });
  test('formatExtra: one line with the H items, the IDs, the command and the detail', () => {
    const line = formatExtra({ cmd: "git diff --name-only main -- '*package.json'", hs: ['H21'], ids: ['NFR-8'], verdict: 'PASS', detail: 'printed nothing' });
    assert.equal(line, "§9 check PASS    H21 NFR-8 · git diff --name-only main -- '*package.json' — printed nothing");
    assert.equal(
      formatExtra({ cmd: null, hs: ['H9'], ids: ['NFR-3'], verdict: 'NOT RUN', detail: 'no §9 command cites NFR-3' }),
      '§9 check NOT RUN H9 NFR-3 · no command — no §9 command cites NFR-3',
    );
    assert.equal(
      formatExtra({ cmd: null, line: 'manual: open /samples', ids: ['AC-2'], verdict: 'NOT RUN', detail: 'a manual check — a person does it' }),
      '§9 check NOT RUN AC-2 · manual: open /samples — a manual check — a person does it',
    );
  });
});
