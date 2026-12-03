// Deterministic checks for plan.mjs — no LLM, no git, no files written.
//
//   node --test .claude/skills/run-plan/scripts/plan.test.mjs

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  idsIn, parsePlan, parseSpec, specCandidates, specText, sliceTasks, sliceHandoff,
  ownsMatch, ownedBy, untraced, groupsDisjoint, packagesOf, preflightReport, formatPreflight, runsIntegration,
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
    assert.equal(p.s9.manual, 1);
    assert.match(p.contracts, /Sample/);
  });
  test('integration tests in §9: an exclude does not count, a run of .it.test does', () => {
    assert.equal(runsIntegration("`pnpm -C server exec vitest run --exclude '**/*.it.test.ts'`"), false);
    assert.equal(runsIntegration('`pnpm -C server exec vitest run .it.test` (Docker)'), true);
    assert.equal(runsIntegration('`pnpm -C server test`'), true);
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
  test('groups: disjoint ok; an overlap or a cross-group dependency is named', () => {
    const { tasks } = plan();
    assert.deepEqual(groupsDisjoint(tasks), { ok: true, conflicts: [] });
    const overlap = tasks.map((t) => (t.id === 'T3' ? { ...t, owns: ['server/src/modules/samples/routes.ts'] } : t));
    assert.match(groupsDisjoint(overlap).conflicts[0], /Owns overlap: T1/);
    const dep = tasks.map((t) => (t.id === 'T3' ? { ...t, dependsOn: ['T1'] } : t));
    assert.match(groupsDisjoint(dep).conflicts[0], /T3 \(B\) depends on T1 \(A\)/);
  });
  test('packages in check order; reviewer-core adds server', () => {
    assert.deepEqual(packagesOf(['client/src/x.ts', 'reviewer-core/src/y.ts', 'docs/z.md']), ['reviewer-core', 'server', 'client']);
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
  });
});
