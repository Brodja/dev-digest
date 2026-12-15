#!/usr/bin/env node
// PreToolUse guard for the project subagents. Wired from the `hooks` block in each agent's frontmatter,
// so it runs only while that agent is active:
//
//   node "$CLAUDE_PROJECT_DIR/.claude/hooks/agent-guard.mjs" <role> || exit 2
//
// Roles (agent files that wire them):
//   implementation-planner  implementation-planner.md  Write/Edit only docs/plans/**/*.md (any letter case);
//                                 Agent only `researcher`
//   implementer  implementer.md   no do-not-touch paths; no history-changing git, no `docker compose down -v`
//   test-writer  test-writer.md   Write/Edit only test paths; Bash with the implementer's denylist
//   doc-writer   doc-writer.md    Write/Edit only Markdown under docs/ and <pkg>/docs/ (not docs/plans/,
//                                 docs/agent-prompts/, docs/agent-skills/); no Bash
//   spec-creator spec-creator.md  Write/Edit only specs/**/*.md and <pkg>/specs/**/*.md (server, client,
//                                 reviewer-core, mcp-server), never a README.md or TEMPLATE.md there;
//                                 Agent only `researcher`; no Bash; MCP only the read-only devdigest tools
//   readonly     architecture-reviewer.md, plan-verifier.md — every routed tool is blocked (second layer
//                behind their `tools: Read, Glob, Grep` allowlist)
//
// Reads the hook event JSON from stdin. Exit 0 with no output = no decision (the normal permission flow
// continues). Exit 2 = block the tool call; stderr goes back to the agent as the reason.
// Fails closed: a bad role, unreadable input or a failed git check blocks the call. The `|| exit 2` in
// the hook command also turns a crash or a missing `node` into a block instead of a silent pass.
// Deny checks ignore letter case, because NTFS does: `.CLAUDE/x` is the same folder as `.claude/x`.
// Allow lists stay case-sensitive, so a case variant falls through to a block (fail closed) — except the
// implementation-planner's docs/plans/ check, which compares the lower-cased path on purpose: on NTFS
// `DOCS/Plans/x.md` is the same file as `docs/plans/x.md`. Every allow pattern accepts subfolders.
// This is a guardrail against mistakes, not a sandbox: Bash can still write files, and test code that
// test-writer runs can reach any file.
// Tests: node --test .claude/hooks/agent-guard.test.mjs

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const role = process.argv[2];
const projectDir = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());

function block(reason) {
  process.stderr.write(
    `agent-guard[${role ?? "?"}] BLOCKED: ${reason}\n` +
      `  hook: ${process.argv[1]} | CLAUDE_PROJECT_DIR=${process.env.CLAUDE_PROJECT_DIR ?? "<unset>"}\n`,
  );
  process.exit(2);
}

const allow = () => process.exit(0);

let event;
try {
  event = JSON.parse(readFileSync(0, "utf8"));
} catch (err) {
  block(`cannot parse the hook input (${err.message})`);
}

const tool = event.tool_name ?? "";
const input = event.tool_input ?? {};
const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/**
 * Target file of a file tool: `rel` is repo-relative with `/` separators in the input's letter case,
 * `lc` is the same path lower-cased (for deny checks), `inside` is false outside the project.
 */
function target() {
  const raw = input.file_path ?? input.notebook_path ?? "";
  if (!raw) block(`${tool} call without a file path`);
  const abs = path.resolve(projectDir, raw);
  const relNative = path.relative(projectDir, abs);
  const inside = relNative !== "" && !relNative.startsWith("..") && !path.isAbsolute(relNative);
  const rel = relNative.split(path.sep).join("/");
  return { abs, rel, lc: rel.toLowerCase(), inside };
}

/** Case-insensitive `git ls-files` lookup, so `MIGRATIONS/0000_init.SQL` still counts as tracked. */
function isTrackedInGit(rel) {
  try {
    const out = execFileSync("git", ["ls-files", "--", `:(icase,literal)${rel}`], { cwd: projectDir, encoding: "utf8" });
    return out.trim() !== "";
  } catch (err) {
    block(`could not run 'git ls-files' to check ${rel} (${err.message.split("\n")[0]})`);
  }
}

// Deny patterns, matched against the lower-cased path.
const GENERATED = /(^|\/)(node_modules|dist|\.next)\//;
const LOCKFILE = /(^|\/)(pnpm-lock\.yaml|package-lock\.json)$/;
const MIGRATIONS = "server/src/db/migrations/";

