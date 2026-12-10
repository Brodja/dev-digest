// Covers:
// - AC-66: whole-number percentages, "▲/▼ n" delta = round(|new-old|*100), none when 0 or a value is null
// - AC-80: cost with 2 decimals, 4 below $0.01, null stays null; local time "YYYY-MM-DD HH:mm"
// - AC-66/AC-76: finished (done/partial) and active (queued/running) run predicates; newest two finished runs
import { describe, it, expect } from "vitest";
import { pct, pctDelta, costText, costDelta, ranAtText, isActiveRun, isFinishedRun, finishedPair } from "./eval-format";
import { makeRun, uid } from "@/test/eval-fixtures";

describe("eval-format", () => {
  it("pct rounds to a whole number and keeps null", () => {
    expect(pct(0.666)).toBe(67);
    expect(pct(null)).toBeNull();
  });

  it("pctDelta: direction and n, nothing for 0 or null", () => {
    expect(pctDelta(0.75, 0.5)).toEqual({ dir: "up", n: 25 });
    expect(pctDelta(0.5, 0.75)).toEqual({ dir: "down", n: 25 });
    expect(pctDelta(0.501, 0.5)).toBeNull();
    expect(pctDelta(null, 0.5)).toBeNull();
    expect(pctDelta(0.5, null)).toBeNull();
  });

  it("costText: 2 decimals, 4 below one cent, null", () => {
    expect(costText(0.23)).toBe("0.23");
    expect(costText(0.0012)).toBe("0.0012");
    expect(costText(null)).toBeNull();
  });

  it("costDelta: absolute difference with its direction", () => {
    expect(costDelta(0.5, 0.23)).toEqual({ dir: "up", text: "0.27" });
    expect(costDelta(0.001, 0.0035)).toEqual({ dir: "down", text: "0.0025" });
    expect(costDelta(null, 0.1)).toBeNull();
  });

  it("ranAtText is the local YYYY-MM-DD HH:mm", () => {
    const d = new Date(2026, 11, 3, 4, 5);
    expect(ranAtText(d.toISOString())).toBe("2026-12-03 04:05");
  });

  it("run predicates and finishedPair skip queued, running and failed runs", () => {
    expect(isActiveRun("queued") && isActiveRun("running") && !isActiveRun("done")).toBe(true);
    expect(isFinishedRun("done") && isFinishedRun("partial") && !isFinishedRun("failed")).toBe(true);
    const runs = [
      makeRun({ id: uid(1), status: "running" }),
      makeRun({ id: uid(2), status: "partial" }),
      makeRun({ id: uid(3), status: "failed" }),
      makeRun({ id: uid(4), status: "done" }),
      makeRun({ id: uid(5), status: "done" }),
    ];
    const [a, b] = finishedPair(runs);
    expect([a?.id, b?.id]).toEqual([uid(2), uid(4)]);
    expect(finishedPair([])).toEqual([null, null]);
  });
});
