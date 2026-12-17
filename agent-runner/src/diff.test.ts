import { describe, it, expect } from 'vitest';
import type { Finding } from '@devdigest/shared';
import { groundFindings } from '@devdigest/reviewer-core';
import { parseUnifiedDiff, stripIgnoredFiles } from './diff.js';

/**
 * Sanity test for the self-authored unified-diff parser (agent-runner cannot
 * import the server's `git/diff-parser.ts` — outside owned paths and would
 * break the ncc bundle's self-containment). Must produce the exact
 * `UnifiedDiff`/`DiffHunk` shape the citation-grounding gate needs: per-file
 * hunks with the set of new-side line numbers they cover.
 */
export const FIXTURE_DIFF_RAW = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -9,3 +9,4 @@
 host: 'localhost',
+apiKey: 'sk_live_abcdef123456',
 port: 3000,
 timeout: 30,
`;

describe('parseUnifiedDiff', () => {
  it('parses a single-file, single-hunk diff into files + hunks + new-side line numbers', () => {
    const diff = parseUnifiedDiff(FIXTURE_DIFF_RAW);

    expect(diff.raw).toBe(FIXTURE_DIFF_RAW);
    expect(diff.files).toHaveLength(1);
    const file = diff.files[0]!;
    expect(file.path).toBe('src/config.ts');
    expect(file.additions).toBe(1);
    expect(file.deletions).toBe(0);
    expect(file.hunks).toHaveLength(1);

    const hunk = file.hunks[0]!;
    expect(hunk.oldStart).toBe(9);
    expect(hunk.oldLines).toBe(3);
    expect(hunk.newStart).toBe(9);
    expect(hunk.newLines).toBe(4);
    // context(9), added(10), context(11), context(12)
    expect(hunk.newLineNumbers).toEqual([9, 10, 11, 12]);
  });

  it('a line NOT covered by any hunk (e.g. 999) is absent from new-side line numbers', () => {
    const diff = parseUnifiedDiff(FIXTURE_DIFF_RAW);
    const covered = new Set(diff.files[0]!.hunks.flatMap((h) => h.newLineNumbers));
    expect(covered.has(999)).toBe(false);
  });

  it('handles multiple files', () => {
    const raw = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,1 +1,2 @@
 line one
+line two
diff --git a/b.ts b/b.ts
--- a/b.ts
+++ b/b.ts
@@ -5,2 +5,2 @@
-old line
+new line
 unchanged
`;
    const diff = parseUnifiedDiff(raw);
    expect(diff.files.map((f) => f.path)).toEqual(['a.ts', 'b.ts']);
    expect(diff.files[1]!.deletions).toBe(1);
    expect(diff.files[1]!.additions).toBe(1);
  });
});

