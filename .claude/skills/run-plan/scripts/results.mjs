// Test and typecheck result parsing for /run-plan's checks.mjs. Pure functions — no I/O, Node builtins only.
// Failures are keyed without line numbers, so a baseline survives code moving around:
//   vitest     `<file relative to the package> › <full test name>`
//   typecheck  `<file>: TS<code> <message>`

const ANSI = /\x1b\[[0-9;]*m/g;

/** First non-empty line, ANSI colours stripped, capped at `max` characters. */
export function firstLine(s, max = 160) {
  const line = String(s ?? '').replace(ANSI, '').split(/\r?\n/).map((x) => x.trim()).find(Boolean) ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** `file` relative to `dir` with `/` separators (case-insensitive prefix, as on NTFS). */
export function relTo(file, dir) {
  const f = String(file ?? '').replace(/\\/g, '/');
  const d = `${String(dir ?? '').replace(/\\/g, '/').replace(/\/$/, '')}/`;
  return d !== '/' && f.toLowerCase().startsWith(d.toLowerCase()) ? f.slice(d.length) : f;
}

/** Vitest `--reporter=json` output → counts and failures (a file that fails outside a test — import error, failing hook — counts as one). */
export function parseVitestJson(report, pkgDir = '') {
  const failures = [];
  for (const file of report?.testResults ?? []) {
    const f = relTo(file.name, pkgDir);
    const failed = (file.assertionResults ?? []).filter((a) => a.status === 'failed');
    for (const a of failed) {
      const name = a.fullName || [...(a.ancestorTitles ?? []), a.title].filter(Boolean).join(' ');
      failures.push({ key: `${f} › ${name}`, where: f, message: firstLine(a.failureMessages?.[0]) });
    }
    if (file.status === 'failed' && failed.length === 0) {
      failures.push({ key: `${f} › (file failed outside a test)`, where: f, message: firstLine(file.message) });
    }
  }
  return {
    files: report?.testResults?.length ?? 0,
    passed: report?.numPassedTests ?? 0,
    failed: failures.length,
    skipped: (report?.numPendingTests ?? 0) + (report?.numTodoTests ?? 0),
    failures,
  };
}

/** `tsc --noEmit` output → one entry per error line. */
export function parseTsc(text) {
  const errors = [];
  for (const raw of String(text ?? '').replace(ANSI, '').split(/\r?\n/)) {
    const m = raw.match(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/);
    if (m) {
      const file = m[1].trim().replace(/\\/g, '/');
      const message = `${m[4]} ${m[5].trim()}`;
      errors.push({ key: `${file}: ${message}`, where: `${file}:${m[2]}`, message });
      continue;
    }
    const g = raw.match(/^\s*error (TS\d+): (.*)$/);
    if (g) {
      const message = `${g[1]} ${g[2].trim()}`;
      errors.push({ key: message, where: '', message });
    }
  }
  return errors;
}

/** NEW = not in the baseline, OLD = in it. Without a baseline every failure is unclassified. */
export function classify(failures, baselineKeys) {
  if (!baselineKeys) return { NEW: [], OLD: [], unclassified: [...failures] };
  const base = new Set(baselineKeys);
  return {
    NEW: failures.filter((f) => !base.has(f.key)),
    OLD: failures.filter((f) => base.has(f.key)),
    unclassified: [],
  };
}

const cap = (s, max = 220) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** One head line per check, then up to `max` NEW (or unclassified) failures. */
export function formatCheck({ pkg, kind, exit, summary, cls, log = '' }, max = 5) {
  const n = cls.NEW.length;
  const o = cls.OLD.length;
  const u = cls.unclassified.length;
  const tag = u ? `${u} unclassified — no baseline` : n || o ? `${n} NEW · ${o} OLD` : '';
  const out = [`${pkg.padEnd(13)} ${kind.padEnd(9)} exit ${exit} · ${summary}${tag ? ` (${tag})` : ''}`];
  const show = [...cls.NEW.map((f) => ['NEW', f]), ...cls.unclassified.map((f) => ['FAIL', f])];
  for (const [label, f] of show.slice(0, max)) {
    const what = kind === 'typecheck' ? `${f.where ? `${f.where} ` : ''}${f.message}` : `${f.key}${f.message ? ` — ${f.message}` : ''}`;
    out.push(cap(`  ${label.padEnd(4)} ${what}`));
  }
  if (show.length > max) out.push(`  … +${show.length - max} more${log ? ` — ${log}` : ''}`);
  return out;
}

/**
 * The outcome of one §9 non-vitest check (see plan.mjs `extraChecks`) against what the plan expects of it.
 * PASS / FAIL when the plan states an expectation (`prints nothing`, `0 errors, ≤ 20 warnings`); INFO when it
 * states none and the command exited 0 (the output is shown, the verifier judges it); FAIL on a non-zero exit.
 */
export function judgeCheck(expect, { exit, stdout = '', stderr = '' }) {
  const out = String(stdout).replace(ANSI, '').trim();
  const err = String(stderr).replace(ANSI, '').trim();
  const lines = out ? out.split(/\r?\n/).length : 0;
  if (expect?.kind === 'empty') {
    if (exit === 0 && !out) return { verdict: 'PASS', detail: 'printed nothing' };
    return { verdict: 'FAIL', detail: out ? `${lines} output line${lines === 1 ? '' : 's'}, first: ${firstLine(out, 100)}` : `exit ${exit}: ${firstLine(err, 100)}` };
  }
  if (expect?.kind === 'violations') {
    const m = `${out}\n${err}`.match(/\((\d+) errors?, (\d+) warnings?\)/);
    const none = /no dependency violations/i.test(out);
    if (!m && !none) return { verdict: 'FAIL', detail: `no violations summary in the output (exit ${exit}): ${firstLine(err || out, 100)}` };
    const [errors, warnings] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
    const ok = errors <= expect.errors && (expect.warnings == null || warnings <= expect.warnings);
    const limit = `allowed ≤ ${expect.errors} errors${expect.warnings == null ? '' : `, ≤ ${expect.warnings} warnings`}`;
    return { verdict: ok ? 'PASS' : 'FAIL', detail: `${errors} errors, ${warnings} warnings (${limit})` };
  }
  if (exit !== 0) return { verdict: 'FAIL', detail: `exit ${exit}: ${firstLine(err || out, 100)}` };
  return { verdict: 'INFO', detail: out ? `${lines} output line${lines === 1 ? '' : 's'}, first: ${firstLine(out, 100)}` : 'no output' };
}

/** One line per extra check: `§9 check PASS  H21 NFR-8 · <command> — <detail>`; NOT RUN says why. */
export function formatExtra({ cmd, line = null, hs = [], ids = [], verdict, detail }) {
  const who = [...hs, ...ids.filter((id) => !/^H\d+$/.test(id))].join(' ') || '—';
  const what = cmd ?? line ?? 'no command'; // a §9 line without a command of its own shows its text
  const shown = what.length > 90 ? `${what.slice(0, 89)}…` : what;
  return cap(`§9 check ${verdict.padEnd(7)} ${who} · ${shown} — ${detail}`, 260);
}

/** Two `{ path: hash }` snapshots → what changed between them (`removed` = reverted or deleted). */
export function diffSnapshots(prev, cur) {
  const changed = [];
  const added = [];
  const removed = [];
  for (const [p, h] of Object.entries(cur)) {
    if (!(p in prev)) added.push(p);
    else if (prev[p] !== h) changed.push(p);
  }
  for (const p of Object.keys(prev)) if (!(p in cur)) removed.push(p);
  return { changed: changed.sort(), added: added.sort(), removed: removed.sort() };
}
