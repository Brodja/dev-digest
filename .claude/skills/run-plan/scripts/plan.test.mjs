// Deterministic checks for plan.mjs — no LLM, no git, no files written.
//
//   node --test .claude/skills/run-plan/scripts/plan.test.mjs

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  idsIn, hsIn, parseHandoff, parsePlan, parseSpec, specCandidates, specText, sliceTasks, sliceHandoff,
  ownsMatch, ownedBy, untraced, groupsDisjoint, packagesOf, preflightReport, formatPreflight, runsIntegration,
  taskRefs, parseDecisions, decisionsFor, handoffSides, itemSides, splitCommand, notRunnable, extraChecks,
  suiteOf, uncoveredSuites, planPackages,
  pathAliases, expandAlias, TEST_PATHS, TEST_SIDES,
} from './plan.mjs';

const PLAN_REL = 'docs/plans/006-sample-feature.md';
const SPEC_REL = 'server/specs/2026-12-04-sample-feature.md';
const read = (rel) => readFileSync(new URL(`./fixtures/${rel}`, import.meta.url), 'utf8');
const planText = read(PLAN_REL);
const specText0 = read(SPEC_REL);
const plan = () => parsePlan(planText, PLAN_REL);
const spec = () => parseSpec(specText0);

describe('idsIn', () => {
  test('finds AC, NFR, EC, C and U in order, once each', () => {
    assert.deepEqual(idsIn('AC-1, C-1 (NFR-1) · AC-1 · U-2 · EC-3'), ['AC-1', 'C-1', 'NFR-1', 'U-2', 'EC-3']);
  });
  test('does not read C-n inside AC-n, EC-n or a Spec ID, nor U-n inside US-n', () => {
    assert.deepEqual(idsIn('AC-4 EC-2 SPEC-2026-12-04-x US-1'), ['AC-4', 'EC-2']);
  });
  test('expands an AC range with ... to every AC between, inclusive (plan 014 preflight)', () => {
    assert.deepEqual(idsIn('AC-29...AC-33'), ['AC-29', 'AC-30', 'AC-31', 'AC-32', 'AC-33']);
  });
  test('expands a C range with … and an AC range with an en or em dash', () => {
    assert.deepEqual(idsIn('(C-8…C-15 shapes for 015)'), ['C-8', 'C-9', 'C-10', 'C-11', 'C-12', 'C-13', 'C-14', 'C-15']);
    assert.deepEqual(idsIn('AC-3–AC-6'), ['AC-3', 'AC-4', 'AC-5', 'AC-6']);
    assert.deepEqual(idsIn('NFR-1 — NFR-3'), ['NFR-1', 'NFR-2', 'NFR-3']);
  });
  test('a mixed line: single IDs, ranges, a repeat and a range across kinds that stays two IDs', () => {
    assert.deepEqual(
      idsIn('NFR-2, C-1...C-3, AC-2 · AC-1...AC-3 · AC-9...C-10 · C-2'),
      ['NFR-2', 'C-1', 'C-2', 'C-3', 'AC-2', 'AC-1', 'AC-3', 'AC-9', 'C-10'],
    );
  });
  test('a reversed range is not expanded: just its two ends', () => {
    assert.deepEqual(idsIn('AC-6...AC-3'), ['AC-6', 'AC-3']);
  });
});

describe('hsIn and §12 H items', () => {
  test('expands H1...H10 and a bold **H11**…**H13** range', () => {
    assert.deepEqual(hsIn('H1...H4 · **H11**…**H13** · H20'), ['H1', 'H2', 'H3', 'H4', 'H11', 'H12', 'H13', 'H20']);
  });
  test('a reversed H range is not expanded', () => {
    assert.deepEqual(hsIn('H9...H7'), ['H9', 'H7']);
  });
  test('a §12 decision that names an H range carries every H item of it', () => {
    const d = parseDecisions(['- **Decisions:** 2026-12-10 — Q: names → A: "≤ 80" → T3, H13...H15']);
    assert.deepEqual([d[0].tasks, d[0].hs], [['T3'], ['H13', 'H14', 'H15']]);
  });
});

