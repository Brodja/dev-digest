import { describe, expect, it } from "vitest";
import type { FindingRecord, ReviewRecord } from "@devdigest/shared";
import { buildFindingsIndex, countedReviews, highestSeverity } from "./counted-findings";

/* Plan 003 §6.1 / §10 — fixture F, the SAME semantics as the server twin
   server/test/smart-diff-helpers.test.ts: newest review per agent (null = own key),
   summary ignored, dismissed counted. */
const fr = (id: string, file: string, start_line: number, o: Partial<FindingRecord> = {}): FindingRecord => ({
  id,
  review_id: "r",
  severity: "WARNING",
  category: "bug",
  title: id,
  file,
  start_line,
  end_line: start_line,
  rationale: "x",
  confidence: 0.5,
  accepted_at: null,
  dismissed_at: null,
  ...o,
});
const rv = (
  id: string,
  agent_id: string | null,
  kind: "review" | "summary",
  created_at: string,
  findings: FindingRecord[],
): ReviewRecord => ({
  id,
  pr_id: "p",
  agent_id,
  run_id: null,
  kind,
  verdict: null,
  summary: null,
  score: null,
  model: null,
  created_at,
  findings,
});

const F: ReviewRecord[] = [
  rv("a-new", "A", "review", "2026-01-04", [
    fr("1", "src/a.ts", 30),
    fr("2", "src/a.ts", 10),
    fr("3", "src/a.ts", 30),
    fr("4", "src/a.ts", 5, { dismissed_at: "2026-01-05" }),
  ]),
  rv("null", null, "review", "2026-01-03", [fr("5", "src/a.ts", 20), fr("6", "README.md", 3)]),
  rv("summary", "A", "summary", "2026-01-02", [fr("7", "src/ignored.ts", 99)]),
  rv("a-old", "A", "review", "2026-01-01", [fr("8", "src/a.ts", 77), fr("9", "src/old.ts", 1)]),
];

describe("counted-findings (fixture F)", () => {
  it("counts the newest review per agent key and ignores summaries", () => {
    expect(countedReviews(F).map((r) => r.id).sort()).toEqual(["a-new", "null"]);
    expect(countedReviews(undefined)).toEqual([]);
  });

  it("is order-independent: the newest created_at wins even if listed last", () => {
    expect(countedReviews([...F].reverse()).map((r) => r.id).sort()).toEqual(["a-new", "null"]);
  });

  it("indexes by file, sorted by start_line, dismissed included, no summary/old findings", () => {
    const idx = buildFindingsIndex(F);
    const a = idx.get("src/a.ts")!;
    expect(a.map((x) => x.start_line)).toEqual([5, 10, 20, 30, 30]);
    // same unique-sorted lines the server reports as finding_lines
    expect([...new Set(a.map((x) => x.start_line))]).toEqual([5, 10, 20, 30]);
    expect(a.some((x) => x.dismissed_at)).toBe(true);
    expect(idx.get("README.md")!.map((x) => x.start_line)).toEqual([3]);
    expect(idx.has("src/ignored.ts")).toBe(false);
    expect(idx.has("src/old.ts")).toBe(false);
  });

  it("highestSeverity ranks CRITICAL > WARNING > SUGGESTION and is null when empty", () => {
    expect(highestSeverity([])).toBeNull();
    expect(
      highestSeverity([
        fr("a", "f", 1, { severity: "SUGGESTION" }),
        fr("b", "f", 2, { severity: "CRITICAL" }),
        fr("c", "f", 3),
      ]),
    ).toBe("CRITICAL");
  });
});