/** Blocks secrets, lockfiles and generated output — the do-not-touch items every writing role shares. */
function denyShared({ rel, lc }) {
  const base = lc.split("/").pop() ?? "";
  if (LOCKFILE.test(lc)) {
    block(`'${rel}' is a lockfile — change it only through that package's manager (pnpm in client/server, npm in reviewer-core/e2e)`);
  }
  if (/^\.env(\..+)?$/.test(base) && base !== ".env.example") block(`'${rel}' holds secrets — do not write it`);
  if (GENERATED.test(lc)) block(`'${rel}' is generated output`);
}

// ------------------------------------------------------------------------------- implementation-planner

function guardImplementationPlanner() {
  if (FILE_TOOLS.has(tool)) {
    const { abs, rel, lc, inside } = target();
    if (!inside || !/^docs\/plans\/[^\0]+\.md$/.test(lc)) {
      block(`implementation-planner may write only docs/plans/*.md — refused ${tool} of '${inside ? rel : abs}'`);
    }
    return allow();
  }
  if (tool === "Agent" || tool === "Task") {
    const type = input.subagent_type ?? "general-purpose (default)";
    if (type !== "researcher") block(`implementation-planner may delegate only to 'researcher' — refused '${type}'`);
    return allow();
  }
  return allow();
}

// ------------------------------------------------------------------------------------------ implementer

function guardImplementerFile() {
  const t = target();
  const { abs, rel, lc, inside } = t;
  if (!inside) block(`${tool} outside the project is out of scope — '${abs}'`);
  denyShared(t);
  if (lc.startsWith(MIGRATIONS) && isTrackedInGit(rel)) {
    block(`'${rel}' is an applied migration (tracked in git) — never edit it; generate a new one with 'pnpm -C server db:generate'`);
  }
  if (lc.startsWith("server/clones/")) block(`'${rel}' is a runtime checkout of an imported repo, not our source`);
  if (lc.startsWith(".claude/")) block(`'${rel}' is agent/skill/hook config — out of the implementer's scope`);
  if (lc.startsWith("docs/plans/")) block(`'${rel}' is the plan — read-only for the implementer; report deviations instead`);
  return allow();
}

// git subcommands that change history, the branch or the working tree outside the agent's own edits.
const GIT_DENY = new Set(["commit", "push", "checkout", "switch", "reset", "rebase", "merge", "restore", "clean", "cherry-pick", "revert", "am", "pull"]);
const GIT_OPTS_WITH_VALUE = new Set(["-c", "--git-dir", "--work-tree", "--namespace"]);

