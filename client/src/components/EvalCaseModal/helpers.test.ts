// Covers:
// - AC-56: checkExpected: valid ranges ok; broken JSON -> notJson; a range outside the hunks -> the AC-20 hunk problem
// - AC-56: a deleted-file patch (hunk with no new-side lines) -> the hunk problem
// - AC-57: appendSkeleton adds the WARNING/bug skeleton on the first file's first new-side line; the 10-range limit
// - AC-54: lineKind classifies add, del and @@ lines
import { describe, it, expect } from "vitest";
import { checkExpected, parseCaseDiff, appendSkeleton, lineKind } from "./helpers";
import { DIFF } from "@/test/eval-fixtures";

const files = parseCaseDiff(DIFF);
const ok = [{ file: "src/a.ts", start_line: 11, end_line: 12 }];

describe("EvalCaseModal helpers", () => {
  it("parseCaseDiff lists the new-side lines of the hunk (context and added, not removed)", () => {
    expect(files.get("src/a.ts")).toEqual([10, 11, 12]);
  });

  it("valid ranges pass and get end_line filled", () => {
    const r = checkExpected(JSON.stringify([{ file: "src/a.ts", start_line: 11 }]), files);
    expect(r).toEqual({ ok: true, ranges: [{ file: "src/a.ts", start_line: 11, end_line: 11 }] });
  });

  it("text that does not parse -> notJson", () => {
    expect(checkExpected("[{", files)).toMatchObject({ ok: false, problem: { key: "notJson" } });
    expect(checkExpected('{"a":1}', files)).toMatchObject({ ok: false, problem: { key: "notJson" } });
  });

  it("a range outside the hunks -> hunks problem with the lines and file", () => {
    const r = checkExpected(JSON.stringify([{ file: "src/a.ts", start_line: 40, end_line: 41 }]), files);
    expect(r).toEqual({ ok: false, problem: { key: "hunks", params: { index: 0, a: 40, b: 41, file: "src/a.ts" } } });
  });

  it("a deleted-file patch has no new-side line -> hunk problem", () => {
    const deleted = parseCaseDiff(
      ["diff --git a/x.ts b/x.ts", "--- a/x.ts", "+++ b/x.ts", "@@ -1,2 +0,0 @@", "-a", "-b"].join("\n"),
    );
    const r = checkExpected(JSON.stringify([{ file: "x.ts", start_line: 1, end_line: 2 }]), deleted);
    expect(r).toMatchObject({ ok: false, problem: { key: "hunks" } });
  });

  it("an unknown file, 0 ranges and 11 ranges are invalid", () => {
    expect(checkExpected(JSON.stringify([{ file: "nope.ts", start_line: 1 }]), files)).toMatchObject({
      problem: { key: "file" },
    });
    expect(checkExpected("[]", files)).toMatchObject({ problem: { key: "count" } });
    const eleven = Array.from({ length: 11 }, () => ok[0]);
    expect(checkExpected(JSON.stringify(eleven), files)).toMatchObject({ problem: { key: "count" } });
    expect(checkExpected(JSON.stringify(Array.from({ length: 10 }, () => ok[0])), files)).toMatchObject({ ok: true });
  });

  it("appendSkeleton appends the AC-57 range on the first new-side line of the first hunk", () => {
    const next = JSON.parse(appendSkeleton(JSON.stringify(ok), files));
    expect(next).toHaveLength(2);
    expect(next[1]).toEqual({
      severity: "WARNING",
      category: "bug",
      title: "",
      file: "src/a.ts",
      start_line: 10,
      end_line: 10,
    });
  });

  it("lineKind", () => {
    expect([lineKind("+x"), lineKind("-x"), lineKind("@@ -1 +1 @@"), lineKind(" x"), lineKind("+++ b/x")]).toEqual([
      "add",
      "del",
      "hunk",
      "plain",
      "plain",
    ]);
  });
});