describe('stripIgnoredFiles', () => {
  const raw = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -1,1 +1,2 @@
 keep me
+real change
diff --git a/.devdigest/runner/index.js b/.devdigest/runner/index.js
--- a/.devdigest/runner/index.js
+++ b/.devdigest/runner/index.js
@@ -1,1 +1,1 @@
-old bundle
+new bundle
diff --git a/.github/workflows/devdigest-review.yml b/.github/workflows/devdigest-review.yml
--- a/.github/workflows/devdigest-review.yml
+++ b/.github/workflows/devdigest-review.yml
@@ -1,1 +1,2 @@
 name: DevDigest Review
+on: pull_request
`;

  it('drops the .devdigest/ runner bundle (the source of the GitHub 422)', () => {
    const files = parseUnifiedDiff(stripIgnoredFiles(raw)).files.map((f) => f.path);
    expect(files).not.toContain('.devdigest/runner/index.js');
  });

  it('drops the generated .github/workflows/ file', () => {
    const files = parseUnifiedDiff(stripIgnoredFiles(raw)).files.map((f) => f.path);
    expect(files).not.toContain('.github/workflows/devdigest-review.yml');
  });

  it('keeps the target repo files untouched', () => {
    const diff = parseUnifiedDiff(stripIgnoredFiles(raw));
    expect(diff.files.map((f) => f.path)).toEqual(['src/config.ts']);
    expect(diff.files[0]!.additions).toBe(1);
    // the kept section's content survives verbatim
    expect(diff.raw).toContain('+real change');
    expect(diff.raw).not.toContain('new bundle');
  });

  it('is a no-op when nothing is ignored', () => {
    expect(stripIgnoredFiles(FIXTURE_DIFF_RAW)).toBe(FIXTURE_DIFF_RAW);
  });
});

const critical = (line: number): Finding => ({
  id: `line-${line}`,
  severity: 'CRITICAL',
  category: 'security',
  title: 't',
  file: 'src/a.ts',
  start_line: line,
  end_line: line,
  rationale: 'r',
  confidence: 0.9,
});

// A changed line of a hunk that looks like a file header: the added `++ b/zzz` and the removed `-- a/old`.
// New side: 1 const x · 2 /* · 3 ++ b/zzz · 4 */ · 5 eval(input); · 6 const y.
const HEADER_LIKE_DIFF = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,6 @@
 const x = 1;
+/*
+++ b/zzz
--- a/old
+*/
+eval(input);
 const y = 2;
diff --git a/src/b.ts b/src/b.ts
--- a/src/b.ts
+++ b/src/b.ts
@@ -5,1 +5,2 @@
 keep
+added`;

describe('parseUnifiedDiff: a changed line that looks like a file header', () => {
  it('keeps the path of the file, and the next section gets its own', () => {
    const diff = parseUnifiedDiff(HEADER_LIKE_DIFF);
    // Expected: the headers of each `diff --git` section name the file; `++ b/zzz` after @@ renames nothing.
    expect(diff.files.map((f) => f.path)).toEqual(['src/a.ts', 'src/b.ts']);
    // Expected: the second section starts with its own headers, so its lines count from its own @@.
    expect(diff.files[1]!.hunks[0]!.newLineNumbers).toEqual([5, 6]);
  });

  it('counts the added and the removed line, and the numbers after them do not shift', () => {
    const file = parseUnifiedDiff(HEADER_LIKE_DIFF).files[0]!;
    // Expected: /*, ++ b/zzz, */ and eval(input) are the four added lines.
    expect(file.additions).toBe(4);
    // Expected: -- a/old is the one removed line.
    expect(file.deletions).toBe(1);
    // Expected: all six lines of the new side; the removed line takes no number.
    expect(file.hunks[0]!.newLineNumbers).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('counts `++i;` as added and `--i;` as removed, also in a second hunk', () => {
    const diff = parseUnifiedDiff(`diff --git a/src/c.ts b/src/c.ts
--- a/src/c.ts
+++ b/src/c.ts
@@ -1,1 +1,1 @@
 one
@@ -10,3 +10,3 @@
 ten
---i;
+++i;
 twelve`);
    const file = diff.files[0]!;
    // Expected: one line replaced by another, not two context lines.
    expect([file.additions, file.deletions]).toEqual([1, 1]);
    // Expected: ten, ++i; and twelve — the removed --i; takes no number.
    expect(file.hunks[1]!.newLineNumbers).toEqual([10, 11, 12]);
  });

  it('a CRITICAL finding on the real file survives groundFindings', () => {
    const diff = parseUnifiedDiff(HEADER_LIKE_DIFF);
    const onEval = critical(5);
    const onLast = critical(6);
    const result = groundFindings([onEval, onLast], diff);
    // Expected: both cite lines of src/a.ts that the hunk covers, so the gate keeps them.
    expect(result.kept.map((k) => [k.file, k.start_line])).toEqual([
      ['src/a.ts', 5],
      ['src/a.ts', 6],
    ]);
    // Expected: nothing is dropped as "not present in diff".
    expect(result.dropped).toEqual([]);
  });

  it('a diff without `diff --git` is read as before: the path comes from +++', () => {
    const diff = parseUnifiedDiff('--- a/src/d.ts\n+++ b/src/d.ts\n@@ -1,2 +1,2 @@\n one\n-two\n+deux');
    // Expected: one file with the path of its +++ line.
    expect(diff.files.map((f) => f.path)).toEqual(['src/d.ts']);
    // Expected: one added and one removed line, the new side is one and deux.
    expect([diff.files[0]!.additions, diff.files[0]!.deletions, diff.files[0]!.hunks[0]!.newLineNumbers]).toEqual([
      1,
      1,
      [1, 2],
    ]);
  });
});