describe('grouped §10 items **Hn**...**Hm** (plans 014, 015)', () => {
  test('a group with an ID range of its length: one item per H, IDs paired in order, other IDs shared', () => {
    const line = '  - **H4**...**H6** AC-29...AC-31 · int, one each. **H27**…**H29** C-8...C-10 · int, field by field (NFR-2).';
    const hs = parseHandoff([line]);
    // Expected: six separate items, H4–H6 paired with AC-29–AC-31, H27–H29 with C-8–C-10 plus the shared NFR-2.
    assert.deepEqual(hs.map((h) => [h.id, h.ids]), [
      ['H4', ['AC-29']], ['H5', ['AC-30']], ['H6', ['AC-31']],
      ['H27', ['C-8', 'NFR-2']], ['H28', ['C-9', 'NFR-2']], ['H29', ['C-10', 'NFR-2']],
    ]);
    // Expected: each item of a group keeps the group's own text, not the next group's.
    assert.deepEqual([...new Set(hs.slice(0, 3).map((h) => h.text))], ['**H4**...**H6** AC-29...AC-31 · int, one each.']);
    assert.ok(hs.every((h) => h.group && h.paired));
  });
  test('a group whose ID list does not match its length: every item gets every ID of the text', () => {
    const hs = parseHandoff([
      '- **H32**–**H35**: C-1, C-2, C-3, C-16 · int, field by field.',
      '- **H1**...**H3** AC-1...AC-5 · unit.',
    ]);
    // Expected: H32–H35 each carry the whole comma list; H1–H3 each carry the whole AC-1…AC-5 range (5 ≠ 3).
    assert.deepEqual(hs.map((h) => h.id), ['H32', 'H33', 'H34', 'H35', 'H1', 'H2', 'H3']);
    assert.ok(hs.slice(0, 4).every((h) => h.ids.join() === 'C-1,C-2,C-3,C-16' && !h.paired));
    assert.ok(hs.slice(4).every((h) => h.ids.join() === 'AC-1,AC-2,AC-3,AC-4,AC-5' && !h.paired));
  });
  test('an ordinary line: single **Hn** items as before, no group; a reversed group keeps its two ends', () => {
    const hs = parseHandoff(['- **H29** NFR-1 (part) · int: 0 calls. **H30** NFR-2 · unit, **H31** NFR-3 · check (§9).']);
    // Expected: three plain items, each with its own text and IDs.
    assert.deepEqual(hs.map((h) => [h.id, h.ids, Boolean(h.group)]), [['H29', ['NFR-1'], false], ['H30', ['NFR-2'], false], ['H31', ['NFR-3'], false]]);
    assert.equal(hs[1].text, '**H30** NFR-2 · unit');
    // Expected: H9...H7 is not expanded — just H9 and H7.
    assert.deepEqual(parseHandoff(['- **H9**...**H7** AC-1 · unit']).map((h) => h.id), ['H9', 'H7']);
  });
  test('the handoff slice lists each item of a group on its own line, with its paired ID', () => {
    const out = sliceHandoff({ ...plan(), handoff: parseHandoff(['- **H1**...**H2** AC-1...AC-2 · unit, one each.']) }, spec(), { planPath: PLAN_REL, specPath: SPEC_REL });
    // Expected: two lines, H1 ↔ AC-1 and H2 ↔ AC-2, each naming the group it comes from.
    assert.match(out, /^- \*\*H1\*\* AC-1 \(one of: \*\*H1\*\*\.\.\.\*\*H2\*\* AC-1\.\.\.AC-2 · unit, one each\.\)$/m);
    assert.match(out, /^- \*\*H2\*\* AC-2 \(one of: /m);
  });
});

describe('parsePlan', () => {
  test('header: number, status, mode, spec ID and status at planning', () => {
    const p = plan();
    assert.equal(p.nnn, '006');
    assert.equal(p.status, 'approved');
    assert.equal(p.mode, 'multi-agent');
    assert.equal(p.specId, 'SPEC-2026-12-04-sample-feature');
    assert.equal(p.specStatusAtPlanning, 'approved');
  });
  test('spec path: the href resolved against docs/plans/ comes first', () => {
    assert.deepEqual(specCandidates(PLAN_REL, plan().specLink), [SPEC_REL]);
  });
  test('tasks with group, cited IDs, Owns, Depends on, Verify', () => {
    const [t1, t2, t3] = plan().tasks;
    assert.deepEqual([t1.id, t1.group, t2.group, t3.group], ['T1', 'A', 'A', 'B']);
    assert.deepEqual(t1.ids, ['AC-1', 'C-1', 'NFR-1']);
    assert.deepEqual(t1.owns, ['server/src/modules/samples/', 'server/src/vendor/shared/contracts/samples.ts']);
    assert.deepEqual(t2.dependsOn, ['T1']);
    assert.equal(t2.dbGenerate, true);
    assert.equal(t1.dbGenerate, false);
    assert.deepEqual(t1.verify, ['pnpm -C server typecheck', 'pnpm -C server exec vitest run test/samples.test.ts']);
    assert.ok(t1.hasAcceptance && t3.hasAcceptance);
    assert.match(t1.insights, /RunBus/);
    assert.ok(t1.text.startsWith('#### T1 — Contract and route'));
    assert.ok(!t1.text.includes('#### T2'));
  });
  test('§10 handoff items, two on one line; §9 flags', () => {
    const p = plan();
    assert.deepEqual(p.handoff.map((h) => h.id), ['H1', 'H2', 'H3']);
    assert.deepEqual(p.handoff[0].ids, ['AC-1', 'C-1']);
    assert.ok(!p.handoff[0].text.includes('H2'));
    assert.equal(p.s9.it, false);
    assert.equal(p.s9.manual, 2);
    assert.match(p.contracts, /Sample/);
  });
  test('integration tests in §9: an exclude does not count, a run of .it.test does', () => {
    assert.equal(runsIntegration("`pnpm -C server exec vitest run --exclude '**/*.it.test.ts'`"), false);
    assert.equal(runsIntegration('`pnpm -C server exec vitest run .it.test` (Docker)'), true);
    assert.equal(runsIntegration('`pnpm -C server test`'), true);
  });
});

describe('§4 path aliases in Owns (run 016: 14 false untraced files)', () => {
  const AE = 'client/src/app/agents/[id]/_components/AgentEditor/';
  test('pathAliases reads `X/` = `full/path/` pairs; expandAlias replaces only a leading alias', () => {
    const a = pathAliases(['`AE/` = `client/src/app/agents/[id]/_components/AgentEditor/`; `UI/` = `client/src/vendor/ui/`.']);
    // Expected: both pairs, alias → full folder path.
    assert.deepEqual([...a], [['AE/', AE], ['UI/', 'client/src/vendor/ui/']]);
    // Expected: a leading alias is expanded; a path that only contains it, or has none, stays as it is.
    assert.equal(expandAlias('AE/_components/EvalsTab/', a), `${AE}_components/EvalsTab/`);
    assert.equal(expandAlias('client/AE/x.ts', a), 'client/AE/x.ts');
    assert.equal(expandAlias('EvalsTab.tsx', a), 'EvalsTab.tsx');
  });
  test('parsePlan expands §4 aliases in Owns, so a changed file under an alias is traced', () => {
    const text = planText
      .replace('## 6. Contracts & data', '## 4. Context\n`SA/` = `client/src/app/samples/`.\n\n## 6. Contracts & data')
      .replace('- **Owns:** `client/src/app/samples/**`', '- **Owns:** `SA/**`');
    const p = parsePlan(text, PLAN_REL);
    // Expected: T3 owns the full path again, and its changed page is not untraced.
    assert.deepEqual(p.tasks[2].owns, ['client/src/app/samples/**']);
    assert.deepEqual(untraced(['client/src/app/samples/page.tsx'], p.tasks), []);
  });
  test('an alias written outside §4 is not read', () => {
    const text = planText
      .replace('## 6. Contracts & data', '## 6. Contracts & data\n`SA/` = `client/src/app/samples/`.')
      .replace('- **Owns:** `client/src/app/samples/**`', '- **Owns:** `SA/**`');
    // Expected: no §4 → no aliases; the Owns entry stays `SA/**` and the page is untraced.
    assert.deepEqual(parsePlan(text, PLAN_REL).tasks[2].owns, ['SA/**']);
    assert.deepEqual(untraced(['client/src/app/samples/page.tsx'], parsePlan(text, PLAN_REL).tasks), ['client/src/app/samples/page.tsx']);
  });
});

describe('parseSpec', () => {
  test('status, ID, no open markers', () => {
    const s = spec();
    assert.equal(s.status, 'approved');
    assert.equal(s.specId, 'SPEC-2026-12-04-sample-feature');
    assert.equal(s.clarifications.length, 0);
  });
  test('AC with its Verify line; struck-out AC skipped', () => {
    const s = spec();
    assert.match(s.items.get('AC-1').text, /\*Verify:\* integration/);
    assert.equal(s.items.has('AC-3'), false);
  });
  test('C-n groups its table rows under the header; internal rows have no ID', () => {
    const c = spec().items.get('C-1');
    assert.equal(c.rows.length, 2);
    assert.match(c.text, /^\| ID \| Shape/);
    assert.match(c.text, /total_count/);
    assert.ok(!c.text.includes('SampleRow'));
  });
  test('U-n bullets and EC → AC links', () => {
    const s = spec();
    assert.match(s.items.get('U-1').text, /never as HTML/);
    assert.deepEqual(s.items.get('EC-1').links, ['AC-1']);
  });
  test('a blank line does not end an item: the Verify, table and paragraph after a nested list stay in it', () => {
    const ac1 = [
      '- **AC-1** (US-1) The API shall accept a file only when all of these hold:',
      '  - rule one;',
      '  - rule two.',
      '',
      '  A file that breaks rule one is ignored.',
      '',
      '  | Step | Token |',
      '  |------|-------|',
      '  | read | `repo` |',
      '',
      '  *Verify:* unit — one case per rule.',
    ];
    const ac2 = ['- **AC-2** The last one before the limits:', '  - a rule.', '', '  *Verify:* e2e — it shows.'];
    const ac3 = ['- **AC-3** The last one of its phase.', '  *Verify:* unit — it runs.'];
    const s = parseSpec([
      '### P1 — First', '', ...ac1, ...ac2, '',
      'Limits of P1 (no AC removes them):', '- **L-1** *Edited file.* As typed.', '', ...ac3, '', '',
      '#### Wizard', '', 'Text of the next part.', '',
    ].join('\r\n'));
    assert.equal(s.items.get('AC-1').text, ac1.join('\n'));
    assert.equal(s.items.get('AC-2').text, ac2.join('\n'), 'the limits after it belong to no item');
    assert.equal(s.items.get('AC-3').text, ac3.join('\n'), 'the heading after it ends it');
    assert.equal(specText(s, ['AC-1', 'AC-3']), [...ac1, ...ac3].join('\n'));
  });
  test('every AC of the real specs comes with exactly one Verify and no text from outside the item', () => {
    const dir = new URL('../../../../specs/', import.meta.url);
    const files = readdirSync(dir).filter((f) => /^\d{4}-.*\.md$/.test(f));
    assert.ok(files.length >= 5);
    for (const f of files) {
      const items = [...parseSpec(readFileSync(new URL(f, dir), 'utf8')).items.values()];
      for (const it of items.filter((i) => i.kind !== 'C')) {
        if (it.kind === 'AC') assert.equal(it.text.match(/\*Verify:\*/g)?.length, 1, `${f} ${it.id}`);
        assert.ok(it.text.split('\n').slice(1).every((l) => !/^\S/.test(l)), `${f} ${it.id} has an unindented line`);
      }
    }
  });
  test('an open [NEEDS CLARIFICATION] is found with its line', () => {
    const s = parseSpec('Status: approved\n- **AC-1** x [NEEDS CLARIFICATION: which?]\n');
    assert.deepEqual(s.clarifications.map((c) => c.line), [2]);
  });
});

describe('slices', () => {
  test('implementer slice: own tasks, cited spec text with linked edge cases, plan §6', () => {
    const out = sliceTasks(plan(), spec(), ['T1'], { planPath: PLAN_REL, specPath: SPEC_REL });
    assert.match(out, /#### T1 — Contract and route/);
    assert.ok(!out.includes('#### T3'));
    assert.match(out, /\*\*AC-1\*\* \(US-1\) WHEN the user opens/);
    assert.match(out, /\*\*EC-1\*\*/);
    assert.match(out, /\*\*NFR-1\*\*/);
    assert.match(out, /total_count/);
    assert.ok(!out.includes('**AC-2**'));
    assert.match(out, /Status: approved · Mode: multi-agent/);
    assert.match(out, /## Plan §6/);
  });
  test('an unknown task ID throws', () => {
    assert.throws(() => sliceTasks(plan(), spec(), ['T9']), /T9/);
  });
  test('handoff slice: H items, their spec text, every contract, Owns per task', () => {
    const out = sliceHandoff(plan(), spec(), { planPath: PLAN_REL, specPath: SPEC_REL });
    assert.match(out, /- \*\*H1\*\* → AC-1, C-1/);
    assert.match(out, /\*\*AC-2\*\*/);
    assert.match(out, /total_count/);
    assert.match(out, /- T3: `client\/src\/app\/samples\/\*\*`/);
  });
  test('a cited ID the spec lacks is named, not dropped', () => {
    assert.match(specText(spec(), ['AC-1', 'AC-9']), /not in the spec: AC-9/);
  });
});

describe('§12 decisions in the slices (retro 006, B1)', () => {
  const meta = { planPath: PLAN_REL, specPath: SPEC_REL };
  test('task references: single, listed and ranges', () => {
    assert.deepEqual(taskRefs('→ T1…T3'), ['T1', 'T2', 'T3']);
    assert.deepEqual(taskRefs('(T2, T4); T1...T2 and T5–T6'), ['T1', 'T2', 'T4', 'T5', 'T6']);
    assert.deepEqual(taskRefs('EPERM skip (H4)'), []);
  });
  test('nested form: one entry per bullet with its continuation lines, tasks and H items', () => {
    const d = plan().decisions;
    assert.equal(d.length, 3);
    assert.deepEqual(d[0].tasks, ['T1', 'T2', 'T3']);
    assert.deepEqual(d[1].tasks, ['T3']);
    assert.deepEqual([d[2].tasks, d[2].hs], [['T1'], ['H3']]);
    assert.match(d[2].text, /before paging[\s\S]*refined 2026-12-04 at the checkpoint, B1/);
    assert.ok(!d.some((e) => /Cross-model|Back to spec-creator/.test(e.text)));
  });
  test('one-line template form', () => {
    const d = parseDecisions(['- **Decisions:** 2026-12-04 — Q: x → A: "y" → T2', '- **Back to spec-creator:** none']);
    assert.deepEqual(d.map((e) => e.tasks), [['T2']]);
  });
  test('a Decisions line with a note, as plan 016 writes it: the nested bullets are read (run 016 got 0)', () => {
    const d = parseDecisions([
      "- **Decisions** (the user's answers, 2026-12-10):",
      '  - Q1 = A: single-agent, as 014/015 -> T1...T3 in order.',
      '  - Q3 = A: the CASES PASSED card has no delta -> T6.',
      '  - Planner readings (accepted with the plan):',
      '    - no new route or contract field;',
      '- **Back to spec-creator:** none',
    ]);
    // Expected: three entries — Q1, Q3 and the planner readings with their sub-bullet; the sibling field is not one.
    assert.deepEqual(d.map((e) => e.tasks), [['T1', 'T2', 'T3'], ['T6'], []]);
    assert.match(d[2].text, /Planner readings[\s\S]*no new route/);
    // Expected: the note may also sit inside the bold, and the one-line form keeps its text.
    assert.deepEqual(parseDecisions(['- **Decisions (2026-12-10):** Q: x → T2']).map((e) => e.text), ['- Q: x → T2']);
    assert.deepEqual(parseDecisions(['- **Decisions** (note): Q: x → T4']).map((e) => e.tasks), [['T4']]);
  });
  test('decisionsFor: those naming one of the tasks, plus those naming no task and no H item', () => {
    const d = [...plan().decisions, { text: 'general', tasks: [], hs: [] }, { text: 'tests only', tasks: [], hs: ['H1'] }];
    assert.deepEqual(decisionsFor(d, ['T3']).map((e) => e.text.slice(0, 40)), [d[0], d[1], d[3]].map((e) => e.text.slice(0, 40)));
  });
  test('implementer slice carries the decisions of its tasks only', () => {
    const t3 = sliceTasks(plan(), spec(), ['T3'], meta);
    assert.match(t3, /## Plan §12 — decisions for these tasks[^\n]*\n- 2026-12-04 — Q: execution mode/);
    assert.match(t3, /samples\.empty/);
    assert.ok(!t3.includes('before paging'));
    assert.match(sliceTasks(plan(), spec(), ['T1'], meta), /`total_count` counts rows before paging/);
  });
  test('handoff slice carries every decision and the planner\'s test-writer note', () => {
    const out = sliceHandoff(plan(), spec(), meta);
    assert.match(out, /## Plan §12 — decisions/);
    assert.match(out, /before paging[\s\S]*refined 2026-12-04 at the checkpoint, B1/);
    assert.match(out, /samples\.empty/);
    assert.match(out, /Note: int = `server\/test\/samples\.it\.test\.ts`/);
  });
  test('a plan without §12 says none', () => {
    const p = parsePlan(planText.split('## 12.')[0], PLAN_REL);
    assert.deepEqual(p.decisions, []);
    assert.match(sliceHandoff(p, spec(), meta), /## Plan §12 — decisions[^\n]*\nnone\n/);
  });
});

describe('test-writer sides (retro 006)', () => {
  const meta = { planPath: PLAN_REL, specPath: SPEC_REL };
  test('items go to the sides of the tasks citing them; integration-only items to the server', () => {
    assert.deepEqual(handoffSides(plan()), { server: ['H1', 'H2', 'H3'], client: ['H2'] });
  });
  test('a side slice: only its items, an item of both sides marked, only its Owns', () => {
    const out = sliceHandoff(plan(), spec(), meta, { side: 'client' });
    assert.match(out, /^# Handoff slice — Plan 006 \(test-writer · client\)/);
    assert.match(out, /Your side: client — test files only in client\/src/);
    assert.match(out, /- \*\*H2\*\* → AC-2 — unit — empty state text \(both sides\)/);
    assert.ok(!out.includes('**H1**') && !out.includes('**H3**'));
    assert.match(out, /- T3: `client\/src\/app\/samples\/\*\*`/);
    assert.ok(!out.includes('- T1:'));
    assert.match(out, /before paging/, 'decisions are not filtered by side');
  });
  test('an item no task explains goes to the sides the plan touches, not to every side', () => {
    const serverOnly = plan().tasks.filter((t) => t.id !== 'T3');
    const h = { id: 'H9', text: '**H9** → AC-9 — unit — x', ids: ['AC-9'] };
    assert.deepEqual(itemSides(h, serverOnly), ['server']);
    assert.deepEqual(itemSides(h, plan().tasks), ['server', 'client']);
    assert.deepEqual(handoffSides({ ...plan(), tasks: serverOnly, handoff: [h] }), { server: ['H9'] });
  });
  test('agent-runner code and its colocated tests belong to the server side', () => {
    const runner = [{ id: 'T1', ids: ['AC-1'], owns: ['agent-runner/src/run.ts'] }];
    assert.deepEqual(itemSides({ id: 'H1', text: 'unit — x', ids: ['AC-1'] }, runner), ['server']);
    assert.match(TEST_SIDES.server.tests, /agent-runner\/src\/\*\*\/\*\.test\.ts/);
  });
  test('an unknown side throws', () => {
    assert.throws(() => sliceHandoff(plan(), spec(), meta, { side: 'e2e' }), /unknown side 'e2e'/);
  });
});

describe('checks that need the running stack', () => {
  test('§9: tagged, curl and browser lines are stack checks and count as manual', () => {
    const { s9 } = plan();
    assert.equal(s9.stack.length, 2);
    assert.match(s9.stack[1], /^manual \(stack\): `curl -s http:\/\/localhost:3001\/samples`/);
  });
  test('a task whose Verify needs the stack gets a warning', () => {
    const p = parsePlan(planText.replace('- **Verify:** `pnpm -C client typecheck`', '- **Verify:** `pnpm -C client typecheck` · `curl -s localhost:3001/samples`'), PLAN_REL);
    assert.equal(p.tasks[2].stack, true);
    assert.equal(p.tasks[0].stack, false);
    const r = preflightReport({ plan: p, spec: spec(), specPath: SPEC_REL });
    assert.match(r.warnings.join('\n'), /T3 Verify\/Acceptance needs the running stack/);
  });
});

describe('§9 checks that are not vitest or typecheck (retro 008/009)', () => {
  const NFR8 = "git diff --name-only main -- '*package.json' '*pnpm-lock.yaml' '*package-lock.json'";
  const DEPCRUISE = 'pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs';
  const withS9 = (extra, handoff = '') => parsePlan(planText.replace('## 10. Handoff', `${extra}\n\n## 10. Handoff`).replace('- plan-verifier: the spec', `${handoff}\n- plan-verifier: the spec`), PLAN_REL);

  test('splitCommand: quotes kept as one argument, shell operators refused', () => {
    assert.deepEqual(splitCommand(NFR8), ['git', 'diff', '--name-only', 'main', '--', '*package.json', '*pnpm-lock.yaml', '*package-lock.json']);
    assert.deepEqual(splitCommand('git grep "a b" -- x'), ['git', 'grep', 'a b', '--', 'x']);
    for (const bad of ['git diff | cat', 'git diff && rm x', 'git diff > out', 'echo `id`', 'echo $(id)', "git diff 'open"]) assert.equal(splitCommand(bad), null, bad);
  });
  test('only read-only git and the depcruise gate may run', () => {
    assert.equal(notRunnable(splitCommand(NFR8)), null);
    assert.equal(notRunnable(splitCommand('git diff --no-index a.ts b.ts')), null);
    assert.equal(notRunnable(splitCommand(DEPCRUISE)), null);
    assert.match(notRunnable(splitCommand('git checkout main')), /git checkout is not on the read-only list/);
    assert.match(notRunnable(splitCommand('git diff --output=x.txt main')), /writes or opens a pager/);
    assert.match(notRunnable(splitCommand('git -c core.pager=x diff')), /not on the read-only list/);
    assert.match(notRunnable(splitCommand('pnpm -C server db:generate')), /pnpm is not on the read-only list/);
    assert.match(notRunnable(splitCommand('bash scripts/e2e.sh')), /bash is not on the read-only list/);
    assert.match(notRunnable(splitCommand('git diff a | cat')), /not a plain command/);
  });
  test('depcruise may not write a file: --output-to and -f in every form are refused', () => {
    for (const w of ['--output-to x.txt', '--output-to=x.txt', '-f x.txt', '-fx.txt']) {
      assert.match(notRunnable(splitCommand(`${DEPCRUISE} ${w}`)), /^depcruise with (--output-to|-f)\S* writes a file$/, w);
    }
    assert.equal(notRunnable(splitCommand(`${DEPCRUISE} --focus src/modules --output-type err`)), null);
  });
  /** The checks of the lines a test adds: those after the fixture's own two manual lines. */
  const added = (p) => p.s9.checks.slice(plan().s9.checks.length);

  test('the fixture §9 has suites and manual lines only: nothing to run, the manual lines listed', () => {
    assert.deepEqual(plan().s9.checks.map((c) => [c.cmd, c.line, c.skip]), [
      [null, 'manual: open /samples in the browser and take a screenshot', 'a manual check — a person does it'],
      [null, 'manual (stack): `curl -s http://localhost:3001/samples` returns the seeded rows', 'a manual check — a person does it'],
    ]);
  });
  test('a git diff and the depcruise gate in §9 become checks with what the plan expects of them', () => {
    const p = withS9(`- NFR-1: \`${NFR8}\` prints nothing\n- \`${DEPCRUISE}\`: 0 errors, ≤ 20 warnings\n- \`git diff --no-index server/a.ts client/a.ts\` prints nothing`);
    assert.deepEqual(added(p).map((c) => [c.cmd, c.expect, c.skip]), [
      [NFR8, { kind: 'empty' }, null],
      [DEPCRUISE, { kind: 'violations', errors: 0, warnings: 20 }, null],
      ['git diff --no-index server/a.ts client/a.ts', { kind: 'empty' }, null],
    ]);
    assert.deepEqual(added(p)[0].ids, ['NFR-1']);
  });
  test('suites, this run itself (`checks.mjs baseline` / `full`) and bare file names are not checks', () => {
    const p = withS9('- `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude \'**/*.it.test.ts\'`\n- Baseline: OLD failures (`checks.mjs baseline`), see `server/INSIGHTS.md`\n- `node .claude/skills/run-plan/scripts/checks.mjs full --plan p`');
    assert.deepEqual(added(p), []);
  });
  test('suiteOf: the typecheck and vitest commands `full` runs itself, and nothing that only looks like one', () => {
    const of = (cmd) => { const s = suiteOf(cmd); return s && [s.pkg, s.it]; };
    assert.deepEqual(of('pnpm -C mcp-server typecheck'), ['mcp-server', false]);
    assert.deepEqual(of('pnpm -C mcp-server test'), ['mcp-server', false]);
    assert.deepEqual(of('npm --prefix reviewer-core run typecheck'), ['reviewer-core', false]);
    assert.deepEqual(of('npm --prefix reviewer-core test'), ['reviewer-core', false]);
    assert.deepEqual(of('npm --prefix e2e run typecheck'), ['e2e', false]);
    assert.deepEqual(of("pnpm -C server exec vitest run --exclude '**/*.it.test.ts'"), ['server', false]);
    assert.deepEqual(of('pnpm -C server exec vitest run .it.test'), ['server', true]);
    assert.deepEqual(of('pnpm -C server test'), ['server', true]);
    for (const no of ['pnpm -C server test:e2e', 'npm --prefix e2e test', 'pnpm -C server exec vitest bench', 'pnpm -C other test', 'pnpm -r test']) assert.equal(of(no), null, no);
  });
  test('a package whose suite §9 names is checked even when no task owns it (plans 018, 020: mcp-server)', () => {
    assert.deepEqual(planPackages(plan()), ['server', 'client']);
    const p = withS9('- Contract readers: `pnpm -C mcp-server typecheck` · `pnpm -C mcp-server test`');
    assert.deepEqual(planPackages(p), ['server', 'client', 'mcp-server']);
    assert.deepEqual(preflightReport({ plan: p, spec: spec() }).packages, ['server', 'client', 'mcp-server']);
    assert.deepEqual(added(p), [], 'it runs as a suite, not as a check');
  });
  test('a suite this run leaves out is NOT RUN: --packages without it, integration tests without --it', () => {
    const { suites } = withS9('- NFR-1: `pnpm -C mcp-server test` · `pnpm -C server exec vitest run .it.test` (Docker)').s9;
    const left = (opts) => uncoveredSuites(suites, opts).map((c) => [c.cmd, c.ids, c.skip]);
    assert.deepEqual(left({ packages: ['server', 'client', 'mcp-server'], it: true }), []);
    assert.deepEqual(left({ packages: ['server', 'client'], it: false }), [
      ['pnpm -C mcp-server test', ['NFR-1'], "mcp-server is not in this run's --packages"],
      ['pnpm -C server exec vitest run .it.test', ['NFR-1'], 'integration tests are off in this run — pass --it (Docker)'],
    ]);
  });
  test('a §9 line without a known command is listed with its text, whatever its form', () => {
    const p = withS9([
      '- Boundary (AC-2): the command of the spec with `HEAD` in place of `main...HEAD` prints nothing.',
      '', 'Stack: the web app on its own port.',
      '', '| What | How |', '|------|-----|', '| types | `pnpm -C server typecheck` |', '| looks | by eye |',
    ].join('\n'));
    assert.deepEqual(added(p).map((c) => [c.cmd, c.line.slice(0, 16), c.ids]), [
      [null, 'Boundary (AC-2):', ['AC-2']],
      [null, 'Stack: the web a', []],
      [null, 'What | How |', []],
      [null, 'looks | by eye |', []],
    ]);
    assert.ok(added(p).every((c) => /^no command the script knows/.test(c.skip)));
  });
  test('a manual or stack line is listed once, with the bullets under it; its commands never run', () => {
    const p = withS9('- manual (stack): `git status --short` after the refresh:\n  - PR #1: one row\n  - `git diff main` is empty\n- open `x` at http://localhost:3000 - `git log`');
    assert.deepEqual(added(p).map((c) => [c.cmd, c.line.slice(0, 14), c.skip]), [
      [null, 'manual (stack)', 'a manual check — a person does it'],
      [null, 'open `x` at ht', 'needs the running stack — a person does it'],
    ]);
  });
  test('nested bullets: the introducing line is not a check, each bullet under it is; a wrapped command is whole', () => {
    const p = withS9('- Gates:\n  - `git diff --name-only\n    main -- docs` prints\n    nothing\n  - ask the owner\n- `cd client && pnpm test` · `CI=1 pnpm -C client test`');
    assert.deepEqual(added(p).map((c) => [c.cmd ?? c.line, c.expect?.kind ?? null, Boolean(c.skip)]), [
      ['git diff --name-only main -- docs', 'empty', false],
      ['ask the owner', null, true],
      ['cd client && pnpm test', null, true],
      ['CI=1 pnpm -C client test', null, true],
    ]);
  });
  test('a command that may not run is listed with the reason, not dropped', () => {
    const p = withS9('- `pnpm -C server db:generate` prints nothing\n- `docker compose ps` lists the db');
    assert.deepEqual(added(p).map((c) => c.cmd), ['pnpm -C server db:generate', 'docker compose ps']);
    assert.ok(added(p).every((c) => /not on the read-only list/.test(c.skip)));
  });
  test('a check-type §10 item takes the H number of the §9 line that cites its IDs (H21 / NFR-8)', () => {
    const p = withS9(`- NFR-1: \`${NFR8}\` prints nothing`, '- test-writer: **H4** NFR-1 · check · §9 command');
    assert.deepEqual(added(p).map((c) => c.hs), [['H4']]);
  });
  test('a check-type item with a command of its own is a check; one that no §9 line backs is listed without a command', () => {
    const own = withS9('', '- test-writer: **H4** NFR-1 · check · `git diff --name-only main -- docs` prints nothing');
    assert.deepEqual(added(own).map((c) => [c.cmd, c.hs]), [['git diff --name-only main -- docs', ['H4']]]);
    const lost = withS9('', '- test-writer: **H4** NFR-1 · check · §9 command');
    assert.deepEqual(added(lost).map((c) => [c.cmd, c.hs, c.skip]), [[null, ['H4'], 'no §9 command cites NFR-1']]);
  });
  test('an item of another level is not a check item', () => {
    const p = withS9('', '- test-writer: **H4** NFR-1 · unit · check the empty state');
    assert.deepEqual(added(p), []);
  });
});

describe('owned paths', () => {
  test('file, folder with and without slash, glob', () => {
    assert.ok(ownsMatch('server/src/a.ts', 'server/src/a.ts'));
    assert.ok(ownsMatch('server/src/m/x.ts', 'server/src/m/'));
    assert.ok(ownsMatch('server/src/m/x.ts', 'server/src/m'));
    assert.ok(!ownsMatch('server/src/mx/y.ts', 'server/src/m'));
    assert.ok(ownsMatch('client/src/app/samples/page.tsx', 'client/src/app/samples/**'));
    assert.ok(ownsMatch('client/src/app/samples/x/Y.tsx', 'client/src/app/samples/**/*.tsx'));
    assert.ok(!ownsMatch('client/src/app/other/page.tsx', 'client/src/app/samples/**'));
    assert.ok(ownsMatch('server\\src\\a.ts', './server/src/a.ts'));
  });
  test('db:generate owns new migrations; untraced lists the rest', () => {
    const { tasks } = plan();
    const changed = ['server/src/modules/samples/routes.ts', 'server/src/db/migrations/0009_x.sql', 'server/src/other.ts', 'server/test/samples.test.ts', 'docs/plans/006-sample-feature.md'];
    assert.deepEqual(ownedBy(changed, [tasks[1]]), ['server/src/db/migrations/0009_x.sql']);
    assert.deepEqual(untraced(changed, tasks, { exclude: ['docs/plans/006-sample-feature.md'] }), ['server/src/other.ts', 'server/test/samples.test.ts']);
    assert.deepEqual(untraced(changed, tasks, { exclude: ['docs/plans/006-sample-feature.md'], allowTests: true }), ['server/src/other.ts']);
  });
  test('--allow-tests also lets a package INSIGHTS.md append through, and only that (retro 009)', () => {
    const { tasks } = plan();
    const changed = ['server/INSIGHTS.md', 'client/INSIGHTS.md', 'reviewer-core/INSIGHTS.md', 'mcp-server/INSIGHTS.md', 'agent-runner/INSIGHTS.md', 'server/src/INSIGHTS.md', 'docs/INSIGHTS.md', 'INSIGHTS.md', 'server/src/other.ts'];
    assert.deepEqual(untraced(changed, tasks, { allowTests: true }), ['server/src/INSIGHTS.md', 'docs/INSIGHTS.md', 'INSIGHTS.md', 'server/src/other.ts']);
    assert.equal(untraced(changed, tasks).length, changed.length, 'without --allow-tests every one is untraced');
  });
  test('--allow-tests lets agent-runner tests through, not its code', () => {
    const changed = ['agent-runner/src/run.test.ts', 'agent-runner/src/ci/x.test.ts', 'agent-runner/src/run.ts', 'agent-runner/vitest.config.ts'];
    assert.deepEqual(untraced(changed, [], { allowTests: true }), ['agent-runner/src/run.ts', 'agent-runner/vitest.config.ts']);
  });
  test('TEST_PATHS equals the list in the agent-guard hook', () => {
    const guard = readFileSync(new URL('../../../hooks/agent-guard.mjs', import.meta.url), 'utf8');
    const block = guard.match(/const TEST_PATHS = \[([\s\S]*?)\n\];/)[1];
    const hook = block.split(/\r?\n/).map((l) => l.trim().match(/^(\/.*\/),/)?.[1]).filter(Boolean);
    assert.deepEqual(TEST_PATHS.map(String), hook);
  });
  test('groups: disjoint ok; an overlap or a cross-group dependency is named', () => {
    const { tasks } = plan();
    assert.deepEqual(groupsDisjoint(tasks), { ok: true, conflicts: [] });
    const overlap = tasks.map((t) => (t.id === 'T3' ? { ...t, owns: ['server/src/modules/samples/routes.ts'] } : t));
    assert.match(groupsDisjoint(overlap).conflicts[0], /Owns overlap: T1/);
    const dep = tasks.map((t) => (t.id === 'T3' ? { ...t, dependsOn: ['T1'] } : t));
    assert.match(groupsDisjoint(dep).conflicts[0], /T3 \(B\) depends on T1 \(A\)/);
  });
  test('packages in check order; reviewer-core adds server and agent-runner', () => {
    assert.deepEqual(packagesOf(['client/src/x.ts', 'reviewer-core/src/y.ts', 'docs/z.md']), ['reviewer-core', 'server', 'client', 'agent-runner']);
    assert.deepEqual(packagesOf(['e2e/run.ts', 'agent-runner/src/run.ts']), ['agent-runner', 'e2e']);
  });
});

describe('preflightReport', () => {
  const base = () => ({ plan: plan(), spec: spec(), specPath: SPEC_REL });
  test('approved plan and spec, disjoint groups → OK and parallel', () => {
    const r = preflightReport(base());
    assert.equal(r.result, 'OK');
    assert.deepEqual(r.run, { A: ['T1', 'T2'], B: ['T3'] });
    assert.deepEqual(r.packages, ['server', 'client']);
    assert.deepEqual(r.notCited, []);
    assert.ok(r.blockers.length === 0);
  });
  test('draft plan, draft spec, open marker, wrong ID → BLOCKED with every reason', () => {
    const p = { ...plan(), status: 'draft' };
    const s = { ...spec(), status: 'draft', specId: 'SPEC-other', clarifications: [{ line: 7, text: 'x' }] };
    const r = preflightReport({ plan: p, spec: s, specPath: SPEC_REL });
    assert.equal(r.result, 'BLOCKED');
    assert.equal(r.blockers.length, 4);
  });
  test('legacy plan without a spec → BLOCKED', () => {
    const r = preflightReport({ plan: { ...plan(), specId: null }, spec: null });
    assert.match(r.blockers[0], /names no spec/);
  });
  test('dirty tree → DECISION; --accept-dirty → OK', () => {
    assert.equal(preflightReport({ ...base(), dirty: ['README.md'] }).result, 'DECISION');
    assert.equal(preflightReport({ ...base(), dirty: ['README.md'], acceptDirty: true }).result, 'OK');
  });
  test('mode=single or an overlap → sequential with the reason', () => {
    const single = preflightReport({ ...base(), modeFlag: 'single' });
    assert.deepEqual(single.run, { single: ['T1', 'T2', 'T3'] });
    assert.equal(single.reason, 'mode=single');
    const p = plan();
    p.tasks = p.tasks.map((t) => (t.id === 'T3' ? { ...t, owns: ['server/src/modules/samples/'] } : t));
    const r = preflightReport({ plan: p, spec: spec(), specPath: SPEC_REL });
    assert.equal(r.parallel, false);
    assert.match(r.reason, /Owns overlap/);
  });
  test('the console report stays short and ends with the verdict', () => {
    const lines = formatPreflight(preflightReport(base()), { plan: plan(), spec: spec(), planPath: PLAN_REL, specPath: SPEC_REL });
    assert.ok(lines.length <= 15);
    assert.match(lines.at(-1), /^result {2}OK/);
    assert.match(lines.join('\n'), /parallel: A \[T1, T2\] ∥ B \[T3\]/);
    assert.match(lines.join('\n'), /\nstack {3}2 manual checks need the running stack \(\.\/scripts\/dev\.sh; Docker for e2e\): manual: open \/samples/);
    assert.match(lines.join('\n'), /\ntests {3}2 test-writers in parallel: server 3 H ∥ client 1 H \(1 in both\)/);
  });
  test('the report stays within 15 lines with many warnings', () => {
    const r = { ...preflightReport(base()), warnings: ['a', 'b', 'c', 'd', 'e'] };
    const lines = formatPreflight(r, { plan: plan(), spec: spec(), planPath: PLAN_REL, specPath: SPEC_REL });
    assert.ok(lines.length <= 15, `${lines.length} lines`);
    assert.match(lines.join('\n'), /warn {4}… \+2 more/);
  });
  test('state carries the stack checks and the §10 sides', () => {
    const r = preflightReport(base());
    assert.equal(r.stack.length, 2);
    assert.deepEqual(Object.keys(r.testSides), ['server', 'client']);
  });
});
