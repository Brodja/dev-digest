import { describe, it, expect } from "vitest";
// Value imports by relative path on purpose: the `@devdigest/shared` barrel breaks the Next build when
// imported as a value (client/INSIGHTS.md), and this test needs both copies side by side.
import { PrBriefRecord as ClientRecord } from "../vendor/shared/contracts/brief";
import { PrBriefRecord as ServerRecord } from "../../../server/src/vendor/shared/contracts/brief";

// Plan 011 H16 / NFR-5: the client's copy of the brief shapes (C-1...C-7) equals the server's canonical copy.
// Expected values come from the spec's C-1...C-7 tables, not from either copy.

// ---- a loose, library-independent walk of a zod 3 schema (the two copies resolve two zod instances) ----
interface ZodLike {
  _def: {
    typeName: string;
    shape?: () => Record<string, ZodLike>;
    type?: ZodLike;
    innerType?: ZodLike;
    values?: string[];
    checks?: { kind: string; value?: number }[];
    minLength?: { value: number } | null;
    maxLength?: { value: number } | null;
  };
}

type Shape = Record<string, unknown>;

function walk(schema: ZodLike): Shape {
  const d = schema._def;
  switch (d.typeName) {
    case "ZodObject": {
      const shape = d.shape!();
      const props: Record<string, Shape> = {};
      for (const key of Object.keys(shape).sort()) props[key] = walk(shape[key]!);
      return { type: "object", props };
    }
    case "ZodArray":
      return { type: "array", item: walk(d.type!), min: d.minLength?.value ?? null, max: d.maxLength?.value ?? null };
    case "ZodNullable":
      return { type: "nullable", inner: walk(d.innerType!) };
    case "ZodOptional":
      return { type: "optional", inner: walk(d.innerType!) };
    case "ZodEnum":
      return { type: "enum", values: [...d.values!] };
    case "ZodString":
    case "ZodNumber":
      return { type: d.typeName, checks: (d.checks ?? []).map((c) => `${c.kind}${c.value ?? ""}`).sort() };
    default:
      return { type: d.typeName };
  }
}

const pick = (shape: Shape, key: string): Shape => (shape.props as Record<string, Shape>)[key]!;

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

interface Copy {
  safeParse: (value: unknown) => { success: boolean };
  shape: Record<string, unknown>;
}
const COPIES: [string, Copy][] = [
  ["client copy", ClientRecord],
  ["server copy", ServerRecord],
];

describe("PR Brief contract copies (NFR-5)", () => {
  describe.each(COPIES)("%s", (_name, schema) => {
    it("parses the fixture and rejects a body without each C-1 field", () => {
      expect(schema.safeParse(FIXTURE).success).toBe(true);
      // null is a legal value of intent, blast and cost_usd: a body with those three null still parses
      expect(schema.safeParse({ ...FIXTURE, intent: null, blast: null, cost_usd: null }).success).toBe(true);

      for (const { field } of REQUIRED_FIELDS) {
        const body: Record<string, unknown> = { ...FIXTURE };
        delete body[field];
        expect(schema.safeParse(body).success, `a body without ${field} must fail`).toBe(false);
      }
      expect(Object.keys(schema.shape).sort()).toEqual(REQUIRED_FIELDS.map((f) => f.field).sort());
    });

    it("rejects a wrong type or an out-of-range value in each C-1 field", () => {
      for (const { field, bad } of REQUIRED_FIELDS) {
        expect(schema.safeParse({ ...FIXTURE, [field]: bad }).success, `${field} = ${JSON.stringify(bad)}`).toBe(false);
      }
    });

    it("keeps the limits of C-1...C-7", () => {
      const parses = (patch: Record<string, unknown>) => schema.safeParse({ ...FIXTURE, ...patch }).success;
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
  });

  it("the client and the server copy have the same shape (fields, types, required flags, limits)", () => {
    const client = walk(ClientRecord as unknown as ZodLike);
    const server = walk(ServerRecord as unknown as ZodLike);
    expect(client).toEqual(server);

    // and the walk is not vacuous: it sees the C-1 fields and the nested C-2...C-7 shapes
    expect(Object.keys(client.props as object).sort()).toEqual(REQUIRED_FIELDS.map((f) => f.field).sort());
    const risk = pick(client, "risks").props as Record<string, Shape>;
    const riskItem = risk.risks!.item as Shape;
    expect(Object.keys(riskItem.props as object).sort()).toEqual(["explanation", "file_refs", "kind", "severity", "title"]);
    expect(Object.keys(pick(client, "dropped").props as object).sort()).toEqual(["review_focus", "risks"]);
    expect(pick(client, "history")).toEqual({ type: "ZodNull" });
    const focusItem = pick(client, "review_focus").item as Shape;
    expect(Object.keys(focusItem.props as object).sort()).toEqual(["file", "line", "reason"]);
  });
});
