import { describe, it, expect } from "vitest";
import type { DownstreamImpact } from "@devdigest/shared";
import { callerHref, incompleteReason, layoutGraph, truncateLabel } from "./helpers";
import { GRAPH_LABEL_MAX, GRAPH_PAD, ROW_H } from "./constants";

// Plan 005 §6.5 / §10 (client): pure helpers of the blast radius card.
describe("incompleteReason", () => {
  it("degraded → its reason, or no_data when the reason is missing", () => {
    expect(incompleteReason({ degraded: true, reason: "index_failed", index_status: "failed" })).toBe("index_failed");
    expect(incompleteReason({ degraded: true, reason: null, index_status: "degraded" })).toBe("no_data");
  });
  it("a partial index that is not degraded → index_partial; a full one → null", () => {
    expect(incompleteReason({ degraded: false, reason: null, index_status: "partial" })).toBe("index_partial");
    expect(incompleteReason({ degraded: false, reason: null, index_status: "full" })).toBeNull();
  });
  it("degraded wins over a partial status", () => {
    expect(incompleteReason({ degraded: true, reason: "flag_off", index_status: "partial" })).toBe("flag_off");
  });
});

describe("callerHref", () => {
  it("links to the blob_ref (indexed sha / branch) at the line, not to a PR head sha", () => {
    expect(callerHref("acme/shop", "abc123", "src/a.ts", 7)).toBe("https://github.com/acme/shop/blob/abc123/src/a.ts#L7");
    expect(callerHref("acme/shop", "main", "src/a.ts", 7)).toContain("/blob/main/");
  });
  it("encodes path segments but keeps slashes", () => {
    expect(callerHref("acme/shop", "abc", "src/a b/c#d.ts", 1)).toBe(
      "https://github.com/acme/shop/blob/abc/src/a%20b/c%23d.ts#L1",
    );
  });
  it("is null without a repo name", () => {
    expect(callerHref(null, "abc", "a.ts", 1)).toBeNull();
    expect(callerHref(undefined, "abc", "a.ts", 1)).toBeNull();
    expect(callerHref("", "abc", "a.ts", 1)).toBeNull();
  });
});

describe("layoutGraph", () => {
  const downstream: DownstreamImpact[] = [
    {
      symbol: "alpha",
      callers: [
        { name: "a1", file: "src/a1.ts", line: 1 },
        { name: "a2", file: "src/a2.ts", line: 2 },
        { name: "a3", file: "src/a3.ts", line: 3 },
      ],
      endpoints_affected: ["GET /a"],
      crons_affected: ["0 * * * *"],
    },
    { symbol: "beta", callers: [{ name: "b1", file: "src/b1.ts", line: 9 }], endpoints_affected: [], crons_affected: [] },
  ];

  it("emits every node and edge with stable ids and nothing dropped", () => {
    const g = layoutGraph(downstream);
    expect(g.nodes.map((n) => n.id)).toEqual(["s0", "s0c0", "s0c1", "s0c2", "s0r0", "s0r1", "s1", "s1c0"]);
    expect(g.nodes.map((n) => n.kind)).toEqual([
      "symbol", "caller", "caller", "caller", "endpoint", "cron", "symbol", "caller",
    ]);
    expect(g.edges).toHaveLength(6); // every non-symbol node hangs off its symbol
    for (const e of g.edges) expect(e.from.kind).toBe("symbol");
    expect(g.edges.every((e) => e.id.startsWith(e.from.id))).toBe(true);
  });

  it("stacks groups by their longest column: height covers 3 + 1 rows, the second group sits below the first", () => {
    const g = layoutGraph(downstream);
    expect(g.height).toBe(GRAPH_PAD * 2 + 4 * ROW_H);
    const s0 = g.nodes.find((n) => n.id === "s0")!;
    const s1 = g.nodes.find((n) => n.id === "s1")!;
    expect(s1.y).toBeGreaterThan(g.nodes.find((n) => n.id === "s0c2")!.y);
    // the symbol is centred on its three rows
    expect(s0.y).toBe(g.nodes.find((n) => n.id === "s0c1")!.y);
    expect(g.width).toBeGreaterThan(0);
  });

  it("truncates long labels but keeps the full text in the title; empty input → empty layout", () => {
    const long = "x".repeat(60);
    const g = layoutGraph([{ symbol: long, callers: [], endpoints_affected: [], crons_affected: [] }]);
    expect(g.nodes).toHaveLength(1);
    expect(g.nodes[0]!.label.length).toBe(GRAPH_LABEL_MAX);
    expect(g.nodes[0]!.label.endsWith("…")).toBe(true);
    expect(g.nodes[0]!.title).toBe(long);
    expect(truncateLabel("short")).toBe("short");
    expect(layoutGraph([]).nodes).toEqual([]);
  });
});
