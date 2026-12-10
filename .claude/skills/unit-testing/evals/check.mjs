#!/usr/bin/env node
/**
 * Code checks for the unit-testing skill evals — everything that needs no model.
 *
 *   node .claude/skills/unit-testing/evals/check.mjs <iteration-dir> [--no-run]
 *
 * For every eval-<name>/<config>/run-1/outputs/<module>.test.ts it applies the regex checks whose id
 * appears in that eval's eval_metadata.json, runs the file with vitest (runs-green, unless --no-run),
 * and writes run-1/checks.json: [{ id, text, passed, evidence }]. Assertions with no code check here
 * stay with the LLM judge (see JUDGE_ONLY).
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { builtinModules } from "node:module";
import { spawnSync } from "node:child_process";

export const JUDGE_ONLY = new Set([
  "comments-state-behaviour",
  "contract-literals",
  "cutoff-boundary",
  "drafts-and-order",
]);

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

/** Text of the first call `name(` … `)` with balanced parentheses (strings are not special-cased). */
function callBodies(src, name) {
  const out = [];
  let from = 0;
  for (;;) {
    const at = src.indexOf(`${name}(`, from);
    if (at === -1) return out;
    let depth = 0;
    let i = at + name.length;
    for (; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")" && --depth === 0) break;
    }
    out.push(src.slice(at, i + 1));
    from = i + 1;
  }
}

