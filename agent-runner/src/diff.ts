import type { UnifiedDiff, DiffHunk } from '@devdigest/shared';

/**
 * Repo-relative path prefixes whose diff sections are dropped BEFORE review.
 * These are DevDigest's own exported artifacts, not the target repo's code:
 *
 *  - `.devdigest/` — the checked-in agent config AND the ncc runner bundle
 *    (`.devdigest/runner/index.js`), a single minified megafile. GitHub rejects
 *    an inline comment on such a file with 422 "diff too large" and — because a
 *    review is all-or-nothing — fails the ENTIRE review. This prefix is the fix
 *    for that 422; it only ever appears in the diff of the export/update PR
 *    itself, but that PR would otherwise never post a passing review.
 *  - `.github/workflows/` — the generated GHA workflow; reviewing our own
 *    generated CI YAML is pure noise.
 *
 * Stripping them from the RAW diff (not just the parsed file list) matters:
 * single-pass review feeds `diff.raw` straight to the model
 * (`reviewer-core/review/run.ts`), so filtering only `files` would still spend
 * tokens on — and let the model cite — the ignored paths.
 */
export const IGNORED_DIFF_PREFIXES = ['.devdigest/', '.github/workflows/'] as const;

function isIgnoredDiffPath(path: string): boolean {
  return IGNORED_DIFF_PREFIXES.some((prefix) => path.startsWith(prefix));
}

interface PathPair {
  oldPath: string;
  newPath: string;
}

const NO_FILE = Symbol('/dev/null');
type Side = string | typeof NO_FILE | undefined;

/** Undo git's C-style quoting of a path (`\t`, `\"`, `\\`, octal bytes → UTF-8). */
function unquoteGitPath(body: string): string {
  const simple: Record<string, number> = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11 };
  const bytes: number[] = [];
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] ?? '';
    if (ch !== '\\') {
      bytes.push(...Buffer.from(ch, 'utf8'));
      continue;
    }
    const next = body[i + 1] ?? '';
    const octal = body.slice(i + 1, i + 4);
    if (/^[0-7]{3}$/.test(octal)) {
      bytes.push(parseInt(octal, 8));
      i += 3;
    } else {
      bytes.push(simple[next] ?? next.charCodeAt(0));
      i += 1;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/** A path as git prints it after `rename from `, `--- ` or `+++ `: quoted, or plain up to a TAB. */
function readPathText(text: string): string {
  const quoted = text.match(/^"((?:[^"\\]|\\.)*)"/);
  if (quoted) return unquoteGitPath(quoted[1] ?? '');
  const tab = text.indexOf('\t');
  return tab === -1 ? text : text.slice(0, tab);
}

function readMarkerPath(text: string, prefix: 'a/' | 'b/'): Side {
  const path = readPathText(text);
  if (path === '/dev/null') return NO_FILE;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/**
 * Every way the `diff --git` header can be split into an old and a new path. A
 * header with a space in a path is ambiguous, so this lists all readings; it is
 * only used when the section's own lines name no path.
 */
function headerReadings(line: string): PathPair[] {
  const rest = line.slice('diff --git '.length);
  const both = rest.match(/^"a\/((?:[^"\\]|\\.)*)" "b\/((?:[^"\\]|\\.)*)"$/);
  if (both) return [{ oldPath: unquoteGitPath(both[1] ?? ''), newPath: unquoteGitPath(both[2] ?? '') }];
  const oldQuoted = rest.match(/^"a\/((?:[^"\\]|\\.)*)" b\/(.*)$/);
  if (oldQuoted) return [{ oldPath: unquoteGitPath(oldQuoted[1] ?? ''), newPath: oldQuoted[2] ?? '' }];
  const newQuoted = rest.match(/^a\/(.*) "b\/((?:[^"\\]|\\.)*)"$/);
  if (newQuoted) return [{ oldPath: newQuoted[1] ?? '', newPath: unquoteGitPath(newQuoted[2] ?? '') }];
  if (!rest.startsWith('a/')) return [{ oldPath: '', newPath: '' }];
  const same = rest.match(/^a\/(.+) b\/\1$/);
  if (same) return [{ oldPath: same[1] ?? '', newPath: same[1] ?? '' }];
  const readings: PathPair[] = [];
  for (let i = rest.indexOf(' b/'); i !== -1; i = rest.indexOf(' b/', i + 1)) {
    readings.push({ oldPath: rest.slice(2, i), newPath: rest.slice(i + 3) });
  }
  return readings.length > 0 ? readings : [{ oldPath: '', newPath: '' }];
}

/**
 * The old and new path of one section. They come from the section's own
 * extended header (`rename from/to`, `--- a/…`, `+++ b/…`, read only before the
 * first `@@`, so a content line cannot pose as one); the `diff --git` header is
 * the fallback for sections without them (binary files, mode-only changes).
 */
function sectionReadings(section: string[]): PathPair[] {
  let oldSide: Side;
  let newSide: Side;
  let renameFrom: string | undefined;
  let renameTo: string | undefined;
  for (let i = 1; i < section.length; i++) {
    const line = section[i] ?? '';
    if (line.startsWith('@@')) break;
    if (line.startsWith('rename from ')) renameFrom = readPathText(line.slice(12));
    else if (line.startsWith('copy from ')) renameFrom = readPathText(line.slice(10));
    else if (line.startsWith('rename to ')) renameTo = readPathText(line.slice(10));
    else if (line.startsWith('copy to ')) renameTo = readPathText(line.slice(8));
    else if (line.startsWith('--- ')) oldSide = readMarkerPath(line.slice(4), 'a/');
    else if (line.startsWith('+++ ')) newSide = readMarkerPath(line.slice(4), 'b/');
  }
  const from = renameFrom ?? oldSide;
  const to = renameTo ?? newSide;
  // A new or deleted file: the real path is the one on the other side.
  const oldPath = from === NO_FILE ? to : from;
  const newPath = to === NO_FILE ? from : to;
  if (typeof oldPath === 'string' && typeof newPath === 'string') return [{ oldPath, newPath }];
  return headerReadings(section[0] ?? '');
}

