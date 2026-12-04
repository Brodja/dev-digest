import { describe, it, expect } from "vitest";
import type { ContextDocument, ContextDocumentContent } from "@devdigest/shared";
import { footerTokens, inheritedSummary } from "./helpers";

const doc = (path: string, tokens: number): ContextDocument => ({
  path,
  type: "specs",
  tokens,
  size_bytes: 1,
  used_by: [],
});
const DOCS = [doc("a.md", 40), doc("b.md", 50), doc("c.md", 60)];
const inh = (...paths: string[]) => paths.map((path) => ({ path }));

describe("inheritedSummary (AC-56)", () => {
  it("3 inherited, 1 in the agent's list, 1 not in the repo -> K=1 with that document's tokens", () => {
    expect(inheritedSummary(["a.md"], inh("a.md", "b.md", "gone.md"), DOCS)).toEqual({ count: 1, tokens: 50 });
  });
  it("K=0 -> zero count and zero tokens", () => {
    expect(inheritedSummary(["a.md"], inh("a.md"), DOCS)).toEqual({ count: 0, tokens: 0 });
    expect(inheritedSummary([], [], DOCS)).toEqual({ count: 0, tokens: 0 });
  });
  it("a path inherited from two skills counts once", () => {
    expect(inheritedSummary([], inh("b.md", "b.md", "c.md"), DOCS)).toEqual({ count: 2, tokens: 110 });
  });
  it("a path absent from a truncated listing counts through its C-4 check; a 404 does not", () => {
    const checks = new Map<string, ContextDocumentContent | null | undefined>([
      ["cut.md", { path: "cut.md", type: "docs", tokens: 7, content: "x" }],
      ["gone.md", null],
    ]);
    expect(inheritedSummary([], inh("cut.md", "gone.md"), DOCS, checks)).toEqual({ count: 1, tokens: 7 });
  });
});

describe("footerTokens (AC-29)", () => {
  it("counts a path shared by the agent and a skill once", () => {
    expect(footerTokens(["a.md"], inh("a.md", "b.md"), DOCS)).toBe(90);
  });
  it("skips paths not found in the repo", () => {
    expect(footerTokens(["a.md", "gone.md"], inh("gone2.md"), DOCS)).toBe(40);
  });
  it("is 0 with nothing attached or inherited", () => {
    expect(footerTokens([], [], DOCS)).toBe(0);
  });
});
