import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PrBriefRecord } from "@/vendor/shared/contracts/brief";

// Plan 011 H16 / NFR-5: the client's copy of the brief shapes (C-1...C-7) equals the server's canonical copy.
// The server copy is compared as text, never imported: the client CI job installs no server dependencies
// (importing it fails on `zod`). Only the client schema is validated; expected values come from the spec's
// C-1...C-7 tables, not from either copy.

// ---- the fixture: one brief with every optional-looking field filled ----
const FIXTURE = {
  pr_id: "6f9c1d0e-2b3a-4c5d-8e7f-0a1b2c3d4e5f",
  head_sha: "abcdef0123456789abcdef0123456789abcdef01",
  stale: false,
  generated_at: "2026-12-05T10:00:00.000Z",
  provider: "openrouter",
  model: "deepseek/deepseek-v4-flash",
  summary: "Moves the config loading into one module.",
  risks: {
    risks: [
      {
        kind: "behaviour change",
        title: "Config defaults changed",
        explanation: "The default port moved from 3000 to 3001.",
        severity: "medium",
        file_refs: ["src/config.ts"],
      },
    ],
  },
  review_focus: [{ file: "src/config.ts", line: 12, reason: "the new default lives here" }],
  intent: { intent: "Centralise config", in_scope: ["loader"], out_of_scope: ["auth"] },
  blast: {
    changed_symbols: [{ name: "loadConfig", file: "src/config.ts", kind: "function" }],
    downstream: [
      {
        symbol: "loadConfig",
        callers: [{ name: "boot", file: "src/server.ts", line: 3 }],
        endpoints_affected: ["GET /users"],
        crons_affected: [],
      },
    ],
    summary: "1 changed symbol(s), 1 caller(s)",
  },
  history: null,
  missing_inputs: [{ input: "blast", reason: "flag_off" }],
  specs_used: [{ path: "specs/a.md", tokens: 1200 }],
  specs_skipped: [{ path: "specs/b.md", reason: "over_budget" }],
  dropped: { risks: 1, review_focus: 2 },
  tokens_in: 8200,
  tokens_out: 1300,
  cost_usd: 0.014,
};

// C-1 field table: every field is required; `bad` is a value of the wrong type or outside the range.
const REQUIRED_FIELDS: { field: string; bad: unknown }[] = [
  { field: "pr_id", bad: "not-a-uuid" },
  { field: "head_sha", bad: 7 },
  { field: "stale", bad: "yes" },
  { field: "generated_at", bad: "yesterday" },
  { field: "provider", bad: "gemini" },
  { field: "model", bad: 7 },
  { field: "summary", bad: "" },
  { field: "risks", bad: [] },
  { field: "review_focus", bad: "none" },
  { field: "intent", bad: "text" },
  { field: "blast", bad: "text" },
  { field: "history", bad: [] },
  { field: "missing_inputs", bad: "none" },
  { field: "specs_used", bad: "none" },
  { field: "specs_skipped", bad: "none" },
  { field: "dropped", bad: 3 },
  { field: "tokens_in", bad: 1.5 },
  { field: "tokens_out", bad: "many" },
  { field: "cost_usd", bad: "free" },
];

describe("PR Brief contract, client copy (NFR-5)", () => {
  it("parses the fixture and rejects a body without each C-1 field", () => {
    expect(PrBriefRecord.safeParse(FIXTURE).success).toBe(true);
    // null is a legal value of intent, blast and cost_usd: a body with those three null still parses
    expect(PrBriefRecord.safeParse({ ...FIXTURE, intent: null, blast: null, cost_usd: null }).success).toBe(true);

    for (const { field } of REQUIRED_FIELDS) {
      const body: Record<string, unknown> = { ...FIXTURE };
      delete body[field];
      expect(PrBriefRecord.safeParse(body).success, `a body without ${field} must fail`).toBe(false);
    }
    expect(Object.keys(PrBriefRecord.shape).sort()).toEqual(REQUIRED_FIELDS.map((f) => f.field).sort());
  });

  it("rejects a wrong type or an out-of-range value in each C-1 field", () => {
    for (const { field, bad } of REQUIRED_FIELDS) {
      expect(PrBriefRecord.safeParse({ ...FIXTURE, [field]: bad }).success, `${field} = ${JSON.stringify(bad)}`).toBe(false);
    }
  });

  it("keeps the limits of C-1...C-7", () => {
    const parses = (patch: Record<string, unknown>) => PrBriefRecord.safeParse({ ...FIXTURE, ...patch }).success;
    // C-1 summary: 1-600 characters
    expect(parses({ summary: "x".repeat(600) })).toBe(true);
    expect(parses({ summary: "x".repeat(601) })).toBe(false);
    // C-2 file_refs: at least one; severity: high | medium | low
    const risk = FIXTURE.risks.risks[0]!;
    expect(parses({ risks: { risks: [{ ...risk, file_refs: [] }] } })).toBe(false);
    expect(parses({ risks: { risks: [{ ...risk, severity: "critical" }] } })).toBe(false);
    expect(parses({ risks: { risks: [{ ...risk, severity: "low" }] } })).toBe(true);
    // C-3 line: integer >= 0 (0 = the whole file)
    const focus = FIXTURE.review_focus[0]!;
    expect(parses({ review_focus: [{ ...focus, line: 0 }] })).toBe(true);
    expect(parses({ review_focus: [{ ...focus, line: -1 }] })).toBe(false);
    expect(parses({ review_focus: [{ ...focus, line: 1.5 }] })).toBe(false);
    // C-4 input / reason are closed lists
    expect(parses({ missing_inputs: [{ input: "history", reason: "flag_off" }] })).toBe(false);
    expect(parses({ missing_inputs: [{ input: "specs", reason: "none_attached" }] })).toBe(true);
    expect(parses({ missing_inputs: [{ input: "specs", reason: "boom" }] })).toBe(false);
    // C-5 tokens is an integer; C-6 reason is one of four
    expect(parses({ specs_used: [{ path: "specs/a.md", tokens: 1.5 }] })).toBe(false);
    for (const reason of ["missing", "unreadable", "too_large", "over_budget"]) {
      expect(parses({ specs_skipped: [{ path: "specs/b.md", reason }] })).toBe(true);
    }
    expect(parses({ specs_skipped: [{ path: "specs/b.md", reason: "huge" }] })).toBe(false);
    // C-7 counts are integers >= 0
    expect(parses({ dropped: { risks: -1, review_focus: 0 } })).toBe(false);
    expect(parses({ dropped: { risks: 0 } })).toBe(false);
  });

  it("has exactly the C-2, C-3 and C-7 nested fields", () => {
    const { risks, review_focus, dropped } = PrBriefRecord.shape;
    expect(Object.keys(risks.shape.risks.element.shape).sort()).toEqual([
      "explanation",
      "file_refs",
      "kind",
      "severity",
      "title",
    ]);
    expect(Object.keys(review_focus.element.shape).sort()).toEqual(["file", "line", "reason"]);
    expect(Object.keys(dropped.shape).sort()).toEqual(["review_focus", "risks"]);
  });

  it("is a byte-identical copy of the server contract", () => {
    const root = path.resolve(__dirname, "../../..");
    const read = (p: string) => readFileSync(path.join(root, p), "utf8");
    expect(read("client/src/vendor/shared/contracts/brief.ts")).toBe(
      read("server/src/vendor/shared/contracts/brief.ts"),
    );
  });
});
