// Covers:
// - NFR-2: client eval.ts is byte-identical to the server copy (compared as text)
// - NFR-2: eval-ci.ts no longer defines the five template shapes; eval.ts exports them
// - C-1/C-2/C-3: case record, ExpectedRange (end_line required in records, optional in requests)
// - C-6/C-7: EvalCaseInput and EvalCaseUpdate ("at least one field"; no min/max in requests, §12)
// - C-8/C-10/C-12: run record (status values, nullable metrics), detail and result fields
// - C-14/C-15/C-16: dashboard agent, recall_series length, OkResult
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  EvalCaseRecord,
  EvalCaseInput,
  EvalCaseUpdate,
  ExpectedRange,
  ExpectedRangeInput,
  EvalRunRecord,
  EvalRunDetail,
  EvalRunResult,
  EvalDashboardAgent,
  EvalOkResult,
} from "@/vendor/shared/contracts/eval";

const root = path.resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

const U = "6f9c1d0e-2b3a-4c5d-8e7f-0a1b2c3d4e5f";
const TS = "2026-12-10T10:00:00.000Z";

const range = { file: "a.ts", start_line: 3, end_line: 4 };
const run = {
  id: U, agent_id: U, agent_name: "A", status: "done", ran_at: TS, finished_at: TS,
  agent_version: 1, provider: "openrouter", model: "m", dataset_version: 1,
  cases_total: 2, cases_done: 2, cases_passed: 1, cases_failed: 1, cases_errored: 0,
  recall: 0.5, precision: null, grounding_pass_rate: 1,
  must_find_total: 1, must_find_matched: 1, true_positives: 1, false_positives: 0,
  candidate_findings: 2, invalid_citations: 0, tokens_in: 1, tokens_out: 1,
  cost_usd: null, duration_ms: 10, error: null,
};

describe("eval contract copies (NFR-2)", () => {
  it("client eval.ts is byte-identical to the server copy", () => {
    expect(read("client/src/vendor/shared/contracts/eval.ts")).toBe(
      read("server/src/vendor/shared/contracts/eval.ts"),
    );
  });

  it("eval-ci.ts no longer defines the template shapes; eval.ts does", () => {
    const ci = read("client/src/vendor/shared/contracts/eval-ci.ts");
    const ev = read("client/src/vendor/shared/contracts/eval.ts");
    for (const n of ["EvalCaseInput", "EvalRunRecord", "EvalRunResult", "EvalTrendPoint", "EvalDashboard"]) {
      expect(ci).not.toMatch(new RegExp(`export const ${n}\\b`));
      expect(ev).toMatch(new RegExp(`export const ${n}\\b`));
    }
  });
});