/** Shell denylist shared by implementer and test-writer: no history-changing git, no volume wipe. */
function guardShellDenylist() {
  const command = String(input.command ?? "");
  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    const words = segment
      .trim()
      .split(/\s+/)
      .map((w) => w.replace(/^["']|["']$/g, "").toLowerCase());
    const g = words.findIndex((w) => w === "git" || w.endsWith("/git") || w.endsWith("git.exe"));
    if (g !== -1) {
      let i = g + 1;
      // `-C <path>` takes a value too; compared lower-cased, it is `-c`.
      while (i < words.length && words[i]?.startsWith("-")) i += GIT_OPTS_WITH_VALUE.has(words[i] ?? "") ? 2 : 1;
      const sub = words[i] ?? "";
      const rest = words.slice(i + 1);
      const stashReadOnly = sub === "stash" && ["list", "show"].includes(rest[0] ?? "");
      const branchWrite = sub === "branch" && rest.some((w) => !w.startsWith("-") || /^-(d|m|c|f)$|^--(delete|move|copy|force)$/.test(w));
      if (GIT_DENY.has(sub) || (sub === "stash" && !stashReadOnly) || branchWrite) {
        block(`'git ${sub}' is not allowed — work in the current branch, never commit, and leave the working tree to the caller`);
      }
    }
    const isCompose = words.includes("docker-compose") || (words.includes("docker") && words.includes("compose"));
    if (isCompose && words.includes("down") && words.some((w) => w === "-v" || w === "--volumes")) {
      block(`'docker compose down -v' deletes the devdigest_pgdata volume with every imported repo and review`);
    }
  }
  return allow();
}

// ------------------------------------------------------------------------------------------ test-writer

const TEST_PATHS = [
  /^server\/test\/.+/,
  /^reviewer-core\/test\/.+/,
  /^client\/src\/test\/.+/,
  /^client\/src\/(.+\/)?[^/]+\.test\.tsx?$/, // colocated client tests: <Name>/<Name>.test.tsx
  /^mcp-server\/test\/.+/,
  /^agent-runner\/src\/(.+\/)?[^/]+\.test\.ts$/, // colocated, as in client/
];

function guardTestWriterFile() {
  const t = target();
  const { abs, rel, lc, inside } = t;
  if (!inside) block(`${tool} outside the project is out of scope — '${abs}'`);
  denyShared(t);
  if (lc.startsWith("client/src/vendor/shared/")) block(`'${rel}' is the client copy of the shared contracts — do not touch`);
  if (!TEST_PATHS.some((re) => re.test(rel))) {
    block(
      `test-writer may write only test files: server/test/**, reviewer-core/test/**, client/src/test/**, ` +
        `client/src/**/*.test.ts(x), mcp-server/test/**, agent-runner/src/**/*.test.ts — refused '${rel}'. Production code, configs and package files are out: report the need instead`,
    );
  }
  return allow();
}

// ------------------------------------------------------------------------------------------- doc-writer

const DOC_DENY = /^docs\/(plans|agent-prompts|agent-skills)\//;
const DOC_PATHS = [/^docs\/.+\.md$/, /^(client|server|reviewer-core|e2e|mcp-server)\/docs\/.+\.md$/];

function guardDocWriterFile() {
  const { abs, rel, lc, inside } = target();
  if (!inside) block(`${tool} outside the project is out of scope — '${abs}'`);
  if (DOC_DENY.test(lc)) {
    block(`'${rel}' is not doc-writer's: docs/plans/ belongs to the implementation-planner, docs/agent-prompts/ and docs/agent-skills/ mirror DB content — report the needed change instead`);
  }
  if (!DOC_PATHS.some((re) => re.test(rel))) {
    block(`doc-writer may write only Markdown under docs/ and <package>/docs/ — refused '${rel}'`);
  }
  return allow();
}

// ----------------------------------------------------------------------------------------- spec-creator

const SPEC_PATHS = [/^specs\/(.+\/)?[^/]+\.md$/, /^(server|client|reviewer-core|mcp-server)\/specs\/(.+\/)?[^/]+\.md$/];
// The rules and the template of every spec — people edit them, spec-creator only reads them.
const SPEC_RULE_FILES = new Set(["readme.md", "template.md"]);
// Read-only tools of the devdigest MCP server (readOnlyHint: true); run_agent_on_pr starts a paid review.
const SPEC_MCP_READ = new Set([
  "mcp__devdigest__list_agents",
  "mcp__devdigest__get_findings",
  "mcp__devdigest__get_conventions",
  "mcp__devdigest__get_blast_radius",
]);

function guardSpecCreator() {
  if (FILE_TOOLS.has(tool)) {
    const t = target();
    const { abs, rel, lc, inside } = t;
    if (!inside) block(`${tool} outside the project is out of scope — '${abs}'`);
    denyShared(t);
    if (!SPEC_PATHS.some((re) => re.test(rel))) {
      block(
        `spec-creator may write only Markdown specs: specs/**/*.md (cross-package) and ` +
          `<server|client|reviewer-core|mcp-server>/specs/**/*.md — refused '${rel}'. Report the need instead`,
      );
    }
    if (SPEC_RULE_FILES.has(lc.split("/").pop() ?? "")) {
      block(`'${rel}' holds the spec rules or the template — people edit it; report the needed change instead`);
    }
    return allow();
  }
  if (tool === "Agent" || tool === "Task") {
    const type = input.subagent_type ?? "general-purpose (default)";
    if (type !== "researcher") block(`spec-creator may delegate only to 'researcher' — refused '${type}'`);
    return allow();
  }
  if (tool === "Bash") block(`'Bash' is not available to spec-creator — it reads the system read-only`);
  if (tool.startsWith("mcp__") && !SPEC_MCP_READ.has(tool)) {
    block(`'${tool}' is not available to spec-creator — only the read-only devdigest tools (${[...SPEC_MCP_READ].join(", ")})`);
  }
  return allow();
}

// ----------------------------------------------------------------------------------------------- main

switch (role) {
  case "implementation-planner":
    guardImplementationPlanner();
    break;
  case "implementer":
    if (FILE_TOOLS.has(tool)) guardImplementerFile();
    else if (tool === "Bash") guardShellDenylist();
    else allow();
    break;
  case "test-writer":
    if (FILE_TOOLS.has(tool)) guardTestWriterFile();
    else if (tool === "Bash") guardShellDenylist();
    else block(`'${tool}' is not available to test-writer`);
    break;
  case "doc-writer":
    if (FILE_TOOLS.has(tool)) guardDocWriterFile();
    else block(`'${tool}' is not available to doc-writer — it writes Markdown only`);
    break;
  case "spec-creator":
    guardSpecCreator();
    break;
  case "readonly":
    block(`'${tool}' is not available to a read-only agent`);
    break;
  default:
    block(`unknown role '${role}' — expected implementation-planner, implementer, test-writer, doc-writer, spec-creator or readonly`);
}
