// Deterministic checks for /workflow-retro on a synthetic session (fixtures/): no LLM, no writes.
//
//   node --test .claude/skills/workflow-retro/scripts/lib.test.mjs
//
// The fixture: main session (opus) → implementer ∥ test-writer in one message (background), the
// implementer → researcher (nested, depth 2); then architecture-reviewer (no meta file: linked through
// toolUseResult.agentId), a fix-round implementer, a doc-writer with no transcript (notification only),
// an unlinked orphan transcript, a <synthetic> and an inlined sidechain record in the main file, and a
// .run-plan/007 folder. Every prompt, report and tool output carries SECRET-PROMPT-MARKER, which must
// never reach the output.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseJsonl, normPath, relPath, commandLabel, usageOf, priceFor, costOf, parseNotifications, activeMs,
  maxConcurrency, specIds, planTraceIds, analyzeRunPlan, analyzeTranscript, isBiteCommand, parseSummaryResult, summaryTableCounts, reportStatus, flagCounts, buildSession, suggest,
  ledgerRow, formatReport, fmtDur, fmtTok, OUTSIDE,
} from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, 'fixtures');
const SID = '11111111-2222-3333-4444-555555555555';
const SECRET = 'SECRET-PROMPT-MARKER';
const prices = JSON.parse(fs.readFileSync(path.join(HERE, 'prices.json'), 'utf8'));

function loadFixture() {
  const proj = path.join(FIX, 'projects');
  const main = parseJsonl(fs.readFileSync(path.join(proj, `${SID}.jsonl`), 'utf8'));
  const dir = path.join(proj, SID, 'subagents');
  const subs = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => {
    const meta = path.join(dir, f.replace(/\.jsonl$/, '.meta.json'));
    return {
      agentId: f.slice(6, -6),
      records: parseJsonl(fs.readFileSync(path.join(dir, f), 'utf8')).records,
      meta: fs.existsSync(meta) ? JSON.parse(fs.readFileSync(meta, 'utf8')) : null,
    };
  });
  return { main, subs };
}

const retro = (...args) => execFileSync(process.execPath, [path.join(HERE, 'retro.mjs'), ...args], { encoding: 'utf8' });
const fixtureArgs = ['--session', '1111', '--project-dir', path.join(FIX, 'projects'), '--repo', path.join(FIX, 'repo'), '--run-plan', path.join(FIX, 'run', '007')];

