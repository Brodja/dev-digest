import { describe, it, expect } from 'vitest';
import type { Finding } from '@devdigest/shared';
import { groundFindings, groundingSummary } from '../src/platform/grounding.js';
import { parseUnifiedDiff } from '../src/adapters/git/diff-parser.js';

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,
diff --git a/src/api/users.ts b/src/api/users.ts
--- a/src/api/users.ts
+++ b/src/api/users.ts
@@ -44,2 +44,6 @@
   const users = await db.users.findMany();
+  for (const u of users) {
+    const posts = await db.posts.findMany({ userId: u.id });
+    result.push({ ...u, posts });
+  }`;

function f(partial: Partial<Finding>): Finding {
  return {
    id: 'x',
    severity: 'WARNING',
    category: 'bug',
    title: 't',
    file: 'src/config.ts',
    start_line: 12,
    end_line: 12,
    rationale: 'r',
    confidence: 0.8,
    ...partial,
  };
}

describe('citation grounding gate', () => {
  const diff = parseUnifiedDiff(DIFF);

  it('keeps a finding whose line intersects a real hunk', () => {
    const res = groundFindings([f({ file: 'src/config.ts', start_line: 12, end_line: 12 })], diff);
    expect(res.kept).toHaveLength(1);
    expect(res.dropped).toHaveLength(0);
  });

  it('drops a finding whose line does NOT intersect any hunk', () => {
    const res = groundFindings(
      [f({ file: 'src/config.ts', start_line: 999, end_line: 999 })],
      diff,
    );
    expect(res.kept).toHaveLength(0);
    expect(res.dropped[0]!.reason).toMatch(/do not intersect/);
  });

  it('drops a finding whose file is not in the diff', () => {
    const res = groundFindings([f({ file: 'src/not-here.ts' })], diff);
    expect(res.kept).toHaveLength(0);
    expect(res.dropped[0]!.reason).toMatch(/not present in diff/);
  });

  it('full-file kinds (secret_leak) ground against the file, not a hunk', () => {
    const res = groundFindings(
      [f({ file: 'src/config.ts', start_line: 1, end_line: 1, kind: 'secret_leak' })],
      diff,
    );
    expect(res.kept).toHaveLength(1);
  });

  it('range intersection across N+1 hunk lines', () => {
    const res = groundFindings(
      [f({ file: 'src/api/users.ts', start_line: 45, end_line: 52, category: 'perf' })],
      diff,
    );
    expect(res.kept).toHaveLength(1);
  });

  it('groundingSummary reports kept/total', () => {
    const res = groundFindings(
      [
        f({ file: 'src/config.ts', start_line: 12, end_line: 12 }),
        f({ file: 'src/config.ts', start_line: 999, end_line: 999 }),
      ],
      diff,
    );
    expect(groundingSummary(res)).toBe('1/2 passed');
  });
});

describe('unified diff parser', () => {
  it('extracts files and new-side line numbers', () => {
    const diff = parseUnifiedDiff(DIFF);
    expect(diff.files.map((f) => f.path)).toEqual(['src/config.ts', 'src/api/users.ts']);
    const config = diff.files[0]!;
    expect(config.additions).toBe(1);
    expect(config.hunks[0]!.newLineNumbers).toContain(11); // the added stripeKey line
  });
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
    expect(diff.files.map((file) => file.path)).toEqual(['src/a.ts', 'src/b.ts']);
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
    const onEval = f({ severity: 'CRITICAL', category: 'security', file: 'src/a.ts', start_line: 5, end_line: 5 });
    const onLast = f({ severity: 'CRITICAL', category: 'security', file: 'src/a.ts', start_line: 6, end_line: 6 });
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
    expect(diff.files.map((file) => file.path)).toEqual(['src/d.ts']);
    // Expected: one added and one removed line, the new side is one and deux.
    expect([diff.files[0]!.additions, diff.files[0]!.deletions, diff.files[0]!.hunks[0]!.newLineNumbers]).toEqual([
      1,
      1,
      [1, 2],
    ]);
  });
});
