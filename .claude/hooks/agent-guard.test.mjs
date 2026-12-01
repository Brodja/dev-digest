// Deterministic checks for agent-guard.mjs — no LLM, no files written. Each case pipes one hook event
// into the guard and asserts the exit code (0 = allowed, 2 = blocked). Two or three cases per rule.
//
//   node --test .claude/hooks/agent-guard.test.mjs

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const guard = fileURLToPath(new URL("./agent-guard.mjs", import.meta.url));
const root = path.resolve(path.dirname(guard), "..", "..");
// Claude Code expands $CLAUDE_PROJECT_DIR with forward slashes on Windows (README probe notes).
const projectDir = root.split(path.sep).join("/");

const write = (p) => ({ tool_name: "Write", tool_input: { file_path: p, content: "x" } });
const edit = (p) => ({ tool_name: "Edit", tool_input: { file_path: p, old_string: "a", new_string: "b" } });
const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });
const agent = (type) => ({ tool_name: "Agent", tool_input: { subagent_type: type, prompt: "x" } });
/** Absolute path with native separators — backslashes on Windows, as Claude Code sends them. */
const abs = (rel) => path.join(root, ...rel.split("/"));

function run(role, event) {
  const args = role === null ? [guard] : [guard, role];
  const input = typeof event === "string" ? event : JSON.stringify(event);
  return spawnSync(process.execPath, args, {
    input,
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });
}

function label(event) {
  if (typeof event === "string") return `raw ${JSON.stringify(event)}`;
  const i = event.tool_input;
  return `${event.tool_name} ${i.file_path ?? i.command ?? i.subagent_type ?? ""}`;
}

/** cases: [role, event, expected exit code] */
function rule(name, cases) {
  describe(name, () => {
    for (const [role, event, expected] of cases) {
      test(`${role ?? "<no role>"} · ${label(event)} → ${expected}`, () => {
        const r = run(role, event);
        assert.equal(r.status, expected, `stderr: ${r.stderr}`);
        if (expected === 2) assert.match(r.stderr, /BLOCKED/);
      });
    }
  });
}

rule("dispatch fails closed", [
  ["reviewer", write("docs/x.md"), 2],
  [null, write("docs/x.md"), 2],
  ["planner", "not json", 2],
]);

rule("planner: Write only docs/plans/*.md", [
  ["planner", write("docs/plans/000-guard-probe.md"), 0],
  ["planner", write("server/guard-probe.txt"), 2],
  ["planner", write("docs/plans/000-guard-probe.txt"), 2],
]);

rule("planner: Agent only researcher", [
  ["planner", agent("researcher"), 0],
  ["planner", agent("general-purpose"), 2],
]);

rule("implementer: do-not-touch paths, case-insensitive (T7)", [
  ["implementer", edit("server/src/app.ts"), 0],
  ["implementer", edit(".claude/agents/planner.md"), 2],
  ["implementer", write(".CLAUDE/agents/x.md"), 2],
  ["implementer", write("DOCS/Plans/001-x.md"), 2],
  ["implementer", edit("client/PNPM-LOCK.yaml"), 2],
  ["implementer", write("server/.ENV.local"), 2],
  ["implementer", write("server/clones/acme/x.ts"), 2],
  ["implementer", write("client/.next/x.js"), 2],
]);

rule("implementer: applied migrations, case-insensitive (T7)", [
  ["implementer", edit("server/src/db/migrations/0000_init.sql"), 2],
  ["implementer", edit("SERVER/src/db/MIGRATIONS/0000_INIT.sql"), 2],
  ["implementer", write("server/src/db/migrations/9999_guard_probe.sql"), 0],
]);

rule("implementer: shell denylist", [
  ["implementer", bash("git status --short"), 0],
  ["implementer", bash("pnpm -C server test && git commit -m x"), 2],
  ["implementer", bash("GIT -C server RESET --hard"), 2],
  ["implementer", bash("docker compose down -v"), 2],
]);

