// Covers:
// - AC-103: 5 finished runs -> 3 series of 5 circles with the legend; 1 run -> "Run at least two evals to see a trend"
// - AC-103: a failed or running run is not a point
// - AC-104: focusing the third point shows its ran at, model, v, d, cost ("—" when null) and "1 trial"
// - AC-105: d3, d3, d4 -> a marker on the third point only, with the case-set line in its tooltip
// - NFR-5: renders under StrictIntl without a missing key
// - T6: text nodes only, no Recharts
import { describe, it, expect, afterEach } from "vitest";
import { screen, fireEvent, cleanup, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { TrendChart } from "./TrendChart";
import { trendPoints } from "./helpers";
import { makeRun, renderEval, uid } from "@/test/eval-fixtures";
import { ranAtText } from "@/lib/eval-format";

afterEach(cleanup);

// newest first, as the API sends them
const run = (n: number, over = {}) =>
  makeRun({ id: uid(n), ran_at: `2026-12-0${n}T10:00:00.000Z`, agent_version: n, model: `model-${n}`, ...over });
const FIVE = [5, 4, 3, 2, 1].map((n) => run(n));
const focusable = (c: HTMLElement) => Array.from(c.querySelectorAll<SVGGElement>("g[tabindex]"));

describe("TrendChart", () => {
  it("AC-103 5 runs -> three series of five points and the legend", () => {
    const { container } = renderEval(<TrendChart runs={FIVE} />);
    expect(screen.getByText("Metric trend")).toBeInTheDocument();
    for (const l of ["Recall", "Precision", "Grounding"]) expect(screen.getByText(l)).toBeInTheDocument();
    for (const k of ["recall", "precision", "grounding"]) {
      expect(container.querySelectorAll(`circle[data-series="${k}"]`)).toHaveLength(5);
    }
  });

  it("AC-103 fewer than two finished runs -> the text, no plot", () => {
    const { container } = renderEval(<TrendChart runs={[run(1), run(2, { status: "failed", recall: null })]} />);
    expect(screen.getByText("Run at least two evals to see a trend")).toBeInTheDocument();
    expect(container.querySelector("circle[data-series], polyline[stroke]")).toBeNull();
  });

  it("AC-104 focusing the third point shows that run's details; cost null -> —", () => {
    const { container } = renderEval(<TrendChart runs={[5, 4, 3, 2, 1].map((n) => run(n, n === 3 ? { cost_usd: null } : {}))} />);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(focusable(container)[2] as Element);
    const tip = within(screen.getByRole("tooltip"));
    expect(tip.getByText(ranAtText("2026-12-03T10:00:00.000Z"))).toBeInTheDocument();
    expect(tip.getByText("model-3")).toBeInTheDocument();
    expect(tip.getByText(/v3\s*·\s*d1/)).toBeInTheDocument();
    expect(tip.getByText(/—\s*·\s*1 trial/)).toBeInTheDocument();
  });

  it("AC-104 cost formatted when known", () => {
    const { container } = renderEval(<TrendChart runs={FIVE} />);
    fireEvent.focus(focusable(container)[0] as Element);
    expect(within(screen.getByRole("tooltip")).getByText(/\$0\.23\s*·\s*1 trial/)).toBeInTheDocument();
  });

  it("AC-105 d3, d3, d4 -> a marker on the third point only, with the case-set line", () => {
    const runs = [run(3, { dataset_version: 4 }), run(2, { dataset_version: 3 }), run(1, { dataset_version: 3 })];
    const { container } = renderEval(<TrendChart runs={runs} />);
    const pts = focusable(container);
    expect(pts.map((g) => g.querySelectorAll("[data-marker]").length)).toEqual([0, 0, 1]);
    fireEvent.focus(pts[2] as Element);
    expect(screen.getByText("Case set changed (d3 → d4) — not comparable with the previous point")).toBeInTheDocument();
    fireEvent.blur(pts[2] as Element);
    fireEvent.focus(pts[1] as Element);
    expect(screen.queryByText(/Case set changed/)).toBeNull();
  });

  it("trendPoints orders oldest first and sets changedFrom", () => {
    const pts = trendPoints([run(3, { dataset_version: 4 }), run(2, { status: "failed" }), run(1, { dataset_version: 3 })]);
    expect(pts.map((p) => p.run.id)).toEqual([uid(1), uid(3)]);
    expect(pts.map((p) => p.changedFrom)).toEqual([null, 3]);
  });

  it("T6 no Recharts import in the chart sources", () => {
    const dir = __dirname;
    for (const f of ["TrendChart.tsx", "helpers.ts"]) {
      expect(readFileSync(`${dir}/${f}`, "utf8")).not.toMatch(/recharts/i);
    }
  });
});
