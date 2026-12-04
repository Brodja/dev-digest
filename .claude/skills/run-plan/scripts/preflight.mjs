#!/usr/bin/env node
// /run-plan step 0: can this plan run, and how? Read-only except for its own state file.
//
//   node .claude/skills/run-plan/scripts/preflight.mjs <plan.md> [--mode single] [--accept-dirty]
//
// Checks: plan Status approved; the spec from its header exists, is approved, has no open
// [NEEDS CLARIFICATION] and the same Spec ID; every task has Owns; multi-agent groups have disjoint Owns
// and no cross-group dependency (else the run is sequential, with the reason); the working tree is clean
// apart from the plan and the spec. Shows the §9 checks that need the running stack on their own line
// (the user may start it before the run) and how §10 splits between test-writers. On OK writes
// .run-plan/<NNN>/state.json (start SHA, run groups, packages, integration flag, stack checks, §10 items
// per test-writer side, files dirty at start).
// Exit 0 = OK · 1 = BLOCKED · 2 = needs the user's decision (dirty tree) or a usage error.
import path from 'node:path';
import { preflightReport, formatPreflight } from './plan.mjs';
import { ROOT, git, loadPlan, runDir, writeJson, dirtyPaths, die } from './io.mjs';

const args = process.argv.slice(2);
const planArg = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--mode');
const modeIdx = args.indexOf('--mode');
const modeFlag = modeIdx === -1 ? null : args[modeIdx + 1];
const acceptDirty = args.includes('--accept-dirty');
if (!planArg) die('preflight', 'usage: preflight.mjs <plan.md> [--mode single] [--accept-dirty]');
if (modeFlag && modeFlag !== 'single') die('preflight', `--mode takes only 'single', got '${modeFlag}'`);

const loaded = loadPlan(planArg);
if (!loaded) {
  console.log(`run-plan preflight\nresult  BLOCKED — no plan file at ${planArg}`);
  process.exit(1);
}
const { plan, planPath, spec, specPath } = loaded;
const allDirty = dirtyPaths().filter((p) => !p.startsWith('.run-plan/'));
const dirty = allDirty.filter((p) => p !== planPath && p !== specPath);

const report = preflightReport({ plan, spec, specPath, dirty, modeFlag, acceptDirty });
let stateNote = '';
if (report.result === 'OK') {
  const id = plan.nnn ?? die('preflight', 'cannot tell the plan number from its file name (NNN-<slug>.md)');
  const startSha = git(['rev-parse', 'HEAD']).trim();
  const file = path.join(runDir(id), 'state.json');
  writeJson(file, {
    plan: planPath,
    nnn: id,
    spec: specPath,
    specId: plan.specId,
    startSha,
    createdAt: new Date().toISOString(),
    parallel: report.parallel,
    sequentialReason: report.reason || null,
    run: report.run,
    packages: report.packages,
    it: report.it,
    manualChecks: report.manual,
    stackChecks: report.stack,
    testSides: report.testSides,
    dirtyAtStart: allDirty,
  });
  stateNote = `state ${path.relative(ROOT, file).split(path.sep).join('/')} (start ${startSha.slice(0, 7)})`;
}
for (const line of formatPreflight(report, { plan, spec, planPath, specPath, stateNote })) console.log(line);
process.exit({ OK: 0, BLOCKED: 1, DECISION: 2 }[report.result]);
