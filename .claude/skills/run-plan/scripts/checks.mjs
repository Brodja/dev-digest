#!/usr/bin/env node
// /run-plan checks: typecheck and vitest with compact output, classified NEW/OLD against one baseline,
// plus the changed-file bookkeeping the orchestrator and the agents share. Node builtins only.
//
//   node .claude/skills/run-plan/scripts/checks.mjs <command> (--plan <plan.md> | --run <id>) [options]
//
//   baseline [--packages a,b] [--it]   typecheck + unit tests of the packages → .run-plan/<id>/baseline.json
//   related  (--tasks T1,T2 | --files <f…> | --changed | --delta) [--it]
//                                      per package: typecheck + `vitest related` on the changed files
//   full     [--packages a,b] [--it]   per package: typecheck + the whole unit suite, then the plan's other §9
//                                      checks (read-only git diffs, depcruise, check-type H items) — fresh §9 evidence;
//                                      a §9 line it does not run is a NOT RUN line with the reason
//                                      (packages without --packages: the tasks' Owns + the suites §9 names)
//   changed                            files changed since the run started (minus the files dirty at start)
//   owns     [--tasks T1,T2] [--allow-tests]   changed files no task's Owns covers (exit 1 if any);
//                                      --allow-tests also lets test paths and <package>/INSIGHTS.md through
//   snapshot                           content hashes of the changed files → snapshots/<n>.json
//   delta                              files changed since the last snapshot
//
// The whole output of every run goes to .run-plan/<id>/logs/; the console gets one line per check and up
// to five NEW failures. `--it` adds the server's Postgres integration tests (Docker); without it they are
// excluded. Packages run from their own folder (spawn cwd, not a shell `cd`, which breaks fnm in Bash).
// Exit 0 = no NEW or unclassified failure, nothing untraced · 1 = there is · 2 = usage or setup error.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ownedBy, untraced, planPackages, uncoveredSuites, normPath } from './plan.mjs';
import { parseVitestJson, parseTsc, classify, formatCheck, diffSnapshots, judgeCheck, formatExtra } from './results.mjs';
import { ROOT, rel, git, loadPlan, runDir, readJson, writeJson, die as dieWith } from './io.mjs';

const die = (msg) => dieWith('checks', msg);

const PACKAGES = {
  'reviewer-core': { pm: 'npm', tests: true },
  server: { pm: 'pnpm', tests: true },
  client: { pm: 'pnpm', tests: true },
  'mcp-server': { pm: 'pnpm', tests: true },
  'agent-runner': { pm: 'pnpm', tests: true },
  e2e: { pm: 'npm', tests: false },
};
const ORDER = Object.keys(PACKAGES);

// ------------------------------------------------------------------------------------ arguments

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = { files: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (['--plan', '--run', '--packages', '--tasks'].includes(a)) {
      opts[a.slice(2)] = rest[++i] ?? die(`${a} needs a value`);
    } else if (a === '--files') {
      while (rest[i + 1] && !rest[i + 1].startsWith('--')) opts.files.push(rest[++i]);
    } else if (a === '--changed') opts.changed = true;
    else if (a === '--delta') opts.delta = true;
    else if (a === '--it') opts.it = true;
    else if (a === '--allow-tests') opts.allowTests = true;
    else die(`unknown option '${a}'`);
  }
  return { cmd, opts };
}

function context(opts) {
  if (!opts.plan && !opts.run) die('give --plan <plan.md> or --run <id>');
  const loaded = opts.plan ? (loadPlan(opts.plan) ?? die(`no plan file at ${opts.plan}`)) : null;
  const id = opts.run ?? loaded.plan.nnn ?? die('cannot tell the plan number from its file name — pass --run <id>');
  const dir = runDir(id);
  fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
  const state = readJson(path.join(dir, 'state.json'), {});
  return { id, dir, plan: loaded?.plan ?? null, state, it: !!(opts.it || state.it) };
}

const list = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);

function tasksOf(ctx, ids) {
  if (!ctx.plan) die('--tasks needs --plan');
  return list(ids).map((id) => ctx.plan.tasks.find((t) => t.id === id) ?? die(`no task ${id} in the plan`));
}

/** --packages, else the packages of the state file and of the plan (its Owns and the suites §9 names). */
function packagesFor(ctx, opts) {
  const pkgs = opts.packages ? list(opts.packages) : [...(ctx.state.packages ?? []), ...(ctx.plan ? planPackages(ctx.plan) : [])];
  if (!pkgs.length) die('no packages — pass --packages a,b');
  for (const p of pkgs) if (!PACKAGES[p]) die(`unknown package '${p}' (known: ${ORDER.join(', ')})`);
  return ORDER.filter((p) => pkgs.includes(p));
}

// ------------------------------------------------------------------------------------ changed files

