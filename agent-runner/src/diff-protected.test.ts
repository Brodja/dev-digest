// Covers:
// - AC-3/U-2: scanDiff takes the old and new path from the section's own lines (rename from/to, ---/+++), the
//   `diff --git` header only as fallback
// - a rename from `a b/…` into .devdigest/ -> protected, section dropped
// - a rename from .devdigest/ into `a b/…` -> protected, section kept
// - an ordinary file in the folder `a b/` (TAB after the path) -> not protected, section kept
// - quoted paths, on one side and on both -> protected
// - content lines after the first @@ that look like path lines neither warn nor hide a real protected path
// - binary / mode-only sections use the header; an ambiguous header counts as protected if any reading is
import { describe, it, expect } from 'vitest';
import { scanDiff } from './diff.js';

const SRC = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,1 +1,2 @@
 const a = 1;
+const b = 2;
`;

describe('scanDiff — protected paths', () => {
  it('a rename from `a b/…` into .devdigest/ warns and the section is dropped', () => {
    const rename = `diff --git a/a b/x.yaml b/.devdigest/agents/x.yaml
similarity index 90%
rename from a b/x.yaml
rename to .devdigest/agents/x.yaml
`;
    const scan = scanDiff(rename + SRC);
    expect(scan.touchesProtected).toBe(true);
    expect(scan.diff).not.toContain('.devdigest');
    expect(scan.diff).toContain('src/a.ts');
    expect(scan.keptSections).toBe(1);
  });

  it('a rename from .devdigest/ into `a b/…` warns', () => {
    const rename = `diff --git a/.devdigest/agents/x.yaml b/a b/x.yaml
similarity index 90%
rename from .devdigest/agents/x.yaml
rename to a b/x.yaml
`;
    const scan = scanDiff(rename + SRC);
    expect(scan.touchesProtected).toBe(true);
    expect(scan.keptSections).toBe(2);
  });

  it('an ordinary file in the folder `a b/` (TAB-ended ---/+++) gives no warning and is reviewed', () => {
    const diff = `diff --git a/a b/c.ts b/a b/c.ts
--- a/a b/c.ts\t
+++ b/a b/c.ts\t
@@ -1,1 +1,2 @@
 x
+y
`;
    const scan = scanDiff(diff);
    expect(scan.touchesProtected).toBe(false);
    expect(scan.keptSections).toBe(1);
    expect(scan.diff).toBe(diff);
  });

  it('a quoted protected path on the old side only warns (rename out, section kept)', () => {
    const diff = `diff --git "a/.devdigest/agents/caf\\303\\251.yaml" b/src/m.ts
similarity index 90%
rename from ".devdigest/agents/caf\\303\\251.yaml"
rename to src/m.ts
`;
    const scan = scanDiff(diff);
    expect(scan.touchesProtected).toBe(true);
    expect(scan.keptSections).toBe(1);
  });

  it('a quoted protected path on the new side only warns and the section is dropped', () => {
    const diff = `diff --git a/src/m.ts "b/.devdigest/agents/t\\tab.yaml"
similarity index 90%
rename from src/m.ts
rename to ".devdigest/agents/t\\tab.yaml"
`;
    const scan = scanDiff(diff + SRC);
    expect(scan.touchesProtected).toBe(true);
    expect(scan.keptSections).toBe(1);
    expect(scan.diff).not.toContain('devdigest');
  });

  it('quoted paths on both sides warn and the section is dropped', () => {
    const diff = `diff --git "a/.github/workflows/w\\303\\251.yml" "b/.github/workflows/w\\303\\251.yml"
--- "a/.github/workflows/w\\303\\251.yml"
+++ "b/.github/workflows/w\\303\\251.yml"
@@ -1,1 +1,2 @@
 x
+y
`;
    const scan = scanDiff(diff);
    expect(scan.touchesProtected).toBe(true);
    expect(scan.keptSections).toBe(0);
  });

  it('content lines after @@ that look like `--- a/.devdigest/…` / `+++ b/.devdigest/…` give no warning', () => {
    const diff = `diff --git a/src/x.ts b/src/x.ts
--- a/src/x.ts
+++ b/src/x.ts
@@ -1,2 +1,2 @@
--- a/.devdigest/agents/a.yaml
+++ b/.devdigest/agents/a.yaml
`;
    const scan = scanDiff(diff);
    expect(scan.touchesProtected).toBe(false);
    expect(scan.keptSections).toBe(1);
    expect(scan.diff).toBe(diff);
  });

  it('an edit of a .devdigest/ file whose content lines look like `--- a/src/x` still warns', () => {
    const diff = `diff --git a/.devdigest/agents/a.yaml b/.devdigest/agents/a.yaml
--- a/.devdigest/agents/a.yaml
+++ b/.devdigest/agents/a.yaml
@@ -1,2 +1,2 @@
--- a/src/x.ts
+++ b/src/x.ts
`;
    const scan = scanDiff(diff);
    expect(scan.touchesProtected).toBe(true);
    expect(scan.keptSections).toBe(0);
  });

  it('a binary section without path lines uses the header: protected -> dropped, ordinary -> kept', () => {
    const protectedBin = `diff --git a/.devdigest/runner/x.bin b/.devdigest/runner/x.bin
Binary files a/.devdigest/runner/x.bin and b/.devdigest/runner/x.bin differ
`;
    const ordinaryBin = `diff --git a/img/x.png b/img/x.png
Binary files a/img/x.png and b/img/x.png differ
`;
    expect(scanDiff(protectedBin)).toMatchObject({ touchesProtected: true, keptSections: 0 });
    expect(scanDiff(ordinaryBin)).toMatchObject({ touchesProtected: false, keptSections: 1 });
  });

  it('a mode-only section with an ambiguous header counts as protected when any reading is', () => {
    const diff = `diff --git a/a b/.devdigest/x b/y
old mode 100644
new mode 100755
`;
    const scan = scanDiff(diff);
    expect(scan.touchesProtected).toBe(true);
    expect(scan.keptSections).toBe(0);
  });

  it('only src/a.ts -> no warning, nothing dropped', () => {
    expect(scanDiff(SRC)).toEqual({ diff: SRC, touchesProtected: false, keptSections: 1 });
  });
});
