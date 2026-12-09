import { describe, it, expect, vi } from "vitest";

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: () =>
    (async function* () {
      yield {
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", name: "Read", input: { file_path: "D:\\AI Course\\dev-digest\\server\\AGENTS.md" } },
            { type: "tool_use", name: "Read", input: { file_path: "/repo/.claude/skills/zod/SKILL.md" } },
          ],
        },
      };
      yield { type: "result", subtype: "success", result: "ok", num_turns: 1, duration_ms: 1, usage: {} };
    })(),
}));

describe("runClaude filesRead", () => {
  it("normalizes Windows separators so cases can match POSIX substrings", async () => {
    const { runClaude } = await import("./run-claude.js");
    const result = await runClaude("hi", { allowedTools: ["Read"] });
    // Expected: the backslash path comes back with "/" and a POSIX path is left as is.
    expect(result.filesRead).toEqual([
      "D:/AI Course/dev-digest/server/AGENTS.md",
      "/repo/.claude/skills/zod/SKILL.md",
    ]);
    // Expected: the substring a workflow case asserts on now matches.
    expect(result.filesRead.some((f) => f.includes("server/AGENTS.md"))).toBe(true);
  });
});