describe('helpers', () => {
  test('parseJsonl counts bad lines instead of throwing', () => {
    const r = parseJsonl('{"a":1}\n\n{not json\n{"b":2}\n');
    assert.equal(r.records.length, 2);
    assert.equal(r.bad, 1);
  });
  test('paths: Git Bash form, case-insensitive repo prefix, outside the repo', () => {
    assert.equal(normPath('/d/AI Course/x.ts'), 'D:/AI Course/x.ts');
    assert.equal(relPath('d:\\AI Course\\dev-digest\\server\\a.ts', ['D:/AI Course/dev-digest']), 'server/a.ts');
    assert.equal(relPath('/d/repo/server/a.ts', ['D:\\repo']), 'server/a.ts');
    assert.equal(relPath('C:\\Users\\someone\\secret.txt', ['D:\\repo']), OUTSIDE);
    assert.equal(relPath('../elsewhere.txt', ['D:\\repo']), OUTSIDE);
    assert.equal(relPath('./server/a.ts', []), 'server/a.ts');
  });
  test('commandLabel: first real segment, 3 tokens, quoted text and outside paths masked', () => {
    const roots = ['D:/repo'];
    assert.equal(commandLabel('cd "D:/repo" && pnpm -C server test -- x', roots), 'pnpm -C server');
    assert.equal(commandLabel('node -e "console.log(1)"', roots), 'node -e "…"');
    assert.equal(commandLabel('cat C:/Users/someone/notes.txt', roots), `cat ${OUTSIDE}`);
    assert.equal(commandLabel('node D:/repo/.claude/skills/run-plan/scripts/checks.mjs full', roots), 'node .claude/skills/run-plan/scripts/checks.mjs full');
  });
  test('usageOf splits cache writes by TTL; without a breakdown they count as 5m', () => {
    const a = usageOf({ input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 10, cache_creation: { ephemeral_5m_input_tokens: 4, ephemeral_1h_input_tokens: 6 }, output_tokens_details: { thinking_tokens: 1 } });
    assert.deepEqual(a, { input: 1, output: 2, cacheRead: 3, cacheWrite5m: 4, cacheWrite1h: 6, thinking: 1, requests: 1 });
    assert.equal(usageOf({ cache_creation_input_tokens: 7 }).cacheWrite5m, 7);
  });
  test('prices: suffixes resolve to the base model; unknown models are listed, not guessed', () => {
    assert.equal(priceFor('claude-opus-5-5[1m]', prices).input, 4);
    assert.equal(priceFor('claude-sonnet-5-5-20261101', prices).output, 10);
    const c = costOf({ 'claude-opus-5-5': { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6, thinking: 0, requests: 1 }, 'gpt-x': { input: 5, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, thinking: 0, requests: 1 } }, prices);
    assert.equal(c.usd, 4 + 20 + 0.2 + 5 + 8);
    assert.deepEqual(c.unknown, ['gpt-x']);
  });
  test('parseNotifications keeps ids and numbers, drops the result body', () => {
    const [n] = parseNotifications(`<task-notification><task-id>a1</task-id><tool-use-id>tu</tool-use-id><status>completed</status><result>${SECRET}</result><usage><subagent_tokens>45</subagent_tokens><tool_uses>7</tool_uses><duration_ms>1350</duration_ms></usage></task-notification>`);
    assert.deepEqual(n, { agentId: 'a1', toolUseId: 'tu', status: 'completed', tokens: 45, toolUses: 7, durationMs: 1350 });
  });
  test('reportStatus: a Status/Result line, else BLOCKED near the top; a mention deep inside is not a status', () => {
    assert.equal(reportStatus('## Report\n**Result:** INCOMPLETE — PASS 3'), 'INCOMPLETE');
    assert.equal(reportStatus('| Status | NOT READY |'), 'NOT READY');
    assert.equal(reportStatus('BLOCKED: plan 007 is a draft'), 'BLOCKED');
    assert.equal(reportStatus(['Plan written.', 'a', 'b', 'c', 'the guard BLOCKED a call'].join('\n')), null);
  });
  test('flagCounts: the number after a label wins; "CRITICAL 0" is no CRITICAL (retro 006)', () => {
    assert.deepEqual(flagCounts('**Verdict:** NON-BLOCKING — CRITICAL 0 · WARNING 3\n- **A1** WARNING · x\n- **A2** WARNING · y'), { WARNING: 3 });
    assert.deepEqual(flagCounts('**Result:** INCOMPLETE — PASS 25 · PARTIAL 2 · MISSING 0\n| AC-13 | x | PARTIAL | e | g |'), { PARTIAL: 2 });
    assert.deepEqual(flagCounts('**CRITICAL:** 1 · WARNING: 0'), { CRITICAL: 1 });
    assert.deepEqual(flagCounts('A1 CRITICAL x\nA2 WARNING y\nA3 WARNING z'), { CRITICAL: 1, WARNING: 2 }, 'no label: bare mentions');
    assert.deepEqual(flagCounts('PARTIAL 2026-12-03 run'), { PARTIAL: 1 }, 'a date is not a count');
  });
  test('active time skips idle gaps; concurrency counts overlapping intervals', () => {
    assert.equal(activeMs([0, 60_000, 60_000 + 10 * 60_000, 60_000 + 10 * 60_000 + 1000]), 61_000);
    assert.equal(maxConcurrency([[0, 10], [5, 15], [6, 7], [20, 30]]), 3);
  });
  test('spec IDs, summary Result line, formatting', () => {
    assert.deepEqual(specIds('AC-1 AC-2 AC-1 NFR-1 C-3 U-1 U-2'), { AC: 2, NFR: 1, C: 1, U: 2 });
    assert.deepEqual(parseSummaryResult('**Result:** COMPLETE — PASS 7 · PARTIAL 0 · MISSING 0 · open findings 0 · rounds 0/2'), { status: 'COMPLETE', manualPending: false, pass: 7, partial: 0, missing: 0, manual: null, openFindings: 0, rounds: 0, roundsMax: 2 });
    assert.equal(parseSummaryResult('no result'), null);
    assert.equal(fmtDur(3_725_000), '1h02m');
    assert.equal(fmtTok(1_234_567), '1.23M');
  });
  describe('summary.md without counts in the Result line (retro 009: "PASS NaN · PARTIAL NaN")', () => {
    const table = [
      '| Req | Tasks | Tests | Status | Open |',
      '|-----|-------|-------|--------|------|',
      '| AC-1 | T1 done | `a.test.ts` | PASS | — |',
      '| AC-2 | T1 done | `a.test.ts` | PASS | — |',
      '| AC-3 | T2 done | — | PARTIAL | V:AC-3 |',
      '| AC-4 | T2 done | manual (stack) | **MANUAL** | — |',
      '| NFR-1 | T2 done | `b | c.test.ts` | MISSING (no test) | V:NFR-1 |',
    ].join('\n');
    test('table counts: the Status column only, a note after the word is fine, other tables are not read', () => {
      assert.deepEqual(summaryTableCounts(table), { pass: 2, partial: 1, missing: 1, manual: 1 });
      assert.equal(summaryTableCounts('| Req | Tasks |\n|---|---|\n| AC-1 | PASS |'), null, 'no Status header');
      assert.equal(summaryTableCounts('## s\n**Result:** COMPLETE'), null);
      assert.equal(summaryTableCounts(`${table}\n\n| File | Status |\n|---|---|\n| x | modified |`).pass, 2, 'a later table with another Status column adds no PASS');
    });
    test('"PASS all (…)" with no table: null, not NaN', () => {
      const r = parseSummaryResult('**Result:** COMPLETE — PASS all (49 listed + 2 PARTIAL closed by my own evidence run) · MISSING 0 · open findings 0 · rounds 0/2');
      assert.deepEqual([r.status, r.pass, r.partial, r.missing, r.openFindings], ['COMPLETE', null, null, 0, 0]);
    });
    test('no counts in the line: the table gives them; a number in the line wins', () => {
      const r = parseSummaryResult(`## x\n**Result:** INCOMPLETE — rounds 1/2\n${table}`);
      assert.deepEqual([r.pass, r.partial, r.missing, r.manual], [2, 1, 1, 1]);
      const w = parseSummaryResult(`**Result:** INCOMPLETE — PASS 9 · PARTIAL 0 · MISSING 0 · rounds 1/2\n${table}`);
      assert.deepEqual([w.pass, w.partial], [9, 0]);
    });
    test('COMPLETE (manual pending): status COMPLETE, MANUAL rows counted', () => {
      const r = parseSummaryResult(`**Result:** COMPLETE (manual pending) — PASS 3 · PARTIAL 0 · MISSING 0 · open findings 0 · rounds 0/2\n${table}`);
      assert.equal(r.status, 'COMPLETE');
      assert.equal(r.manualPending, true);
      assert.equal(r.manual, 1);
    });
    test('the report prints "—" for a count it does not have and never NaN', () => {
      const rp = analyzeRunPlan({ state: { nnn: '009' }, summary: '**Result:** COMPLETE — PASS all (49 listed) · MISSING 0 · open findings 0 · rounds 0/2', spec: '', plan: '' });
      const out = formatReport({ s: null, rp, sessionId: null, suggestions: [] });
      assert.match(out, /\*\*Result:\*\* COMPLETE — PASS — · PARTIAL — · MISSING 0 · open findings 0 · rounds 0\/2/);
      assert.ok(!out.includes('NaN'));
      const manual = analyzeRunPlan({ state: { nnn: '009' }, summary: `**Result:** COMPLETE (manual pending) — rounds 0/2\n${table}`, spec: '', plan: '' });
      assert.match(formatReport({ s: null, rp: manual, sessionId: null, suggestions: [] }), /\*\*Result:\*\* COMPLETE \(manual pending\) — PASS 2 · PARTIAL 1 · MISSING 1 · MANUAL 1 · open findings — · rounds 0\/2/);
    });
  });
});

