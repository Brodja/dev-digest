// Covers:
// - AC-56: checkExpected: valid ranges ok; broken JSON -> notJson; a range outside the hunks -> the AC-20 hunk problem
// - AC-56: a deleted-file patch (hunk with no new-side lines) -> the hunk problem
// - U-4: start_line 1e300 / end_line 2e9 -> the hunk problem in milliseconds (no walk over the range)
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

  // U-4: the check walks the file's new-side lines, so huge numbers cost nothing. A walk from
  // start_line to end_line never ends for 1e300 (n++ cannot change it) and takes seconds for 2e9.
  it("start_line 1e300 -> the hunks problem at once", { timeout: 200 }, () => {
    const t0 = performance.now();
    const r = checkExpected("[{\"file\":\"src/a.ts\",\"start_line\":1e300}]", files);
    const took = performance.now() - t0;
    // Expected: the usual AC-20 hunks problem for a range after every hunk line.
    expect(r).toEqual({ ok: false, problem: { key: "hunks", params: { index: 0, a: 1e300, b: 1e300, file: "src/a.ts" } } });
    // Expected: answered in milliseconds, not by stepping through the range.
    expect(took).toBeLessThan(50);
  });

  it("end_line 2e9 -> the hunks problem at once", { timeout: 200 }, () => {
    const t0 = performance.now();
    const r = checkExpected(JSON.stringify([{ file: "src/a.ts", start_line: 1_000_000, end_line: 2e9 }]), files);
    const took = performance.now() - t0;
    // Expected: the usual AC-20 hunks problem with the range as typed.
    expect(r).toEqual({ ok: false, problem: { key: "hunks", params: { index: 0, a: 1_000_000, b: 2e9, file: "src/a.ts" } } });
    // Expected: answered in milliseconds; the old walk took seconds here.
    expect(took).toBeLessThan(50);
  });

  it("a huge range that covers a hunk line is still valid", () => {
    const r = checkExpected(JSON.stringify([{ file: "src/a.ts", start_line: 1, end_line: 2e9 }]), files);
    // Expected: 1..2e9 overlaps lines 10-12, so the range is sent as typed.
    expect(r).toEqual({ ok: true, ranges: [{ file: "src/a.ts", start_line: 1, end_line: 2e9 }] });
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
