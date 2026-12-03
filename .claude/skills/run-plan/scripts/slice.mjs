#!/usr/bin/env node
// /run-plan briefs: print only the part of a plan (and its spec) one agent needs. Read-only.
//
//   node .claude/skills/run-plan/scripts/slice.mjs <plan.md> --tasks T1,T2   implementer: header with both
//        statuses, the tasks verbatim, the spec text of the IDs they cite (+ linked edge cases), plan §6
//   node .claude/skills/run-plan/scripts/slice.mjs <plan.md> --handoff       test-writer: §10 items, the spec
//        text they cite plus every contract C-n, Owns per task
//   node .claude/skills/run-plan/scripts/slice.mjs <plan.md> --ids AC-1,C-2  only those spec items
import { sliceTasks, sliceHandoff, sliceIds } from './plan.mjs';
import { loadPlan, die } from './io.mjs';

const args = process.argv.slice(2);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : (args[i + 1] ?? die('slice', `${name} needs a value`));
};
const planArg = args[0];
if (!planArg || planArg.startsWith('--')) die('slice', 'usage: slice.mjs <plan.md> (--tasks T1,T2 | --handoff | --ids AC-1,C-2)');

const loaded = loadPlan(planArg) ?? die('slice', `no plan file at ${planArg}`);
const { plan, planPath, spec, specPath } = loaded;
if (!spec) die('slice', `the spec named in the plan header was not found (${plan.specId ?? 'no Spec line'})`);
const meta = { planPath, specPath };
const list = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);

try {
  const tasks = flagValue('--tasks');
  const ids = flagValue('--ids');
  if (tasks) console.log(sliceTasks(plan, spec, list(tasks), meta));
  else if (args.includes('--handoff')) console.log(sliceHandoff(plan, spec, meta));
  else if (ids) console.log(sliceIds(spec, list(ids)));
  else die('slice', 'give --tasks, --handoff or --ids');
} catch (err) {
  die('slice', err.message);
}