describe('check logs of /run-plan', () => {
  test('agent-runner logs are counted like the other packages', () => {
    const baseline = { packages: { 'agent-runner': { vitest: { keys: ['old'] } } } };
    const logs = [
      { name: '2026-12-15T10-agent-runner-typecheck.log', failures: [] },
      { name: '2026-12-15T11-agent-runner-typecheck.log', failures: [] },
      { name: '2026-12-15T11-agent-runner-vitest.json', failures: ['old', 'new'] },
    ];
    const rp = analyzeRunPlan({ state: { nnn: '018' }, logs, baseline, spec: '', plan: '' });
    assert.deepEqual([rp.checkRuns, rp.newTotal], [2, 1]);
  });
});

describe('retro 007: per-plan AC and bite checks', () => {
  const plan = fs.readFileSync(path.join(FIX, 'repo', 'docs', 'plans', '007-fixture.md'), 'utf8');
  const spec = fs.readFileSync(path.join(FIX, 'repo', 'server', 'specs', '2026-12-01-fixture.md'), 'utf8');

  test('planTraceIds: first column of §13 only, up to the next section; null without §13', () => {
    assert.deepEqual(planTraceIds(plan), { AC: 2, NFR: 1, C: 1, U: 0 });
    assert.deepEqual(planTraceIds('## 13. Traceability\n| ID | T |\n|---|---|\n| AC-4 | T1 (AC-9) |\n| AC-4 | T2 |'), { AC: 1, NFR: 0, C: 0, U: 0 }, 'a repeated ID and IDs in other columns are not counted');
    assert.equal(planTraceIds('## 12. Decisions\n| AC-1 | x |'), null);
    assert.equal(planTraceIds('## 13. Traceability\nno table yet'), null);
    assert.equal(planTraceIds(null), null);
  });
  test('analyzeRunPlan: per-AC divisor is the plan §13 set; without a plan it falls back to the whole spec', () => {
    const withPlan = analyzeRunPlan({ state: { nnn: '007' }, spec, plan });
    assert.deepEqual([withPlan.acCount, withPlan.reqCount, withPlan.idsFrom], [2, 4, 'plan §13']);
    assert.deepEqual(withPlan.ids, { AC: 3, NFR: 1, C: 1, U: 2 }, 'the spec counts stay for reference');
    const specOnly = analyzeRunPlan({ state: { nnn: '007' }, spec });
    assert.deepEqual([specOnly.acCount, specOnly.reqCount, specOnly.idsFrom], [3, 7, 'spec']);
  });

  // transcript records: main-session shape, no timestamps needed
  const asst = (id, ...blocks) => ({ type: 'assistant', message: { id, model: 'claude-sonnet-5-5', usage: {}, content: blocks } });
  const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
  const done = (id, content, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
  const vitest = 'pnpm -C server exec vitest run test/a.test.ts';
  const edit = (id, file, from, to) => use(id, 'Edit', { file_path: `D:/repo/${file}`, old_string: from, new_string: to });

  test('a failed check between an edit and its exact reversal is a bite check, not a Chk ✗', () => {
    const t = analyzeTranscript(
      [
        asst('m1', use('c1', 'Bash', { command: vitest })), done('c1', 'Tests  1 failed | 2 passed', true), // a real red run
        asst('m2', edit('e1', 'server/test/a.test.ts', 'toBe(1)', 'toBe(2)')), done('e1', 'ok'), //             flip …
        asst('m3', use('c2', 'Bash', { command: vitest })), done('c2', 'Tests  1 failed | 2 passed', true), //  … red (bite)
        asst('m4', edit('e2', 'server/test/a.test.ts', 'toBe(2)', 'toBe(1)')), done('e2', 'ok'), //             … restore
        asst('m5', use('c3', 'Bash', { command: vitest })), done('c3', 'Tests  3 passed'),
        asst('m6', edit('e3', 'server/test/b.test.ts', 'a', 'b')), done('e3', 'ok'), //                          a fix, not a flip
        asst('m7', use('c4', 'Bash', { command: vitest })), done('c4', 'Tests  2 failed | 1 passed', true),
        asst('m8', edit('e4', 'server/test/b.test.ts', 'b', 'c')), done('e4', 'ok'),
      ],
      { roots: ['D:/repo'] },
    );
    assert.equal(t.checkRuns, 4);
    assert.equal(t.biteChecks, 1);
    assert.equal(t.failedChecks, 2, 'the first red run and the red run before a fix');
  });
  test('isBiteCommand: a sed flip with its reversal, or the word flip / bite; a plain run is not one', () => {
    const f = 'server/test/a.test.ts';
    assert.equal(isBiteCommand(`sed -i 's/toBe(false)/toBe(true)/' ${f}; pnpm -C server exec vitest run ${f}; sed -i 's/toBe(true)/toBe(false)/' ${f}`), true);
    assert.equal(isBiteCommand(`sed -i "89s/\\['b.md', 'c.md'\\]/['c.md', 'b.md']/" ${f}; vitest run ${f}; sed -i "89s/\\['c.md', 'b.md'\\]/['b.md', 'c.md']/" ${f}`), true, 'escaped brackets compare unescaped');
    assert.equal(isBiteCommand(`cat > flip.py <<'E'\nE\npython flip.py; pnpm -C client exec vitest run ${f}`), true);
    assert.equal(isBiteCommand(`pnpm -C server exec vitest run ${f} # bite check`), true);
    assert.equal(isBiteCommand(`sed -i 's/toBe(false)/toBe(true)/' ${f}; pnpm -C server exec vitest run ${f}`), false, 'a one-way sed is an edit, not a flip');
    assert.equal(isBiteCommand('pnpm -C server exec vitest run test/mutations.test.ts'), false);
    assert.equal(isBiteCommand('node .claude/skills/run-plan/scripts/checks.mjs related --plan docs/plans/007-x.md'), false);
    assert.equal(isBiteCommand(undefined), false);
  });
  test('a failed run of a flip command is a bite check, not a Chk ✗', () => {
    const f = 'server/test/a.test.ts';
    const flip = `sed -i 's/toBe(1)/toBe(2)/' ${f}; pnpm -C server exec vitest run ${f}; sed -i 's/toBe(2)/toBe(1)/' ${f}`;
    const t = analyzeTranscript(
      [
        asst('m1', use('c1', 'Bash', { command: flip })), done('c1', 'Tests  1 failed | 2 passed'),
        asst('m2', use('c2', 'Bash', { command: `pnpm -C server exec vitest run ${f}` })), done('c2', 'Tests  1 failed | 2 passed', true),
      ],
      { roots: ['D:/repo'] },
    );
    assert.deepEqual([t.checkRuns, t.biteChecks, t.failedChecks], [2, 1, 1]);
  });
  test('an identity edit, another file or no later edit is no bite check', () => {
    const run = (...recs) => analyzeTranscript(recs, { roots: ['D:/repo'] });
    const red = (id) => [asst(`m-${id}`, use(id, 'Bash', { command: vitest })), done(id, '1 failed', true)];
    const same = run(asst('a', edit('e1', 'server/test/a.test.ts', 'x', 'x')), ...red('c1'), asst('b', edit('e2', 'server/test/a.test.ts', 'x', 'x')));
    assert.deepEqual([same.biteChecks, same.failedChecks], [0, 1]);
    const other = run(asst('a', edit('e1', 'server/test/a.test.ts', 'x', 'y')), ...red('c1'), asst('b', edit('e2', 'server/test/b.test.ts', 'y', 'x')));
    assert.deepEqual([other.biteChecks, other.failedChecks], [0, 1]);
    const open = run(asst('a', edit('e1', 'server/test/a.test.ts', 'x', 'y')), ...red('c1'));
    assert.deepEqual([open.biteChecks, open.failedChecks], [0, 1]);
  });
});

describe('buildSession on the fixture', () => {
  const { main, subs } = loadFixture();
  const s = buildSession(main.records, subs, { roots: ['D:\\repo'], prices });
  const by = (label) => s.agents.find((a) => a.label === label);

  test('main usage: one count per message id; synthetic and inlined sidechain records skipped', () => {
    assert.equal(main.bad, 1);
    assert.equal(s.main.usage.requests, 6);
    assert.equal(s.main.usage.input, 19);
    assert.equal(s.main.usage.output, 540);
    assert.equal(s.main.usage.cacheWrite1h, 500);
    assert.equal(s.main.usage.cacheWrite5m, 100);
    assert.equal(s.main.model, 'claude-opus-5-5');
  });
  test('agent tree: nested depth, links without meta, an unlinked transcript, a launch without transcript', () => {
    assert.equal(s.session.agents, 7);
    assert.equal(s.session.nested, 1);
    assert.equal(s.session.unlinked, 1);
    assert.equal(s.session.withoutTranscript, 1);
    const nested = by('researcher');
    assert.equal(nested.depth, 2);
    assert.equal(nested.parent, 'implementer#1');
    assert.equal(by('architecture-reviewer').parent, 'main');
    assert.equal(by('architecture-reviewer').unlinked, false);
    const doc = by('doc-writer');
    assert.equal(doc.transcript, false);
    assert.equal(doc.tokens, null, 'a notice has no spend, only the final context');
    assert.equal(doc.finalContext, 7000);
    assert.equal(doc.toolCalls, 4);
    assert.equal(s.totals.noTranscriptContext, 7000);
    assert.equal(s.totals.tokens, s.main.tokens + s.agents.reduce((n, a) => n + (a.tokens ?? 0), 0));
    assert.equal(by('unknown').unlinked, true);
  });
  test('per-agent signals: errors, hook blocks, repeats, failed checks, report size and keywords', () => {
    const impl = by('implementer#1');
    assert.equal(impl.errors, 2);
    assert.equal(impl.hookBlocks, 1);
    assert.equal(impl.repeats, 2);
    assert.equal(impl.checkRuns, 2);
    assert.equal(impl.failedChecks, 1);
    assert.equal(impl.final.lines, 35);
    assert.deepEqual(impl.final.mentions, { BLOCKED: 1, PARTIAL: 1 });
    assert.equal(impl.final.status, 'BLOCKED');
    assert.equal(by('architecture-reviewer').final.status, null);
    assert.equal(impl.background, true);
    assert.equal(by('test-writer').final.lines, 3, 'a background agent reports through SubagentHandback');
    assert.deepEqual(by('architecture-reviewer').final.mentions, { CRITICAL: 1, WARNING: 2 });
    assert.equal(by('architecture-reviewer').readOnly, true);
    assert.equal(by('implementer#2').fixRound, true);
    assert.equal(by('implementer#2').failedChecks, 0);
  });
  test('parallelism, fix rounds, shared reads, repeated brief lines, parallel writes', () => {
    assert.deepEqual(s.waves, [{ parent: 'main', agents: ['implementer#1', 'test-writer'] }]);
    assert.equal(s.session.maxConcurrency, 2);
    assert.equal(s.fixRounds, 1);
    assert.deepEqual(s.sharedReads[0], { what: 'server/src/a.ts', agents: ['main', 'implementer#1', 'test-writer', 'researcher', 'architecture-reviewer'], count: 6 });
    assert.equal(s.outsideReads, 2);
    assert.equal(s.briefs.count, 6);
    assert.equal(s.briefs.dupLines, 3);
    assert.deepEqual(s.briefs.groups.map((g) => [g.agents.join('+'), g.lines]), [['implementer#1+implementer#2+test-writer', 2], ['implementer#1+test-writer', 1]]);
    assert.deepEqual(s.concurrentWrites, [{ agents: ['implementer#1', 'test-writer'], paths: ['server/src/a.ts'] }]);
  });
  test('time: idle gaps are waiting, not work', () => {
    assert.equal(s.session.wallMs, 24 * 60_000);
    assert.ok(s.session.activeMs < 10 * 60_000, `active ${s.session.activeMs}`);
  });
  test('a --since window drops earlier agents and earlier main requests', () => {
    const w = buildSession(main.records, subs, { roots: ['D:\\repo'], prices, since: Date.parse('2026-12-01T10:20:00Z') });
    assert.deepEqual(w.agents.map((a) => a.label), ['architecture-reviewer', 'implementer', 'doc-writer']);
    assert.equal(w.main.usage.requests, 4);
  });
  test('suggestions: rule candidates in order, numbered', () => {
    const kinds = suggest(s, null, prices).map((x) => x.kind);
    for (const k of ['shared-file', 'blocked', 'reduce-parallel', 'report-cap', 'hook-blocks', 'cheaper-model']) assert.ok(kinds.includes(k), k);
    assert.equal(suggest(s, null, prices)[0].id, 'S1');
  });
  test('ledger row has the 9 columns of docs/retros/ledger.md', () => {
    const row = ledgerRow({ s, rp: { fixRounds: 1 }, sessionId: SID, date: '2026-12-01' });
    assert.equal(row.split('|').length - 2, 9);
    assert.match(row, /^\| 2026-12-01 \| \{feature\} \| 11111111 \| 7 \(1 nested\) \|/);
  });
});

describe('retro.mjs CLI on the fixture', () => {
  test('markdown report: run-plan numbers, per-AC cost, no prompt text or outside paths', () => {
    const out = retro(...fixtureArgs);
    assert.ok(!out.includes(SECRET), 'prompt / report text leaked');
    assert.ok(!out.includes('someone'), 'outside-repo path leaked');
    assert.match(out, /\*\*\/run-plan 007:\*\* groups 2 \(parallel\)/);
    assert.match(out, /check runs 2 \(with NEW failures 1, NEW 2\) · fix rounds 1/);
    assert.match(out, /PASS 5 · PARTIAL 1 · MISSING 1 · open findings 2 · rounds 1\/2/);
    assert.match(out, /per AC \(2 AC, 4 AC\/NFR\/C\/U — from plan §13\)/, 'divisor = the IDs plan §13 cites, not the whole spec (3 AC, 7 total)');
    assert.match(out, /spec 3 AC · 1 NFR · 1 C · 2 U · plan §13 2 AC · 1 NFR · 1 C · 0 U/);
    assert.match(out, /\[new-failures\]/);
    assert.match(out, /^\| \d{4}-\d{2}-\d{2} \| \{feature\} \| 11111111 \|/m);
  });
  test('--json carries no text either', () => {
    const out = retro(...fixtureArgs, '--json');
    assert.ok(!out.includes(SECRET));
    assert.ok(!out.includes('someone'));
    const j = JSON.parse(out);
    assert.equal(j.runPlan.newTotal, 2);
    assert.equal(j.session.agents.length, 7);
  });
  test('run state alone works without journals', () => {
    const out = retro('--run-plan', path.join(FIX, 'run', '007'), '--repo', path.join(FIX, 'repo'));
    assert.match(out, /run state only, no journals/);
    assert.ok(!out.includes(SECRET));
  });
  test('bad arguments exit 2', () => {
    const r = spawnSync(process.execPath, [path.join(HERE, 'retro.mjs'), '--bogus'], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    const r2 = spawnSync(process.execPath, [path.join(HERE, 'retro.mjs'), '--session', 'nope', '--project-dir', path.join(FIX, 'projects')], { encoding: 'utf8' });
    assert.equal(r2.status, 2);
  });
});