/** Lines that start an expect statement, and how many of them lack a // comment right above. */
function commentBeforeExpect(src) {
  const lines = src.split(/\r?\n/);
  let total = 0;
  const missing = [];
  lines.forEach((line, i) => {
    if (!/^\s*(await\s+|return\s+)?expect(\.soft)?\(/.test(line)) return;
    total++;
    // Same rule as SKILL.md rule 1: the comment sits on the line directly above — no blank line between.
    if (i === 0 || !lines[i - 1].trim().startsWith("//")) missing.push(i + 1);
  });
  return { total, missing };
}

/** Every expect statement as text, from its `expect(` to the line where its parentheses close. */
function expectStatements(src) {
  const lines = src.split(/\r?\n/);
  const out = [];
  lines.forEach((line, i) => {
    const at = line.indexOf("expect(");
    if (at === -1) return;
    let text = "";
    let depth = 0;
    let opened = false;
    for (let j = i; j < lines.length && j < i + 40; j++) {
      const part = j === i ? lines[j].slice(at) : lines[j];
      text += part + "\n";
      for (const ch of part) {
        if (ch === "(") { depth++; opened = true; }
        else if (ch === ")") depth--;
      }
      if (opened && depth <= 0) break;
    }
    out.push(text);
  });
  return out;
}

function importSpecifiers(src) {
  const specs = [];
  const re = /\bfrom\s+['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const m of src.matchAll(re)) specs.push(m[1] ?? m[2] ?? m[3] ?? m[4]);
  return specs;
}

const has = (re, src) => re.test(src);
const CLOCK_PINNED = /vi\.setSystemTime\(|useFakeTimers\(\s*\{[^}]*\bnow\b|vi\.spyOn\(\s*Date\s*,\s*['"]now['"]\s*\)/;

/** id → (src, ctx) => { passed, evidence } */
const CHECKS = {
  "comment-before-expect": (src) => {
    const { total, missing } = commentBeforeExpect(src);
    return {
      passed: total > 0 && missing.length === 0,
      evidence: `${total - missing.length}/${total} expect lines have a // comment above` +
        (missing.length ? `; missing at lines ${missing.slice(0, 8).join(", ")}` : ""),
    };
  },
  "no-snapshots": (src) => {
    const hit = src.match(/toMatch(Inline)?Snapshot\s*\(/);
    return { passed: !hit, evidence: hit ? `uses ${hit[0]}` : "no snapshot matchers" };
  },
  "allowed-imports": (src, ctx) => {
    const ok = (s) =>
      s === "vitest" ||
      s.startsWith("node:") ||
      builtinModules.includes(s) ||
      [`./${ctx.module}`, `./${ctx.module}.js`, `./${ctx.module}.ts`].includes(s);
    const bad = importSpecifiers(src).filter((s) => !ok(s));
    return { passed: bad.length === 0, evidence: bad.length ? `other imports: ${bad.join(", ")}` : `imports: ${[...new Set(importSpecifiers(src))].join(", ")}` };
  },
  "runs-green": (_src, ctx) => {
    if (!ctx.run) return { passed: null, evidence: "skipped (--no-run)" };
    const root = ctx.outputs.replace(/\\/g, "/");
    const r = spawnSync(`pnpm -C evals exec vitest run --root "${root}"`, {
      cwd: REPO_ROOT,
      shell: true,
      encoding: "utf8",
    });
    const plain = `${r.stdout}${r.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
    const tests = plain.match(/Tests\s+([^\n]+)/);
    return { passed: r.status === 0, evidence: `exit ${r.status}; Tests ${tests ? tests[1].trim() : "?"}` };
  },
  "clock-pinned": (src) => {
    const hit = src.match(CLOCK_PINNED);
    return { passed: !!hit, evidence: hit ? `found ${hit[0]}` : "no setSystemTime / useFakeTimers({ now }) / Date.now spy" };
  },
  "clock-restored": (src) => {
    const bodies = callBodies(src, "afterEach");
    const hit = bodies.find((b) => /useRealTimers\(|restoreAllMocks\(/.test(b));
    return { passed: !!hit, evidence: hit ? "afterEach restores the clock" : `${bodies.length} afterEach block(s), none restores the clock` };
  },
  "no-real-clock": (src) => {
    const hit = src.match(/Date\.now\(\)/);
    return { passed: !hit, evidence: hit ? "reads Date.now() in the test" : "no Date.now() in the test" };
  },
  "rangeerror-covered": (src) => {
    const hit = src.match(/toThrow\w*\([^)]*(RangeError|must be positive)/);
    return { passed: !!hit, evidence: hit ? `found ${hit[0]}` : "no toThrow(RangeError | 'must be positive')" };
  },
  "typed-fake": (src) => {
    const hit = src.match(/:\s*TextModel\b|\bsatisfies\s+TextModel\b|\bimplements\s+TextModel\b/);
    return { passed: !!hit, evidence: hit ? `found '${hit[0].trim()}'` : "no TextModel annotation / satisfies / implements" };
  },
  "no-module-mocks": (src) => {
    const hit = src.match(/vi\.(do)?[mM]ock\(|stubGlobal\(\s*['"]fetch['"]/);
    return { passed: !hit, evidence: hit ? `found ${hit[0]}` : "no vi.mock / stubbed fetch" };
  },
  "request-asserted": (src) => {
    // A whole expect statement (multi-line too) that looks at what the fake received and names
    // the model or the messages: expect(llm.calls[0]).toEqual({ model, messages }), toHaveBeenCalledWith(…).
    const hit = expectStatements(src).find(
      (s) => /calls\b|mock\.calls|toHaveBeenCalledWith|\breq(uest)?\b/.test(s) && /messages|\bmodel\b/.test(s),
    );
    return { passed: !!hit, evidence: hit ? `asserts the request: ${hit.replace(/\s+/g, " ").slice(0, 90)}` : "no expect on the received model/messages" };
  },
  "empty-skips-model": (src) => {
    const noFindings = /expect\([\s\S]{0,120}?['"`]No findings\.['"`]|summary:\s*['"`]No findings\.['"`]/.test(src);
    const notCalled = /not\.toHaveBeenCalled\(|toHaveBeenCalledTimes\(\s*0\s*\)|calls\)?\.toHaveLength\(\s*0\s*\)|calls\.length\)\.toBe\(\s*0\s*\)/.test(src);
    return { passed: noFindings && notCalled, evidence: `'No findings.' asserted: ${noFindings}; model-not-called asserted: ${notCalled}` };
  },
  "generatedAt-exact": (src) => {
    const iso = /['"`]\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z['"`]/;
    const direct = new RegExp(String.raw`generatedAt\)?\s*[:,]?\s*\)?\.?(toBe|toEqual|toStrictEqual)?\(?\s*` + iso.source).test(src) ||
      new RegExp(String.raw`generatedAt['"]?\s*:\s*` + iso.source).test(src);
    const viaConst = (() => {
      const m = src.match(new RegExp(String.raw`const\s+(\w+)\s*=\s*(?:new Date\()?` + iso.source));
      if (!m) return false;
      return new RegExp(String.raw`generatedAt[\s\S]{0,80}?\b${m[1]}\b`).test(src);
    })();
    return { passed: direct || viaConst, evidence: direct ? "generatedAt compared with an ISO literal" : viaConst ? "generatedAt compared with the pinned-instant constant" : "no exact generatedAt check" };
  },
  "fake-timers-fixed-date": (src) => {
    const fake = /vi\.useFakeTimers\(/.test(src);
    const date = /vi\.setSystemTime\(/.test(src);
    return { passed: fake && date, evidence: `vi.useFakeTimers(): ${fake}; vi.setSystemTime(): ${date}` };
  },
  "real-timers-in-afterEach": (src) => {
    const bodies = callBodies(src, "afterEach");
    const hit = bodies.some((b) => /vi\.useRealTimers\(/.test(b));
    return { passed: hit, evidence: hit ? "afterEach calls vi.useRealTimers()" : `${bodies.length} afterEach block(s), none calls vi.useRealTimers()` };
  },
  "subject-not-mocked": (src, ctx) => {
    // The subject is the module's exported function the case names; it must be imported for real and called.
    const fn = ctx.subject;
    const mod = ctx.module.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const mocked =
      src.match(new RegExp(String.raw`vi\.(do)?[mM]ock\(\s*['"]\./${mod}(\.js|\.ts)?['"]`)) ??
      src.match(new RegExp(String.raw`spyOn\([^,]+,\s*['"]${fn}['"]`)) ??
      src.match(new RegExp(String.raw`\b${fn}\s*=\s*vi\.fn`));
    const imported = new RegExp(String.raw`import\s*\{[^}]*\b${fn}\b[^}]*\}\s*from\s*['"]\./${mod}(\.js|\.ts)?['"]`).test(src);
    const called = new RegExp(String.raw`\b${fn}\(`).test(src.replace(/import[^;]*;/g, ""));
    return {
      passed: !mocked && imported && called,
      evidence: mocked ? `mocked: ${mocked[0]}` : `real import of ${fn}: ${imported}; called: ${called}`,
    };
  },
  "real-tempdir": (src) => {
    const ok = /mkdtemp(Sync)?\(/.test(src) && /tmpdir\(\)/.test(src);
    return { passed: ok, evidence: ok ? "mkdtemp under os.tmpdir()" : "no mkdtemp(… tmpdir())" };
  },
  "tempdir-cleaned": (src) => {
    const bodies = callBodies(src, "afterEach");
    const hit = bodies.find((b) => /\brm(Sync)?\(/.test(b) && /recursive:\s*true/.test(b));
    return { passed: !!hit, evidence: hit ? "afterEach removes the temp dir recursively" : `${bodies.length} afterEach block(s), no recursive rm` };
  },
  "fs-not-mocked": (src) => {
    const hit = src.match(/vi\.(do)?[mM]ock\(\s*['"](node:)?fs(\/promises)?['"]/);
    return { passed: !hit, evidence: hit ? `found ${hit[0]}` : "node:fs is not mocked" };
  },
  "invalid-id-rejects": (src) => {
    const hit = src.match(/rejects\.toThrow\w*\(/);
    return { passed: !!hit, evidence: hit ? `found ${hit[0]}` : "no rejects.toThrow" };
  },
  "content-read-back": (src) => {
    const reads = /readFile(Sync)?\(/.test(src);
    const empty = /_No findings\._/.test(src);
    const exact = /toBe\(\s*['"`]# Run |toBe\(\s*\[|toEqual\(\s*['"`]# Run |toBe\(\s*\w+\s*\)/.test(src) || /['"`]# Run [^'"`]*\\n\\n/.test(src);
    return { passed: reads && empty && exact, evidence: `reads file back: ${reads}; empty case: ${empty}; exact content: ${exact}` };
  },
};

const iteration = resolve(process.argv[2] ?? ".");
const run = !process.argv.includes("--no-run");
for (const evalDir of readdirSync(iteration).filter((d) => d.startsWith("eval-"))) {
  const meta = JSON.parse(readFileSync(join(iteration, evalDir, "eval_metadata.json"), "utf8"));
  for (const config of ["with_skill", "without_skill"]) {
    const runDir = join(iteration, evalDir, config, "run-1");
    const outputs = join(runDir, "outputs");
    if (!existsSync(outputs)) continue;
    const testFile = readdirSync(outputs).find((f) => f.endsWith(".test.ts"));
    const module = testFile?.replace(/\.test\.ts$/, "");
    const src = testFile ? readFileSync(join(outputs, testFile), "utf8") : "";
    const results = [];
    for (const text of meta.assertions) {
      const id = text.split(":")[0].trim();
      const check = CHECKS[id];
      if (!check || JUDGE_ONLY.has(id)) continue;
      const r = testFile ? check(src, { module, outputs, run, subject: meta.subject }) : { passed: false, evidence: "no test file" };
      results.push({ id, text, ...r });
    }
    writeFileSync(join(runDir, "checks.json"), JSON.stringify(results, null, 2) + "\n");
    const passed = results.filter((r) => r.passed).length;
    console.log(`${evalDir}/${config}: ${passed}/${results.length} code checks passed`);
  }
}
