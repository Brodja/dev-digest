import { describe, expect, it } from "vitest";
import type { FindingRecord, PrFile, SmartDiff } from "@devdigest/shared";
import type { FindingsIndex } from "@/lib/counted-findings";
import { commentsVisible, countFindings, filesWithFindings, groupFiles } from "./helpers";

const file = (path: string): PrFile => ({ path, additions: 1, deletions: 0 });
const finding = (n: number, path: string) => ({ id: `f${n}`, file: path, start_line: n }) as unknown as FindingRecord;
const sf = (path: string) => ({ path, pseudocode_summary: null, additions: 1, deletions: 0, finding_lines: [] });

describe("DiffTab helpers", () => {
  it("groupFiles: always 5 groups in order, server role wins, unknown path -> core, pr.files order kept", () => {
    const files = [file("z.md"), file("a.ts"), file("new/unknown.ts"), file("m.test.ts")];
    const smart: SmartDiff = {
      groups: [
        { role: "core", files: [sf("a.ts")] },
        { role: "tests", files: [sf("m.test.ts")] },
        { role: "docs", files: [sf("z.md")] },
      ],
      split_suggestion: { too_big: false, total_lines: 4, proposed_splits: [] },
    };
    const g = groupFiles(files, smart);
    expect(g.map((x) => x.role)).toEqual(["core", "tests", "wiring", "docs", "boilerplate"]);
    expect(g[0]!.files.map((f) => f.path)).toEqual(["a.ts", "new/unknown.ts"]);
    expect(g[1]!.files.map((f) => f.path)).toEqual(["m.test.ts"]);
    expect(g[2]!.files).toEqual([]);
    expect(g[3]!.files.map((f) => f.path)).toEqual(["z.md"]);
    // smart not loaded yet -> everything is core
    expect(groupFiles(files, undefined)[0]!.files).toHaveLength(4);
  });

  it("commentsVisible: no findings -> hidden, findings -> visible, override wins", () => {
    expect(commentsVisible(null, 0)).toBe(false);
    expect(commentsVisible(null, 3)).toBe(true);
    expect(commentsVisible(false, 3)).toBe(false);
    expect(commentsVisible(true, 0)).toBe(true);
  });

  it("2 files with 5 findings -> `● 2` counts files, not findings; outside files do not count", () => {
    const index: FindingsIndex = new Map([
      ["a.ts", [finding(1, "a.ts"), finding(2, "a.ts"), finding(3, "a.ts")]],
      ["b.ts", [finding(4, "b.ts"), finding(5, "b.ts")]],
      ["not-in-pr.ts", [finding(6, "not-in-pr.ts")]],
    ]);
    const files = [file("a.ts"), file("b.ts"), file("c.ts")];
    expect(filesWithFindings(files, index)).toBe(2);
    expect(countFindings(files, index)).toBe(5);
  });
});
