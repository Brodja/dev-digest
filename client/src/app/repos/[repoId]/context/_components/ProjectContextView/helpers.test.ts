import { describe, it, expect } from "vitest";
import type { ContextDocument } from "@devdigest/shared";
import { groupDocuments, splitPath, badgeTone, formatTokens } from "./helpers";

const d = (path: string, type: ContextDocument["type"]): ContextDocument => ({
  path,
  type,
  tokens: 1,
  size_bytes: 1,
  used_by: [],
});

describe("groupDocuments (AC-9)", () => {
  it("orders groups specs, docs, insights, other and sorts by path inside; drops empty groups", () => {
    const groups = groupDocuments([
      d("z/INSIGHTS.md", "insights"),
      d("adr/1.md", "other"),
      d("specs/b.md", "specs"),
      d("specs/a.md", "specs"),
      d("docs/x.md", "docs"),
    ]);
    expect(groups.map((g) => g.type)).toEqual(["specs", "docs", "insights", "other"]);
    expect(groups[0]!.documents.map((x) => x.path)).toEqual(["specs/a.md", "specs/b.md"]);
    expect(groupDocuments([d("docs/x.md", "docs")]).map((g) => g.type)).toEqual(["docs"]);
  });
});

describe("splitPath", () => {
  it("file name and folder", () => {
    expect(splitPath("docs/guide/b.md")).toEqual({ name: "b.md", folder: "docs/guide" });
    expect(splitPath("README.md")).toEqual({ name: "README.md", folder: "" });
  });
});

describe("badgeTone (AC-6)", () => {
  const sev = {
    INFO: { c: "i", bg: "ib" },
    SUGGESTION: { c: "s", bg: "sb" },
    WARNING: { c: "w", bg: "wb" },
  };
  it("typed docs are toned, `other` is neutral (empty props)", () => {
    expect(badgeTone("specs", sev)).toEqual({ color: "i", bg: "ib" });
    expect(badgeTone("other", sev)).toEqual({});
  });
});

describe("formatTokens", () => {
  it("adds en-US thousands separators", () => {
    expect(formatTokens(100328)).toBe("100,328");
    expect(formatTokens(1240)).toBe("1,240");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(0)).toBe("0");
  });
});
