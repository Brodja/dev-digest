// File and git access shared by the /run-plan CLIs. Node builtins only (Node 20+).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePlan, parseSpec, specCandidates } from './plan.mjs';

/** Repo root: this file lives in .claude/skills/run-plan/scripts/. */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

/** Repo-relative path with `/` separators. */
export const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join('/');

/** git in the repo root, stdout with CR stripped (core.autocrlf=true on Windows). */
export function git(args, opts = {}) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 << 20, ...opts }).replace(/\r/g, '');
}

export function die(tool, msg) {
  console.error(`${tool}: ${msg}`);
  process.exit(2);
}

/** Read and parse a plan and the spec its header points at (spec null when not found). */
export function loadPlan(planArg) {
  const planAbs = path.resolve(planArg);
  if (!fs.existsSync(planAbs)) return null;
  const planPath = rel(planAbs);
  const plan = parsePlan(fs.readFileSync(planAbs, 'utf8'), planPath);
  const specPath = specCandidates(planPath, plan.specLink).find((p) => fs.existsSync(path.join(ROOT, p))) ?? null;
  const spec = specPath ? parseSpec(fs.readFileSync(path.join(ROOT, specPath), 'utf8')) : null;
  return { plan, planPath, spec, specPath };
}

/** State folder of a run: .run-plan/<plan number or --run id>/. */
export function runDir(id) {
  return path.join(ROOT, '.run-plan', id);
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** Working-tree changes from `git status`, untracked files listed one by one. */
export function dirtyPaths() {
  const parts = git(['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-z', '-uall']).split('\0');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (!e) continue;
    out.push(e.slice(3));
    if (e[0] === 'R' || e[0] === 'C') i++; // the next entry is the rename source
  }
  return out;
}
