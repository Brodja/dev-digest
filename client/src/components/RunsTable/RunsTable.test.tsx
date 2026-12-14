// Covers:
// - AC-80: columns, newest first as given, Ran at, v<n>, model, d<n>, percentages or "—", pass n/m, cost $0.23 / $0.0012 / "—"
// - AC-81: Status labels Queued, Running a/b, Partial · n errored, Failed (title = the error), nothing for done
// - AC-82: select boxes only on done and partial runs; ticking a third run unticks the first
// - AC-83: header text "Select two runs to compare" / "<n> selected"; Compare enabled only with exactly two ticked
// - AC-84: Compare opens the modal with both run details (older run as old)
// - NFR-4: model names and errors render as plain text
// - NFR-5: renders under StrictIntl without a missing key
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, fireEvent, cleanup, within } from "@testing-library/react";
import { RunsTable } from "./RunsTable";
import { makeRun, makeDetail, renderEval, stubApi, uid } from "@/test/eval-fixtures";
import { ranAtText } from "@/lib/eval-format";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const A = makeRun({ id: uid(1), ran_at: "2026-12-10T10:00:00.000Z", agent_version: 3, cost_usd: 0.23, recall: 0.666, precision: null });
const B = makeRun({ id: uid(2), ran_at: "2026-12-09T10:00:00.000Z", agent_version: 2, cost_usd: 0.0012, dataset_version: 4 });
const C = makeRun({ id: uid(3), ran_at: "2026-12-08T10:00:00.000Z", status: "partial", cases_errored: 2, cost_usd: null });
const Q = makeRun({ id: uid(4), ran_at: "2026-12-07T10:00:00.000Z", status: "queued" });
const R = makeRun({ id: uid(5), ran_at: "2026-12-06T10:00:00.000Z", status: "running", cases_done: 2, cases_total: 5 });
const F = makeRun({ id: uid(6), ran_at: "2026-12-05T10:00:00.000Z", status: "failed", error: "<b>key</b> removed" });

const box = (r: { ran_at: string }) => screen.getByRole("checkbox", { name: ranAtText(r.ran_at) });
const compare = () => screen.getByRole("button", { name: "Compare" });

describe("RunsTable", () => {
  it("AC-80 cells: time, version, model, dataset, percentages, pass ratio and cost formats", () => {
    renderEval(<RunsTable runs={[A, B, C]} />);
    const rows = screen.getAllByRole("row").slice(1);
    const first = within(rows[0] as HTMLElement);
    expect(first.getByText(ranAtText(A.ran_at))).toBeInTheDocument();
    expect(first.getByText("v3")).toBeInTheDocument();
    expect(first.getByText("m1")).toBeInTheDocument();
    expect(first.getByText("d1")).toBeInTheDocument();
    expect(first.getByText("67%")).toBeInTheDocument();
    expect(first.getByText("3/5")).toBeInTheDocument();
    expect(first.getByText("$0.23")).toBeInTheDocument();
    expect(first.getAllByText("—")).toHaveLength(1); // precision null
    expect(within(rows[1] as HTMLElement).getByText("$0.0012")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("d4")).toBeInTheDocument();
    expect(within(rows[2] as HTMLElement).getByText("—")).toBeInTheDocument(); // cost null
    for (const h of ["Ran at", "Version", "Model", "Dataset", "Status", "Recall", "Precision", "Grounding", "Pass", "Cost"]) {
      expect(screen.getByRole("columnheader", { name: h })).toBeInTheDocument();
    }
  });

  it("AC-81 status labels; the failed run's title holds its error as plain text", () => {
    renderEval(<RunsTable runs={[A, C, Q, R, F]} />);
    expect(screen.getByText("Partial · 2 errored")).toBeInTheDocument();
    expect(screen.getByText("Queued")).toBeInTheDocument();
    expect(screen.getByText("Running 2/5")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toHaveAttribute("title", "<b>key</b> removed");
    expect(screen.queryByText("Done")).toBeNull();
    expect(document.body.querySelector("b")).toBeNull();
  });

  it("AC-82 only done and partial runs have a select box; the third tick unticks the first", () => {
    renderEval(<RunsTable runs={[A, B, C, Q, R, F]} />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    fireEvent.click(box(A));
    fireEvent.click(box(B));
    fireEvent.click(box(C));
    expect(box(A)).toHaveAttribute("aria-checked", "false");
    expect(box(B)).toHaveAttribute("aria-checked", "true");
    expect(box(C)).toHaveAttribute("aria-checked", "true");
  });

  it("AC-83 header text and Compare enablement for 0, 1 and 2 ticked", () => {
    renderEval(<RunsTable runs={[A, B]} />);
    expect(screen.getByText("Select two runs to compare")).toBeInTheDocument();
    expect(compare()).toBeDisabled();
    fireEvent.click(box(A));
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    expect(compare()).toBeDisabled();
    fireEvent.click(box(B));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    expect(compare()).toBeEnabled();
  });

  it("AC-84 Compare loads both run details and opens the modal", async () => {
    const calls = stubApi(({ path }) => {
      const id = path.split("/").pop();
      return { body: makeDetail({ id: id as string, agent_version: id === uid(1) ? 3 : 2, ran_at: id === uid(1) ? A.ran_at : B.ran_at }) };
    });
    renderEval(<RunsTable runs={[A, B]} />);
    fireEvent.click(box(A));
    fireEvent.click(box(B));
    fireEvent.click(compare());
    expect(await screen.findByText("Compare runs · v2 → v3")).toBeInTheDocument();
    expect(calls.map((c) => c.path).sort()).toEqual([`/eval-runs/${uid(1)}`, `/eval-runs/${uid(2)}`]);
  });
});

describe("RunsTable fit (Plan 017 AC-80 polish)", () => {
  it("without barWidth the bar fills its cell; with barWidth it is a fixed box", () => {
    const view = renderEval(<RunsTable runs={[A]} />);
    const bar = () => screen.getByText("67%").previousElementSibling as HTMLElement;
    expect(bar().style.width).toBe("");
    view.unmount();
    cleanup();
    renderEval(<RunsTable runs={[A]} barWidth={36} />);
    expect(bar().style.width).toBe("36px");
  });

  it("the Model cell's title holds the full model name", () => {
    const long = "openrouter/some-vendor/a-very-long-model-name-v4-preview";
    renderEval(<RunsTable runs={[makeRun({ ...A, model: long })]} />);
    expect(screen.getByText(long)).toHaveAttribute("title", long);
  });
});
