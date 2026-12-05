import { describe, it, expect } from "vitest";
import type { FindingRecord, ReviewRecord } from "@devdigest/shared";
import { latestVerdict } from "./helpers";

// Plan 013 H1 / H2 (pure part): which review the verdict banner shows, and the counts on it (AC-51, AC-52).
// Planner decision (plan §12): latest = the newest `kind = "review"` row (the API lists newest first);
// counts as on the Agent runs tab: every finding, and the CRITICAL ones that are not dismissed.
const finding = (id: string, severity: FindingRecord["severity"], dismissed_at: string | null = null): FindingRecord => ({
  id,
  severity,
  category: "bug",
  title: `Finding ${id}`,
  file: "src/a.ts",
  start_line: 1,
  end_line: 2,
  rationale: "why",
  suggestion: null,
  confidence: 0.9,
  kind: "finding",
  review_id: "rev",
  accepted_at: null,
  dismissed_at,
});

const review = (patch: Partial<ReviewRecord> = {}): ReviewRecord => ({
  id: "rev",
  pr_id: "p1",
  agent_id: "agent-1",
  run_id: "run-1",
  agent_name: "General Reviewer",
  kind: "review",
  verdict: "request_changes",
  summary: "The review's own summary.",
  score: 61,
  model: "m",
  grounding: null,
  created_at: "2026-12-05T11:00:00.000Z",
  findings: [finding("f1", "CRITICAL"), finding("f2", "CRITICAL", "2026-12-05T11:30:00.000Z"), finding("f3", "WARNING")],
  ...patch,
});

describe("latestVerdict", () => {
  it("is null while the PR has no review: no list yet, an empty list, or only a summary row (AC-52)", () => {
    expect(latestVerdict(undefined)).toBeNull();
    expect(latestVerdict([])).toBeNull();
    expect(latestVerdict([review({ kind: "summary" })])).toBeNull();
  });

  it("is null for a review row that has no verdict (a run that failed before it produced one)", () => {
    expect(latestVerdict([review({ verdict: null, score: null, findings: [] })])).toBeNull();
  });

  it("reads verdict and score from the review, counts every finding and only the undismissed CRITICAL ones as blockers (AC-51)", () => {
    expect(latestVerdict([review()])).toEqual({ verdict: "request_changes", score: 61, findingsCount: 3, blockers: 1 });
    expect(latestVerdict([review({ verdict: "approve", score: 95, findings: [] })])).toEqual({
      verdict: "approve",
      score: 95,
      findingsCount: 0,
      blockers: 0,
    });
    // a review without a score keeps the verdict, the score is null (no PR SCORE ring)
    expect(latestVerdict([review({ verdict: "comment", score: null })])).toMatchObject({ verdict: "comment", score: null });
  });

  it("the newest review wins: the first review row of the newest-first list, not the best or the worst one; a summary row in front is skipped", () => {
    const newest = review({ id: "new", verdict: "approve", score: 95, findings: [], created_at: "2026-12-05T12:00:00.000Z" });
    const older = review({ id: "old", verdict: "request_changes", score: 20, created_at: "2026-12-05T10:00:00.000Z" });
    expect(latestVerdict([newest, older])).toEqual({ verdict: "approve", score: 95, findingsCount: 0, blockers: 0 });
    expect(latestVerdict([review({ id: "sum", kind: "summary", verdict: "approve", score: 99 }), older])).toMatchObject({
      verdict: "request_changes",
      score: 20,
    });
  });
});
