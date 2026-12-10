// Covers:
// - U-7: isUuid accepts only uuids
// - AC-98 / EC-28: absDelta is null for equal values and for a null side; up/down with 2-decimal text
// - AC-99: regressionDips needs the same dataset version, counts whole-point drops (0.4-point drop is none)
// - AC-98: metricSeries keeps the 10 newest done/partial values, oldest first, nulls dropped
import { describe, it, expect } from "vitest";
import { absDelta, isUuid, metricSeries, regressionDips } from "./helpers";
import { makeRun, uid } from "@/test/eval-fixtures";

describe("isUuid", () => {
  it("accepts a uuid, rejects other ids", () => {
    expect(isUuid(uid(1))).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid("../etc/passwd")).toBe(false);
  });
});

describe("absDelta", () => {
  it("0.78 -> 0.82 is up 0.04", () => {
    expect(absDelta(0.82, 0.78)).toEqual({ dir: "up", text: "0.04" });
  });
  it("down and null cases", () => {
    expect(absDelta(0.5, 0.52)).toEqual({ dir: "down", text: "0.02" });
    expect(absDelta(0.5, 0.5)).toBeNull();
    expect(absDelta(null, 0.5)).toBeNull();
    expect(absDelta(0.5, null)).toBeNull();
  });
});

describe("regressionDips", () => {
  const prev = makeRun({ id: uid(1), agent_version: 6, dataset_version: 7, recall: 0.8, precision: 0.93, grounding_pass_rate: 1 });
  it("precision 0.93 -> 0.91 on d7 is a 2-point dip", () => {
    const latest = makeRun({ id: uid(2), dataset_version: 7, recall: 0.8, precision: 0.91, grounding_pass_rate: 1 });
    expect(regressionDips(latest, prev)).toEqual([{ metric: "precision", n: 2 }]);
  });
  it("two dips in metric order", () => {
    const latest = makeRun({ id: uid(2), dataset_version: 7, recall: 0.7, precision: 0.9, grounding_pass_rate: 1 });
    expect(regressionDips(latest, prev).map((d) => d.metric)).toEqual(["recall", "precision"]);
  });
  it("another dataset, a 0.4-point drop (0.926 -> 0.922) or a rise give none", () => {
    const p = makeRun({ id: uid(1), dataset_version: 7, precision: 0.926 });
    expect(regressionDips(makeRun({ id: uid(2), dataset_version: 8, precision: 0.5 }), p)).toEqual([]);
    expect(regressionDips(makeRun({ id: uid(2), dataset_version: 7, precision: 0.922 }), p)).toEqual([]);
    expect(regressionDips(makeRun({ id: uid(2), dataset_version: 7, precision: 0.99 }), p)).toEqual([]);
    expect(regressionDips(null, p)).toEqual([]);
  });
});

describe("metricSeries", () => {
  it("12 runs -> the 10 newest done values, oldest first; nulls and failed runs left out", () => {
    const runs = Array.from({ length: 12 }, (_, i) => makeRun({ id: uid(i + 1), recall: (12 - i) / 20 }));
    runs[0] = makeRun({ id: uid(1), status: "running", recall: null });
    runs[1] = makeRun({ id: uid(2), recall: null });
    const s = metricSeries(runs, "recall");
    expect(s).toHaveLength(9); // 10 newest finished = runs[1..10]; runs[1] is null
    expect(s[0]).toBe(runs[10]!.recall);
    expect(s[s.length - 1]).toBe(runs[2]!.recall);
  });
});
