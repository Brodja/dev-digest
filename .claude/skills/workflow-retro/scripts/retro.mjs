#!/usr/bin/env node
// /workflow-retro: read session journals and/or .run-plan state and print the retro numbers.
// Read-only: it opens files and writes nothing. Output: numbers, agent / tool / model names,
// repo-relative paths and 3-token command labels — never prompt, brief or report text.
//
//   node retro.mjs --session <id|id-prefix|latest|prev> [--run-plan <NNN>] [--since <ISO>] [--until <ISO>]
//   node retro.mjs --run-plan <NNN|run folder>        (state only, no journals)
//   options: --project-dir <dir>  --repo <dir>  --prices <file>  --json
//
// --project-dir defaults to <CLAUDE_CONFIG_DIR or ~/.claude>/projects/<repo path with every
// non-alphanumeric character replaced by '-'>. With --run-plan and --session, --since defaults to one
// minute before the run's state.json createdAt.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonl, buildSession, analyzeRunPlan, suggest, formatReport, ledgerRow } from './lib.mjs';
import { parseVitestJson, parseTsc } from '../../run-plan/scripts/results.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const die = (msg) => {
  console.error(`retro: ${msg}`);
  process.exit(2);
};

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--session' && (argv[i + 1] === undefined || argv[i + 1].startsWith('--'))) o.session = 'latest'; // an empty ${CLAUDE_SESSION_ID}
    else if (/^--(session|run-plan|since|until|project-dir|repo|prices)$/.test(a)) {
      const v = argv[++i];
      if (v === undefined) die(`${a} needs a value`);
      o[a.slice(2)] = v;
    } else die(`unknown argument ${a}`);
  }
  return o;
}

const args = parseArgs(process.argv.slice(2));
if (!args.session && !args['run-plan']) die('usage: retro.mjs --session <id|latest|prev> [--run-plan <NNN>] | --run-plan <NNN> [--json]');

const repo = path.resolve(args.repo ?? path.join(HERE, '..', '..', '..', '..'));
const prices = JSON.parse(fs.readFileSync(args.prices ?? path.join(HERE, 'prices.json'), 'utf8'));
const readText = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const time = (v, name) => {
  if (v == null) return undefined;
  const t = Date.parse(v);
  if (Number.isNaN(t)) die(`${name}: not a date: ${v}`);
  return t;
};

// ── .run-plan/<NNN>/ ──────────────────────────────────────────────────────────────────────────
let rp = null;
if (args['run-plan']) {
  const v = args['run-plan'];
  const dir = /[\\/]/.test(v) ? path.resolve(v) : path.join(repo, '.run-plan', v); // a plan number or a run folder
  if (!fs.existsSync(dir)) die(`no run state at ${dir}`);
  const state = readJson(path.join(dir, 'state.json'));
  const baseline = readJson(path.join(dir, 'baseline.json'));
  const logDir = path.join(dir, 'logs');
  const logs = [];
  for (const name of fs.existsSync(logDir) ? fs.readdirSync(logDir).sort() : []) {
    const pkg = name.match(/-(client|server|reviewer-core|e2e|mcp-server|agent-runner)-/)?.[1];
    if (!pkg) continue;
    const file = path.join(logDir, name);
    if (name.endsWith('-vitest.json')) {
      const report = readJson(file);
      logs.push({ name, failures: report ? parseVitestJson(report, path.join(repo, pkg)).failures.map((f) => f.key) : [] });
    } else if (name.endsWith('-typecheck.log')) {
      logs.push({ name, failures: parseTsc(readText(file) ?? '').map((f) => f.key) });
    }
  }
  const snapDir = path.join(dir, 'snapshots');
  const snapshots = fs.existsSync(snapDir) ? fs.readdirSync(snapDir).filter((f) => f.endsWith('.json')) : [];
  const spec = state?.spec ? readText(path.join(repo, state.spec)) : null;
  const plan = state?.plan ? readText(path.join(repo, state.plan)) : null;
  rp = analyzeRunPlan({ state, summary: readText(path.join(dir, 'summary.md')), logs, baseline, snapshots, spec, plan });
}

// ── session journals ──────────────────────────────────────────────────────────────────────────
let s = null;
let sessionId = null;
let windowLabel = '';
if (args.session) {
  const slug = repo.replace(/[^a-zA-Z0-9]/g, '-');
  const projectDir = path.resolve(args['project-dir'] ?? path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects', slug));
  if (!fs.existsSync(projectDir)) die(`no session folder ${projectDir}`);
  const sessions = fs
    .readdirSync(projectDir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ id: f.slice(0, -6), mtime: fs.statSync(path.join(projectDir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  const want = args.session.includes('${') || args.session === '' ? 'latest' : args.session; // an unsubstituted ${CLAUDE_SESSION_ID}
  const pick =
    want === 'latest' ? sessions[0] : want === 'prev' ? sessions[1] : sessions.filter((x) => x.id.startsWith(want)).length === 1 ? sessions.find((x) => x.id.startsWith(want)) : null;
  if (!pick) die(`session "${want}" not found or ambiguous in ${projectDir} (${sessions.length} sessions)`);
  sessionId = pick.id;

  const subs = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/^agent-.+\.jsonl$/.test(e.name)) {
        const agentId = e.name.slice(6, -6);
        subs.push({ agentId, records: parseJsonl(fs.readFileSync(p, 'utf8')).records, meta: readJson(p.replace(/\.jsonl$/, '.meta.json')) });
      }
    }
  };
  walk(path.join(projectDir, sessionId));

  let since = time(args.since, '--since');
  const until = time(args.until, '--until');
  if (since == null && rp?.createdAt) since = Date.parse(rp.createdAt) - 60_000;
  if (since != null || until != null)
    windowLabel = `${since != null ? new Date(since).toISOString().slice(0, 16) : '…'} → ${until != null ? new Date(until).toISOString().slice(0, 16) : '…'}`;
  const main = parseJsonl(fs.readFileSync(path.join(projectDir, `${sessionId}.jsonl`), 'utf8')).records;
  s = buildSession(main, subs, { roots: [repo], since, until, prices });
}

const suggestions = suggest(s, rp, prices);
const date = new Date().toISOString().slice(0, 10);
if (args.json) {
  console.log(JSON.stringify({ sessionId, session: s, runPlan: rp, suggestions, ledgerRow: ledgerRow({ s, rp, sessionId, date }) }, null, 2));
} else {
  console.log(formatReport({ s, rp, sessionId, suggestions, window: windowLabel }));
  console.log('');
  console.log('**Ledger row** (fill {feature} and {actions}):');
  console.log(ledgerRow({ s, rp, sessionId, date }));
}
