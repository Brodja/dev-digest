import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { AgentContextList, ContextListReplace, InheritedDoc } from "@/vendor/shared/contracts/context";

const ID = "11111111-1111-4111-8111-111111111111";

describe("C-5 / C-6 / C-8 contract (client copy)", () => {
  it("InheritedDoc is path, skill_id (uuid), skill_name — all required (C-6)", () => {
    const ok = { path: "specs/a.md", skill_id: ID, skill_name: "sk" };
    expect(InheritedDoc.safeParse(ok).success).toBe(true);
    for (const k of Object.keys(ok)) {
      expect(InheritedDoc.safeParse({ ...ok, [k]: undefined }).success).toBe(false);
    }
    expect(InheritedDoc.safeParse({ ...ok, skill_id: "nope" }).success).toBe(false);
    expect(InheritedDoc.safeParse({ ...ok, skill_name: 1 }).success).toBe(false);
  });

  it("AgentContextList requires agent_id, paths, inherited, budget_tokens (C-5)", () => {
    const ok = { agent_id: ID, paths: ["a.md"], inherited: [], budget_tokens: 100 };
    expect(AgentContextList.safeParse(ok).success).toBe(true);
    for (const k of Object.keys(ok)) {
      expect(AgentContextList.safeParse({ ...ok, [k]: undefined }).success).toBe(false);
    }
    expect(AgentContextList.safeParse({ ...ok, budget_tokens: 1.5 }).success).toBe(false);
  });

  it("ContextListReplace takes 0…100 unique .md paths (C-8)", () => {
    expect(ContextListReplace.safeParse({ paths: [] }).success).toBe(true);
    expect(ContextListReplace.safeParse({}).success).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => `d/${i}.md`);
    expect(ContextListReplace.safeParse({ paths: many.slice(0, 100) }).success).toBe(true);
    expect(ContextListReplace.safeParse({ paths: many }).success).toBe(false);
    expect(ContextListReplace.safeParse({ paths: ["a.md", "a.md"] }).success).toBe(false);
  });

  it("is a byte-identical copy of the server contract", () => {
    const root = path.resolve(__dirname, "../../..");
    const read = (p: string) => readFileSync(path.join(root, p), "utf8");
    expect(read("client/src/vendor/shared/contracts/context.ts")).toBe(
      read("server/src/vendor/shared/contracts/context.ts"),
    );
  });
});