/** Files changed since the run started (tracked diff + untracked), minus the files dirty at start. */
function changedFiles(ctx) {
  const base = ctx.state.startSha ?? 'HEAD';
  const tracked = git(['-c', 'core.quotePath=false', 'diff', '--name-only', '-z', base]).split('\0');
  const untrackedFiles = git(['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard', '-z']).split('\0');
  const skip = new Set(ctx.state.dirtyAtStart ?? []);
  return [...new Set([...tracked, ...untrackedFiles])].filter((p) => p && !skip.has(p) && !p.startsWith('.run-plan/')).sort();
}

function hashes(files) {
  const existing = files.filter((f) => fs.existsSync(path.join(ROOT, f)));
  const out = Object.fromEntries(files.map((f) => [f, 'deleted']));
  if (existing.length) {
    const lines = git(['hash-object', '--stdin-paths'], { input: existing.join('\n') }).trim().split('\n');
    existing.forEach((f, i) => { out[f] = lines[i]; });
  }
  return out;
}

const snapshotsDir = (ctx) => path.join(ctx.dir, 'snapshots');

function lastSnapshot(ctx) {
  const dir = snapshotsDir(ctx);
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)) : [];
  if (!names.length) return null;
  const n = Math.max(...names.map((x) => Number.parseInt(x, 10)));
  return { n, files: readJson(path.join(dir, `${n}.json`), {}) };
}

function deltaFiles(ctx) {
  const prev = lastSnapshot(ctx) ?? die('no snapshot yet — run `checks.mjs snapshot` before the fix round');
  const d = diffSnapshots(prev.files, hashes(changedFiles(ctx)));
  return { n: prev.n, ...d, all: [...d.changed, ...d.added, ...d.removed].sort() };
}

// ------------------------------------------------------------------------------------ runners

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