rule("test-writer: Write/Edit only test paths", [
  ["test-writer", write("server/test/zz-probe.it.test.ts"), 0],
  ["test-writer", write("server/test/helpers/zz.ts"), 0],
  ["test-writer", write("reviewer-core/test/zz.test.ts"), 0],
  ["test-writer", write("client/src/test/zz-helpers.ts"), 0],
  ["test-writer", write("client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/FindingCard.test.tsx"), 0],
  ["test-writer", write(abs("client/src/components/RunCostBadge/RunCostBadge.test.tsx")), 0],
  ["test-writer", write("mcp-server/test/zz-resolve.test.ts"), 0],
  ["test-writer", write("mcp-server/test/helpers/fake-api.ts"), 0],
]);

rule("test-writer: production code, configs and escapes are blocked", [
  ["test-writer", edit("server/src/adapters/mocks.ts"), 2],
  ["test-writer", edit("client/src/components/RunCostBadge/RunCostBadge.tsx"), 2],
  ["test-writer", edit("client/vitest.config.ts"), 2],
  ["test-writer", write("server/test/../src/app.ts"), 2],
  ["test-writer", write("e2e/specs/08-zz.flow.json"), 2],
  ["test-writer", write("SERVER/TEST/zz.test.ts"), 2],
  ["test-writer", edit("mcp-server/src/index.ts"), 2],
  ["test-writer", write("mcp-server/src/domain/zz.test.ts"), 2],
  ["test-writer", edit("mcp-server/package.json"), 2],
  ["test-writer", write("mcp-server/test/../src/server.ts"), 2],
]);

rule("test-writer: shared denies inside test paths", [
  ["test-writer", write("client/src/vendor/shared/zz.test.ts"), 2],
  ["test-writer", write("server/test/.env"), 2],
  ["test-writer", write("mcp-server/test/node_modules/zz.test.ts"), 2],
  ["test-writer", write("client/src/test/node_modules/zz.test.ts"), 2],
]);

rule("test-writer: implementer's shell denylist, nothing else routed", [
  ["test-writer", bash("pnpm -C server exec vitest run --exclude '**/*.it.test.ts'"), 0],
  ["test-writer", bash("git diff --stat"), 0],
  ["test-writer", bash("git push"), 2],
  ["test-writer", bash("git checkout -- server/src/app.ts"), 2],
  ["test-writer", agent("researcher"), 2],
]);

rule("doc-writer: Markdown under docs/ and <pkg>/docs/", [
  ["doc-writer", write("docs/architecture/review-flow.md"), 0],
  ["doc-writer", write("server/docs/run-lifecycle.md"), 0],
  ["doc-writer", write("mcp-server/docs/tools.md"), 0],
  ["doc-writer", write("mcp-server/src/tools/x.md"), 2],
  ["doc-writer", write("mcp-server/docs/x.ts"), 2],
  ["doc-writer", write(abs("docs/adr/0001-x.md")), 0],
  ["doc-writer", write("docs/x.ts"), 2],
  ["doc-writer", write("server/src/x.md"), 2],
  ["doc-writer", write("docs/../server/src/x.md"), 2],
]);

rule("doc-writer: never plans or DB-mirrored docs, case-insensitive", [
  ["doc-writer", write("docs/plans/002-x.md"), 2],
  ["doc-writer", write("DOCS/Plans/002-x.md"), 2],
  ["doc-writer", edit("docs/agent-prompts/general-reviewer.md"), 2],
  ["doc-writer", edit("docs/agent-skills/README.md"), 2],
]);

rule("doc-writer: no shell", [
  ["doc-writer", bash("ls"), 2],
  ["doc-writer", bash("git status"), 2],
]);

rule("readonly: every routed tool is blocked", [
  ["readonly", write("docs/x.md"), 2],
  ["readonly", edit("server/src/app.ts"), 2],
  ["readonly", bash("git status"), 2],
]);