describe("cases (C-1..C-7, C-16)", () => {
  const record = {
    id: U, owner_kind: "agent", owner_id: U, name: "n", kind: "must_find",
    input_diff: "diff", input_meta: { title: "t", body: null },
    expected_output: [range], source_finding_id: null, last_result: null,
    created_at: TS, updated_at: TS,
  };

  it("accepts a full case record and rejects a wrong owner_kind / kind", () => {
    expect(EvalCaseRecord.safeParse(record).success).toBe(true);
    expect(EvalCaseRecord.safeParse({ ...record, owner_kind: "skill" }).success).toBe(false);
    expect(EvalCaseRecord.safeParse({ ...record, kind: "other" }).success).toBe(false);
    const { last_result: _l, ...noLast } = record;
    expect(EvalCaseRecord.safeParse(noLast).success).toBe(false);
  });

  it("accepts a last_result with the C-3 status values only", () => {
    const lr = { run_id: U, ran_at: TS, status: "pass", expected_count: 1, got_count: 1, duration_ms: null, cost_usd: null, error: null };
    expect(EvalCaseRecord.safeParse({ ...record, last_result: lr }).success).toBe(true);
    expect(EvalCaseRecord.safeParse({ ...record, last_result: { ...lr, status: "pending" } }).success).toBe(false);
  });

  it("record range needs end_line >= 1; request range may omit end_line", () => {
    expect(ExpectedRange.safeParse({ file: "a", start_line: 1 }).success).toBe(false);
    expect(ExpectedRange.safeParse({ file: "a", start_line: 0, end_line: 1 }).success).toBe(false);
    expect(ExpectedRangeInput.safeParse({ file: "a", start_line: 1 }).success).toBe(true);
    expect(ExpectedRange.safeParse({ ...range, severity: "BAD" }).success).toBe(false);
  });

  it("request bodies carry no min/max, but reject wrong types and a non-uuid id", () => {
    expect(EvalCaseInput.safeParse({ source_finding_id: U, name: "", expected_output: [] }).success).toBe(true);
    expect(EvalCaseInput.safeParse({ source_finding_id: "x", name: "n", expected_output: [] }).success).toBe(false);
    expect(EvalCaseInput.safeParse({ source_finding_id: U, name: 1, expected_output: [] }).success).toBe(false);
    expect(EvalCaseInput.safeParse({ source_finding_id: U, name: "n" }).success).toBe(false);
  });

  it("update needs at least one of name / expected_output", () => {
    expect(EvalCaseUpdate.safeParse({}).success).toBe(false);
    expect(EvalCaseUpdate.safeParse({ name: "x" }).success).toBe(true);
    expect(EvalCaseUpdate.safeParse({ expected_output: [{ file: "a", start_line: 1 }] }).success).toBe(true);
  });

  it("OkResult is exactly { ok: true }", () => {
    expect(EvalOkResult.safeParse({ ok: true }).success).toBe(true);
    expect(EvalOkResult.safeParse({ ok: false }).success).toBe(false);
  });
});

describe("runs and dashboard (C-8..C-15)", () => {
  it("accepts a run record with nullable metrics; rejects unknown status/provider and cases_total 0", () => {
    expect(EvalRunRecord.safeParse(run).success).toBe(true);
    expect(EvalRunRecord.safeParse({ ...run, status: "pending" }).success).toBe(false);
    expect(EvalRunRecord.safeParse({ ...run, provider: "x" }).success).toBe(false);
    expect(EvalRunRecord.safeParse({ ...run, cases_total: 0 }).success).toBe(false);
    expect(EvalRunRecord.safeParse({ ...run, cases_total: 51 }).success).toBe(false);
    expect(EvalRunRecord.safeParse({ ...run, agent_version: 0 }).success).toBe(false);
  });

  const result = {
    case_id: U, case_name: "n", kind: "must_not_flag", status: "pending",
    expected_output: [range], expected_count: 1, got_count: 0,
    findings: [{ ...range, severity: "WARNING", category: "c", title: "t", match: "none" }],
    candidate_findings: 0, invalid_citations: 0, tokens_in: 0, tokens_out: 0,
    cost_usd: null, duration_ms: null, error: null,
  };

  it("result accepts pending and match values; detail adds prompt, strategy, skills, results", () => {
    expect(EvalRunResult.safeParse(result).success).toBe(true);
    expect(EvalRunResult.safeParse({ ...result, findings: [{ ...result.findings[0], match: "tp" }] }).success).toBe(false);
    const detail = { ...run, system_prompt: "p", strategy: "auto", skills: [{ name: "s", version: 1 }], results: [result] };
    expect(EvalRunDetail.safeParse(detail).success).toBe(true);
    expect(EvalRunDetail.safeParse({ ...detail, skills: [{ name: "s", version: 0 }] }).success).toBe(false);
    const { system_prompt: _p, ...noPrompt } = detail;
    expect(EvalRunDetail.safeParse(noPrompt).success).toBe(false);
  });

  it("dashboard agent holds at most 10 recall_series values", () => {
    const agent = {
      agent_id: U, name: "A", provider: "openai", model: "m", cases_total: 0,
      latest_run: null, active_run: null, recall_series: Array(10).fill(0.5),
    };
    expect(EvalDashboardAgent.safeParse(agent).success).toBe(true);
    expect(EvalDashboardAgent.safeParse({ ...agent, recall_series: Array(11).fill(0.5) }).success).toBe(false);
    expect(EvalDashboardAgent.safeParse({ ...agent, recall_series: [null] }).success).toBe(false);
  });
});
