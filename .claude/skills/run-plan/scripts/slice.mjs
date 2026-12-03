#!/usr/bin/env node
// /run-plan briefs: the part of a plan (and its spec) one agent needs. Read-only apart from its slice file.
//
//   node .claude/skills/run-plan/scripts/slice.mjs <plan.md> --tasks T1,T2   implementer: header with both
//        statuses, the tasks verbatim, their §12 decisions, the spec text of the IDs they cite (+ linked
//        edge cases), plan §6
//   node .claude/skills/run-plan/scripts/slice.mjs <plan.md> --handoff [--side server|client]
//        test-writer: §10 items (one side's only, with --side), §12 decisions, the spec text they cite plus
//        every contract C-n, Owns per task
//   node .claude/skills/run-plan/scripts/slice.mjs <plan.md> --ids AC-1,C-2  only those spec items
//
// --agent <name> [--run <id>]: write the slice to .run-plan/<NNN or id>/slices/<name>.md and print one
// line (path, size, counts) instead of the slice — /run-plan briefs name the file, the agent reads it.
import fs from 'node:fs';
import path from 'node:path';
import { sliceTasks, sliceHandoff, sliceIds, decisionsFor, handoffSides } from './plan.mjs';
import { loadPlan, runDir, rel, die } from './io.mjs';

const args = process.argv.slice(2);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : (args[i + 1] ?? die('slice', `${name} needs a value`));
};
const planArg = args[0];
if (!planArg || planArg.startsWith('--')) {
  die('slice', 'usage: slice.mjs <plan.md> (--tasks T1,T2 | --handoff [--side server|client] | --ids AC-1,C-2) [--agent <name>] [--run <id>]');
}

const loaded = loadPlan(planArg) ?? die('slice', `no plan file at ${planArg}`);
const { plan, planPath, spec, specPath } = loaded;
if (!spec) die('slice', `the spec named in the plan header was not found (${plan.specId ?? 'no Spec line'})`);
const meta = { planPath, specPath };
const list = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);

const agent = flagValue('--agent');
if (agent !== null && !/^[A-Za-z0-9][\w.-]*$/.test(agent)) die('slice', `--agent takes a file name (letters, digits, . _ -), got '${agent}'`);

let text;
let counts;
try {
  const tasks = flagValue('--tasks');
  const ids = flagValue('--ids');
  const side = flagValue('--side');
  if (tasks) {
    const taskIds = list(tasks);
    text = sliceTasks(plan, spec, taskIds, meta);
    counts = `tasks ${taskIds.join(', ')} · §12 decisions ${decisionsFor(plan.decisions, taskIds).length}`;
  } else if (args.includes('--handoff')) {
    text = sliceHandoff(plan, spec, meta, { side });
    const hs = side ? (handoffSides(plan)[side] ?? []) : plan.handoff.map((h) => h.id);
    counts = `H ${hs.length} of ${plan.handoff.length}${side ? ` (${side})` : ''} · §12 decisions ${plan.decisions.length}`;
  } else if (ids) {
    text = sliceIds(spec, list(ids));
    counts = `ids ${list(ids).join(', ')}`;
  } else die('slice', 'give --tasks, --handoff or --ids');
} catch (err) {
  die('slice', err.message);
}

if (agent === null) {
  console.log(text);
} else {
  const id = flagValue('--run') ?? plan.nnn ?? die('slice', 'cannot tell the plan number from its file name — pass --run <id>');
  const file = path.join(runDir(id), 'slices', `${agent}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${text}\n`);
  console.log(`slice ${rel(file)} · ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB · ${counts}`);
}