export interface DiffScan {
  /** The raw diff without the sections whose new path is ignored. */
  diff: string;
  /** A header names an ignored path on either side (renames, quoted paths). */
  touchesProtected: boolean;
  /** `diff --git` sections left in `diff`. */
  keptSections: number;
}

/**
 * Drop whole `diff --git` sections whose NEW path is ignored, keeping the raw
 * text and the later-parsed file list consistent, and report whether any header
 * mentions an ignored path on either side (AC-3).
 */
export function scanDiff(raw: string): DiffScan {
  // Split into the text before the first header and one line list per section.
  const sections: string[][] = [[]];
  for (const line of raw.split('\n')) {
    if (line.startsWith('diff --git')) sections.push([]);
    sections[sections.length - 1]?.push(line);
  }
  const kept: string[] = [];
  let touchesProtected = false;
  let keptSections = 0;
  sections.forEach((section, index) => {
    if (index === 0) {
      kept.push(...section);
      return;
    }
    // An ambiguous header counts as protected when any reading is.
    const readings = sectionReadings(section);
    const dropped = readings.some((r) => isIgnoredDiffPath(r.newPath));
    if (dropped || readings.some((r) => isIgnoredDiffPath(r.oldPath))) touchesProtected = true;
    if (dropped) return;
    keptSections++;
    kept.push(...section);
  });
  return { diff: kept.join('\n'), touchesProtected, keptSections };
}

export function stripIgnoredFiles(raw: string): string {
  return scanDiff(raw).diff;
}

/**
 * Minimal unified-diff parser — a self-contained agent-runner copy of the
 * server's `git/diff-parser.ts` (not importable here: it lives outside this
 * package's owned paths and the bundle must stay self-contained, importing
 * nothing from `node_modules/@devdigest/*` or sibling packages at runtime).
 * Produces the exact `UnifiedDiff` shape the citation-grounding gate
 * (`groundFindings`, reviewer-core) needs: per-file hunks + the set of
 * new-side line numbers each hunk covers.
 *
 * Handles standard unified diff output as returned by GitHub's
 * `Accept: application/vnd.github.v3.diff` PR endpoint:
 *   diff --git a/path b/path
 *   --- a/path
 *   +++ b/path
 *   @@ -oldStart,oldLines +newStart,newLines @@
 */
export function parseUnifiedDiff(raw: string): UnifiedDiff {
  const files: UnifiedDiff['files'] = [];
  const lines = raw.split('\n');
  // A diff string that ends with a trailing newline (the overwhelmingly common
  // case — `git diff`/GitHub's diff endpoint always terminate the last line)
  // produces one extra empty element from `split('\n')`. Without dropping it,
  // that phantom "line" gets counted as a context line, over-extending the
  // last hunk's new-side line coverage by one — which would make the
  // citation-grounding gate too lenient (accepting a finding one line past
  // the real hunk).
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  let current: UnifiedDiff['files'][number] | null = null;
  let hunk: DiffHunk | null = null;
  let newLineCursor = 0;
  let gitSection = false;

  const flushHunk = () => {
    if (current && hunk) current.hunks.push(hunk);
    hunk = null;
  };
  const flushFile = () => {
    flushHunk();
    if (current) files.push(current);
    current = null;
  };

  for (const line of lines) {
    if (line.startsWith('diff --git')) {
      flushFile();
      gitSection = true;
      current = { path: '', additions: 0, deletions: 0, hunks: [] };
      continue;
    }
    // In a `diff --git` section `---` / `+++` are file headers only before its first `@@`.
    // After it they are content: an added `++ b/x`, a removed `-- a/x`.
    const inHunk = gitSection && hunk !== null;
    if (!inHunk && line.startsWith('+++ ')) {
      if (!current) current = { path: '', additions: 0, deletions: 0, hunks: [] };
      const p = line.slice(4).replace(/^b\//, '').trim();
      current.path = p === '/dev/null' ? current.path : p;
      continue;
    }
    if (!inHunk && line.startsWith('--- ')) continue;
    const hh = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hh) {
      flushHunk();
      const newStart = Number(hh[3]);
      const newLines = hh[4] ? Number(hh[4]) : 1;
      hunk = {
        file: current?.path ?? '',
        oldStart: Number(hh[1]),
        oldLines: hh[2] ? Number(hh[2]) : 1,
        newStart,
        newLines,
        newLineNumbers: [],
      };
      newLineCursor = newStart;
      continue;
    }
    if (!current || !hunk) continue;
    if (line.startsWith('+') && (inHunk || !line.startsWith('+++'))) {
      current.additions++;
      hunk.newLineNumbers.push(newLineCursor);
      newLineCursor++;
    } else if (line.startsWith('-') && (inHunk || !line.startsWith('---'))) {
      current.deletions++;
      // deletion: no new-side line consumed
    } else {
      // context line: advances new-side cursor and counts as covered
      hunk.newLineNumbers.push(newLineCursor);
      newLineCursor++;
    }
  }
  flushFile();

  return { raw, files: files.filter((f) => f.path) };
}