function runTypecheck(ctx, pkg, tag) {
  const pnpm = PACKAGES[pkg].pm === 'pnpm';
  const label = pnpm ? `pnpm -C ${pkg} typecheck` : `npm --prefix ${pkg} run typecheck`;
  const r = spawnSync(pnpm ? 'pnpm typecheck' : 'npm run typecheck', {
    cwd: path.join(ROOT, pkg), shell: true, encoding: 'utf8', maxBuffer: 256 << 20,
  });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`;
  const log = path.join(ctx.dir, 'logs', `${tag}-${pkg}-typecheck.log`);
  fs.writeFileSync(log, `$ ${label}\n${output}`);
  const exit = r.status ?? 1;
  let failures = parseTsc(output);
  if (exit !== 0 && failures.length === 0) {
    failures = [{ key: `${pkg}: typecheck did not run`, where: '', message: `exit ${exit}, no tsc error lines — ${rel(log)}` }];
  }
  return { pkg, kind: 'typecheck', label, exit, failures, summary: `${failures.length} error${failures.length === 1 ? '' : 's'}`, log: rel(log) };
}

function runVitest(ctx, pkg, tag, { files = null, it = false } = {}) {
  const cwd = path.join(ROOT, pkg);
  const bin = path.join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
  const pnpm = PACKAGES[pkg].pm === 'pnpm';
  const args = files ? ['related', '--run', '--passWithNoTests'] : ['run'];
  if (pkg === 'server' && !it) args.push('--exclude', '**/*.it.test.ts');
  const label = `${pnpm ? `pnpm -C ${pkg} exec` : `npm --prefix ${pkg} exec`} vitest ${args.join(' ')}${files ? ` <${files.length} file${files.length === 1 ? '' : 's'}>` : ''}`;
  if (!fs.existsSync(bin)) {
    const failures = [{ key: `${pkg}: vitest not installed`, where: '', message: `${rel(bin)} missing — install the package first` }];
    return { pkg, kind: 'vitest', label, exit: 2, failures, summary: 'not run', log: '' };
  }
  const json = path.join(ctx.dir, 'logs', `${tag}-${pkg}-vitest.json`);
  const log = path.join(ctx.dir, 'logs', `${tag}-${pkg}-vitest.log`);
  args.push('--reporter=default', '--reporter=json', `--outputFile.json=${json}`, ...(files ?? []));
  const r = spawnSync(process.execPath, [bin, ...args], {
    cwd, encoding: 'utf8', maxBuffer: 256 << 20, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  });
  fs.writeFileSync(log, `$ ${label}\n${files ? `files: ${files.join(' ')}\n` : ''}${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`);
  const exit = r.status ?? 1;
  const report = readJson(json);
  if (!report) {
    if (exit === 0) return { pkg, kind: 'vitest', label, exit, failures: [], summary: files ? 'no related tests' : 'no tests', log: rel(log) };
    const failures = [{ key: `${pkg}: vitest produced no report`, where: '', message: `exit ${exit} — ${rel(log)}` }];
    return { pkg, kind: 'vitest', label, exit, failures, summary: 'no report', log: rel(log) };
  }
  const v = parseVitestJson(report, cwd);
  return {
    pkg, kind: 'vitest', label, exit, failures: v.failures, log: rel(log),
    summary: `${v.files} file${v.files === 1 ? '' : 's'} · ${v.passed} passed · ${v.failed} failed · ${v.skipped} skipped`,
  };
}

/**
 * One §9 check that is not a typecheck or unit suite (plan.mjs `extraChecks`): read-only git or depcruise,
 * run without a shell (git) or through pnpm's shim (depcruise, arguments already vetted). The output goes to
 * logs/; the verdict is judged against what the plan says it must show.
 */
function runExtra(ctx, check, tag, i) {
  if (check.skip) return { ...check, verdict: 'NOT RUN', detail: check.skip, log: '' };
  const [exe, ...args] = check.argv;
  const viaShell = exe === 'pnpm'; // pnpm is a .cmd shim on Windows
  const r = viaShell
    ? spawnSync(check.argv.join(' '), { cwd: ROOT, shell: true, encoding: 'utf8', maxBuffer: 256 << 20, timeout: 300_000 })
    : spawnSync(exe, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 << 20, timeout: 300_000 });
  const stdout = (r.stdout ?? '').replace(/\r/g, '');
  const stderr = `${(r.stderr ?? '').replace(/\r/g, '')}${r.error ? `\n${r.error.message}` : ''}`;
  const log = path.join(ctx.dir, 'logs', `${tag}-check-${i + 1}.log`);
  fs.writeFileSync(log, `$ ${check.cmd}\n${stdout}${stderr}`);
  const j = judgeCheck(check.expect, { exit: r.status ?? 1, stdout, stderr });
  return { ...check, ...j, log: rel(log) };
}

/**
 * The plan's §9 checks besides the suites of `pkgs`, run now (only `full` does this: it is the verifier's
 * evidence). What the script leaves out — a suite of another package included — is a NOT RUN line.
 */
function runExtras(ctx, pkgs) {
  const tag = stamp();
  const checks = [...uncoveredSuites(ctx.plan.s9.suites, { packages: pkgs, it: ctx.it }), ...ctx.plan.s9.checks];
  return checks.map((c, i) => runExtra(ctx, c, tag, i));
}

// ------------------------------------------------------------------------------------ reporting

function baselineKeys(ctx, pkg, kind) {
  return readJson(path.join(ctx.dir, 'baseline.json'), null)?.packages?.[pkg]?.[kind]?.keys ?? null;
}

function report(ctx, results, extras = null) {
  let n = 0;
  let o = 0;
  let u = 0;
  for (const r of results) {
    const cls = classify(r.failures, baselineKeys(ctx, r.pkg, r.kind));
    n += cls.NEW.length;
    o += cls.OLD.length;
    u += cls.unclassified.length;
    for (const line of formatCheck({ ...r, cls })) console.log(line);
  }
  const count = (v) => (extras ?? []).filter((x) => x.verdict === v).length;
  for (const x of extras ?? []) console.log(formatExtra(x));
  const tally = extras?.length ? ` · §9 checks PASS ${count('PASS')} · FAIL ${count('FAIL')} · INFO ${count('INFO')} · NOT RUN ${count('NOT RUN')}` : '';
  console.log(`result: NEW ${n} · OLD ${o}${u ? ` · unclassified ${u} (no baseline)` : ''}${tally} · logs ${rel(path.join(ctx.dir, 'logs'))}/`);
  return n + u + count('FAIL') > 0 ? 1 : 0;
}

/** Per package: typecheck, then either `vitest related <its files>` or the whole unit suite. */
function runPackages(ctx, plan) {
  const tag = stamp();
  const results = [];
  for (const { pkg, files } of plan) {
    results.push(runTypecheck(ctx, pkg, tag));
    if (PACKAGES[pkg].tests && files !== undefined && (files === null || files.length)) {
      results.push(runVitest(ctx, pkg, tag, { files, it: ctx.it }));
    }
  }
  return results;
}

// ------------------------------------------------------------------------------------ commands

const { cmd, opts } = parseArgs(process.argv.slice(2));
if (!cmd) die('usage: checks.mjs <baseline|related|full|changed|owns|snapshot|delta> (--plan <plan.md> | --run <id>) [options]');
const ctx = context(opts);

switch (cmd) {
  case 'baseline': {
    const pkgs = packagesFor(ctx, opts);
    console.log(`checks baseline · run ${ctx.id} · ${pkgs.join(', ')}${ctx.it ? ' · with integration tests' : ''}`);
    const results = runPackages(ctx, pkgs.map((pkg) => ({ pkg, files: null })));
    const file = path.join(ctx.dir, 'baseline.json');
    const baseline = readJson(file, { packages: {} });
    baseline.createdAt = new Date().toISOString();
    baseline.sha = git(['rev-parse', 'HEAD']).trim();
    baseline.it = ctx.it;
    for (const r of results) {
      baseline.packages[r.pkg] ??= {};
      baseline.packages[r.pkg][r.kind] = { exit: r.exit, summary: r.summary, keys: r.failures.map((f) => f.key) };
      console.log(`${r.pkg.padEnd(13)} ${r.kind.padEnd(9)} exit ${r.exit} · ${r.summary}${r.failures.length ? ` — ${r.failures.length} recorded as OLD` : ''}`);
    }
    writeJson(file, baseline);
    console.log(`baseline: ${rel(file)}`);
    break;
  }

  case 'related': {
    let files;
    if (opts.files.length) files = opts.files.map((f) => normPath(rel(path.resolve(f))));
    else if (opts.tasks) files = ownedBy(changedFiles(ctx), tasksOf(ctx, opts.tasks));
    else if (opts.changed) files = changedFiles(ctx);
    else if (opts.delta) files = deltaFiles(ctx).all;
    else die('related needs --tasks, --files, --changed or --delta');
    const code = files.filter((f) => !/\.mdx?$/i.test(f) && fs.existsSync(path.join(ROOT, f)));
    const byPkg = new Map();
    for (const f of code) {
      const top = f.split('/')[0];
      if (PACKAGES[top]) byPkg.set(top, [...(byPkg.get(top) ?? []), f.slice(top.length + 1)]);
    }
    // the server and agent-runner typechecks compile reviewer-core/src
    if (byPkg.has('reviewer-core')) for (const p of ['server', 'agent-runner']) if (!byPkg.has(p)) byPkg.set(p, []);
    const summary = [...byPkg].filter(([, fs2]) => fs2.length).map(([p, fs2]) => `${p} ${fs2.length}`).join(', ');
    console.log(`checks related · run ${ctx.id} · ${code.length} changed file${code.length === 1 ? '' : 's'}${summary ? ` (${summary})` : ''}`);
    if (!byPkg.size) {
      console.log('result: nothing to check — no changed code file in a package');
      break;
    }
    const results = runPackages(ctx, ORDER.filter((p) => byPkg.has(p)).map((pkg) => ({ pkg, files: byPkg.get(pkg) })));
    process.exitCode = report(ctx, results);
    break;
  }

  case 'full': {
    const pkgs = packagesFor(ctx, opts);
    console.log(`checks full · run ${ctx.id} · ${pkgs.join(', ')}${ctx.it ? ' · with integration tests' : ''}`);
    if (!ctx.plan) console.log('§9 checks: skipped — pass --plan to run the plan\'s git-diff, depcruise and check-type items');
    const results = runPackages(ctx, pkgs.map((pkg) => ({ pkg, files: null })));
    process.exitCode = report(ctx, results, ctx.plan ? runExtras(ctx, pkgs) : null);
    break;
  }

  case 'changed': {
    const files = changedFiles(ctx);
    console.log(`changed since ${(ctx.state.startSha ?? 'HEAD').slice(0, 7)}: ${files.length} file${files.length === 1 ? '' : 's'}`);
    for (const f of files) console.log(`  ${f}`);
    break;
  }

  case 'owns': {
    if (!ctx.plan) die('owns needs --plan');
    const files = changedFiles(ctx);
    if (opts.tasks) {
      const mine = ownedBy(files, tasksOf(ctx, opts.tasks));
      console.log(`owned by ${opts.tasks}: ${mine.length ? mine.join(', ') : 'none changed'}`);
    }
    const loose = untraced(files, ctx.plan.tasks, { allowTests: opts.allowTests });
    console.log(`untraced (no task's Owns${opts.allowTests ? ', not a test path' : ''}): ${loose.length ? '' : 'none'}`);
    for (const f of loose) console.log(`  ${f}`);
    process.exitCode = loose.length ? 1 : 0;
    break;
  }

  case 'snapshot': {
    const files = changedFiles(ctx);
    const n = (lastSnapshot(ctx)?.n ?? 0) + 1;
    writeJson(path.join(snapshotsDir(ctx), `${n}.json`), hashes(files));
    console.log(`snapshot ${n}: ${files.length} changed file${files.length === 1 ? '' : 's'} hashed`);
    break;
  }

  case 'delta': {
    const d = deltaFiles(ctx);
    console.log(`delta since snapshot ${d.n}: ${d.all.length} file${d.all.length === 1 ? '' : 's'}`);
    for (const [label, paths] of [['changed', d.changed], ['added', d.added], ['reverted or deleted', d.removed]]) {
      for (const f of paths) console.log(`  ${label.padEnd(19)} ${f}`);
    }
    break;
  }

  default:
    die(`unknown command '${cmd}'`);
}
