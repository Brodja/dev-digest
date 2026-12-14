/* EvalCaseModal/helpers.ts — pure: the case diff's new-side lines per file and the
   browser-side check of the expected-output JSON (the API checks it again). A
   port of server/src/adapters/git/diff-parser.ts and server/src/modules/eval/helpers.ts. */
import type { ExpectedRangeInput, Severity } from "@devdigest/shared";

/** Local copy of the Severity values: a value import from @devdigest/shared breaks the Next build. */
const SEVERITIES = ["CRITICAL", "WARNING", "SUGGESTION"] as const satisfies readonly Severity[];

const MAX_RANGES = 10;

export type ProblemKey = "notJson" | "count" | "startLine" | "endLine" | "file" | "hunks";

export interface Problem {
  key: ProblemKey;
  params: Record<string, string | number>;
}

export type CheckResult = { ok: true; ranges: ExpectedRangeInput[] } | { ok: false; problem: Problem };

/** New-side line numbers per file, files in diff order. */
export function parseCaseDiff(diff: string): Map<string, number[]> {
  const files = new Map<string, number[]>();
  let path = "";
  let lines: number[] | null = null;
  let hunk: { start: number; count: number; lines: number[] } | null = null;
  let cursor = 0;

  const flushHunk = () => {
    if (!hunk || !lines) return;
    if (hunk.lines.length > 0) lines.push(...hunk.lines);
    else for (let n = hunk.start; n < hunk.start + Math.max(hunk.count, 1); n++) lines.push(n);
    hunk = null;
  };
  const flushFile = () => {
    flushHunk();
    if (path && lines) files.set(path, [...(files.get(path) ?? []), ...lines]);
    path = "";
    lines = null;
  };

  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git")) {
      flushFile();
      lines = [];
      continue;
    }
    if (line.startsWith("+++ ")) {
      if (!lines) lines = [];
      const p = line.slice(4).replace(/^b\//, "").trim();
      if (p !== "/dev/null") path = p;
      continue;
    }
    if (line.startsWith("--- ")) continue;
    const hh = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hh) {
      flushHunk();
      const start = Number(hh[3]);
      hunk = { start, count: hh[4] ? Number(hh[4]) : 1, lines: [] };
      cursor = start;
      continue;
    }
    if (!lines || !hunk) continue;
    if (line.startsWith("-") && !line.startsWith("---")) continue; // deletion: no new-side line
    hunk.lines.push(cursor); // added or context line
    cursor++;
  }
  flushFile();
  return files;
}

function isInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v);
}

function isRange(v: unknown): v is ExpectedRangeInput {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  if (typeof r.file !== "string" || !isInt(r.start_line)) return false;
  if (r.end_line !== undefined && !isInt(r.end_line)) return false;
  if (r.severity !== undefined && !(SEVERITIES as readonly unknown[]).includes(r.severity)) return false;
  if (r.category !== undefined && typeof r.category !== "string") return false;
  if (r.title !== undefined && typeof r.title !== "string") return false;
  return true;
}

const fail = (key: ProblemKey, params: Problem["params"] = {}): CheckResult => ({
  ok: false,
  problem: { key, params },
});

/** AC-56 / AC-20: the first problem of the expected-output text, or the ranges to send. */
export function checkExpected(text: string, files: Map<string, number[]>): CheckResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail("notJson");
  }
  if (!Array.isArray(parsed) || !parsed.every(isRange)) return fail("notJson");
  const ranges: ExpectedRangeInput[] = parsed;
  if (ranges.length < 1 || ranges.length > MAX_RANGES) return fail("count");

  for (let index = 0; index < ranges.length; index++) {
    const r = ranges[index] as ExpectedRangeInput;
    const end = r.end_line ?? r.start_line;
    if (r.start_line < 1) return fail("startLine", { index });
    if (end < r.start_line) return fail("endLine", { index });
    const set = files.get(r.file);
    if (!set) return fail("file", { index });
    // Walk the file's new-side lines (bounded by the patch), never start..end: the text may hold 1e300.
    const overlaps = set.some((n) => n >= r.start_line && n <= end);
    if (!overlaps) return fail("hunks", { index, a: r.start_line, b: end, file: r.file });
  }
  return { ok: true, ranges: ranges.map((r) => ({ ...r, end_line: r.end_line ?? r.start_line })) };
}

/** The valid array plus one skeleton range on the first file's first new-side line. */
export function appendSkeleton(text: string, files: Map<string, number[]>): string {
  const list: unknown[] = JSON.parse(text);
  let file = "";
  let line = 1;
  for (const [path, lines] of files) {
    file = path;
    line = lines[0] ?? 1;
    if (lines.length > 0) break;
  }
  list.push({ severity: "WARNING", category: "bug", title: "", file, start_line: line, end_line: line });
  return JSON.stringify(list, null, 2);
}

export function lineLabel(start: number, end: number): string {
  return start === end ? `${start}` : `${start}-${end}`;
}

export type LineKind = "add" | "del" | "hunk" | "plain";

export function lineKind(line: string): LineKind {
  if (line.startsWith("+") && !line.startsWith("+++")) return "add";
  if (line.startsWith("-") && !line.startsWith("---")) return "del";
  if (line.startsWith("@@")) return "hunk";
  return "plain";
}
