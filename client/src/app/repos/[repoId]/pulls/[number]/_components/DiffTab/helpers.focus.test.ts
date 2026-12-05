import { describe, expect, it } from "vitest";
import type { PrFile } from "@devdigest/shared";
import { parseFocus } from "./helpers";

// Plan 012 H15, H16 (helper part), U-7: how the `file` / `line` URL parameters of Files changed are read.
const file = (path: string): PrFile => ({ path, additions: 1, deletions: 0 });
const FILES = [file("src/a.ts"), file("docs/readme.md")];

describe("parseFocus", () => {
  it("AC-46: a file that the PR changes resolves to its path, with the line when there is one", () => {
    expect(parseFocus("src/a.ts", "61", FILES)).toEqual({ path: "src/a.ts", line: 61 });
    expect(parseFocus("docs/readme.md", null, FILES)).toEqual({ path: "docs/readme.md", line: null });
    expect(parseFocus("docs/readme.md", undefined, FILES)).toEqual({ path: "docs/readme.md", line: null });
  });

  it("AC-50: line=0 is the line 0 (whole file), not a missing line", () => {
    const zero = parseFocus("src/a.ts", "0", FILES);
    expect(zero).toEqual({ path: "src/a.ts", line: 0 });
    expect(zero).not.toEqual(parseFocus("src/a.ts", null, FILES));
  });

  it("AC-50: a line that is not a whole number of 0 or more acts as if it were absent", () => {
    const absent = parseFocus("src/a.ts", null, FILES);
    expect(absent).toEqual({ path: "src/a.ts", line: null });
    for (const bad of ["abc", "-3", "1e9x", ""]) {
      expect(parseFocus("src/a.ts", bad, FILES)).toEqual(absent);
    }
  });

  it("AC-49: a file the PR does not change comes back as unknown, verbatim; its line is not used", () => {
    expect(parseFocus("src/api/public/index.ts", "12", FILES)).toEqual({ unknown: "src/api/public/index.ts" });
    // the match is on the whole path, not on a part of it
    expect(parseFocus("a.ts", null, FILES)).toEqual({ unknown: "a.ts" });
    expect(parseFocus("src/a", null, FILES)).toEqual({ unknown: "src/a" });
    // untrusted text is passed on unchanged for the plain-text notice
    expect(parseFocus("<b>x</b>", null, FILES)).toEqual({ unknown: "<b>x</b>" });
  });

  it("no file parameter -> no focus", () => {
    expect(parseFocus(null, "5", FILES)).toBeNull();
    expect(parseFocus(undefined, undefined, FILES)).toBeNull();
    expect(parseFocus("", "5", FILES)).toBeNull();
  });
});
