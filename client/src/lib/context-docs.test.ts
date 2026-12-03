import { describe, it, expect } from "vitest";
import { docTypeOf } from "./context-docs";

// The discovery rule (AC-6), mirrored from server/src/modules/context/helpers.ts `docTypeOf`.
describe("docTypeOf", () => {
  it.each([
    ["specs/a.md", "specs"],
    ["docs/guide/b.md", "docs"],
    ["insights/i.md", "insights"],
    ["server/specs/2026-12-03-x.md", "specs"],
    ["docs/specs/a.md", "specs"], // the nearest type folder wins
    ["specs/docs/a.md", "docs"],
    ["client/INSIGHTS.md", "insights"],
    ["INSIGHTS.md", "insights"],
    ["docs/INSIGHTS.md", "docs"], // a type folder beats the file name
    ["README.md", "other"],
    ["adr/x.md", "other"],
    ["specs.md", "other"], // a file name is not a folder
    ["notes/insights.md", "other"], // only INSIGHTS.md, case-sensitive
  ] as const)("%s → %s", (path, type) => {
    expect(docTypeOf(path)).toBe(type);
  });
});
