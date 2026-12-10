// Covers:
// - AC-66: metric strip of the newest done/partial run: RECALL, PRECISION, GROUNDING (+ invalid citations), CASES PASSED n/m; deltas ▲/▼ n pt, none for 0 or null
// - AC-67: different dataset versions -> "dataset changed" in place of every delta (the three percentage cards, plan 016 Q3)
// - AC-68: no finished run -> four "—" and no delta
// - AC-69: scoring note and the "View full dashboard →" link to /eval/<agentId>
// - AC-70: case rows: status icon, name, kind tag, result text, chip, Edit and Delete
// - AC-71: header badges "3 / 5 passing", "5 cases", "d7"
// - AC-72: empty list -> the text and Run all evals disabled
// - AC-73: a row click and Edit open the case modal in edit mode
// - AC-75: Delete asks to confirm, then one DELETE and the row disappears after the refetch; cancel sends nothing
// - AC-76: Run all evals sends one POST; a running run disables it and shows "Running 2 / 5 cases…"
// - AC-77: a run in progress is polled every 2 s; at its end one toast, polling stops, the case list is read again; no toast without a seen active run
// - AC-78: eval_model_unconfigured / eval_run_in_progress / eval_no_cases texts, the key link
// - AC-79: a failed cases or runs GET shows the error; Retry repeats it; a failed background poll keeps the data and the watcher
// - AC-77: a run that already ended when the runs are read after the POST still toasts (the watcher knows the POST's id)
// - AC-76: after a 409 eval_run_in_progress the runs are read again, so the other run's progress shows and the button is disabled
// - NFR-4: case names, results and errors render as plain text
// - NFR-5: renders under StrictIntl without a missing key
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import type { Agent, EvalCaseRecord, EvalRunRecord } from "@devdigest/shared";
import { EvalsTab } from "./EvalsTab";
import { makeAgent, makeCase, makeRun, lastResult, renderEval, stubApi, errBody, uid, type Call, type Router } from "@/test/eval-fixtures";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const AGENT = makeAgent(1, "Agent One") as unknown as Agent;
const CASES = `/agents/${uid(1)}/eval-cases`;
const RUNS = `/agents/${uid(1)}/eval-runs`;

const c = (n: number, over: Partial<EvalCaseRecord> = {}) => makeCase({ id: uid(100 + n), name: `case ${n}`, ...over });
const pass = lastResult({ status: "pass", expected_count: 1, got_count: 1 });
const FIVE = [
  c(1, { last_result: pass }),
  c(2, { last_result: pass }),
  c(3, { last_result: pass }),
  c(4, { last_result: lastResult({ status: "fail", expected_count: 2, got_count: 1 }) }),
  c(5),
];

interface State {
  cases: EvalCaseRecord[];
  runs: EvalRunRecord[];
  dataset?: number;
}
function serve(state: State, extra?: Router): Router {
  return (req) => {
    const x = extra?.(req);
    if (x) return x;
    if (req.method === "GET" && req.path === CASES)
      return { body: { agent_id: uid(1), dataset_version: state.dataset ?? 7, cases: state.cases } };
    if (req.method === "GET" && req.path === RUNS) return { body: { agent_id: uid(1), runs: state.runs } };
    if (req.method === "DELETE") {
      const id = req.path.split("/").pop();
      state.cases = state.cases.filter((k) => k.id !== id);
      return { body: { ok: true } };
    }
    return undefined;
  };
}
function mount(state: State, extra?: Router) {
  const calls = stubApi(serve(state, extra));
  const view = renderEval(<EvalsTab agent={AGENT} />);
  return { calls, ...view };
}
const gets = (calls: Call[], path: string) => calls.filter((k) => k.method === "GET" && k.path === path);

const NEW = makeRun({ id: uid(1), ran_at: "2026-12-10T10:00:00Z", recall: 0.75, precision: 0.5, grounding_pass_rate: 0.9, invalid_citations: 2, cases_passed: 4, cases_total: 5 });
const OLD = makeRun({ id: uid(2), ran_at: "2026-12-09T10:00:00Z", recall: 0.5, precision: 0.5, grounding_pass_rate: null, cases_passed: 1, cases_total: 5 });

const card = (label: string) => screen.getByText(label).parentElement as HTMLElement;

describe("EvalsTab metrics", () => {
  it("AC-66 values, deltas, invalid citations and CASES PASSED", async () => {
    mount({ cases: FIVE, runs: [NEW, OLD] });
    await screen.findByText("RECALL");
    expect(within(card("RECALL")).getByText("75%")).toBeInTheDocument();
    expect(within(card("RECALL")).getByText("▲ 25pt")).toBeInTheDocument();
    expect(within(card("PRECISION")).getByText("50%")).toBeInTheDocument();
    expect(within(card("PRECISION")).queryByText(/[▲▼]/)).toBeNull(); // 0pt
    expect(within(card("GROUNDING")).getByText("90%")).toBeInTheDocument();
    expect(within(card("GROUNDING")).queryByText(/[▲▼]/)).toBeNull(); // previous null
    expect(within(card("GROUNDING")).getByText("2 invalid citations")).toBeInTheDocument();
    expect(within(card("CASES PASSED")).getByText("4/5")).toBeInTheDocument();
  });

  it("AC-66 a down delta and the newest run is the newest done/partial one", async () => {
    const running = makeRun({ id: uid(3), status: "running", ran_at: "2026-12-11T10:00:00Z", recall: null });
    mount({ cases: FIVE, runs: [running, OLD, NEW].map((r) => r) });
    await screen.findByText("RECALL");
    expect(within(card("RECALL")).getByText("50%")).toBeInTheDocument();
    expect(within(card("RECALL")).getByText("▼ 25pt")).toBeInTheDocument();
  });

  it("AC-67 d3 then d4 -> dataset changed on every delta, no arrows", async () => {
    mount({ cases: FIVE, runs: [makeRun({ ...NEW, dataset_version: 4 }), makeRun({ ...OLD, dataset_version: 3 })] });
    await screen.findByText("RECALL");
    for (const l of ["RECALL", "PRECISION", "GROUNDING"]) {
      expect(within(card(l)).getByText("dataset changed")).toBeInTheDocument();
    }
    expect(within(card("RECALL")).queryByText(/[▲▼]/)).toBeNull();
  });

  it("AC-68 no finished run -> four dashes and no delta", async () => {
    mount({ cases: FIVE, runs: [] });
    await screen.findByText("RECALL");
    for (const l of ["RECALL", "PRECISION", "GROUNDING", "CASES PASSED"]) {
      expect(within(card(l)).getByText("—")).toBeInTheDocument();
    }
    expect(screen.queryByText(/[▲▼]/)).toBeNull();
  });

  it("AC-69 scoring note and the dashboard link", async () => {
    mount({ cases: FIVE, runs: [] });
    expect(
      await screen.findByText("Scoring is mechanical — a finding counts when file matches and line ranges overlap. No model call in the scorer."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View full dashboard →" })).toHaveAttribute("href", `/eval/${uid(1)}`);
  });
});

describe("EvalsTab cases", () => {
  it("AC-71 header badges for 5 cases, 3 passed, 1 failed, 1 never run", async () => {
    mount({ cases: FIVE, runs: [] });
    expect(await screen.findByText("Eval cases")).toBeInTheDocument();
    expect(screen.getByText("3 / 5 passing")).toBeInTheDocument();
    expect(screen.getByText("5 cases")).toBeInTheDocument();
    expect(screen.getByText("d7")).toBeInTheDocument();
  });

  it("AC-70 row icons, tags, result text and chips for pass, fail, error, never run, must_not_flag", async () => {
    const list = [
      c(1, { last_result: pass }),
      c(2, { last_result: lastResult({ status: "fail", expected_count: 2, got_count: 0 }) }),
      c(3, { last_result: lastResult({ status: "error", error: "model timed out", duration_ms: null }) }),
      c(4),
      c(5, { kind: "must_not_flag", expected_output: [{ file: "src/a.ts", start_line: 11, end_line: 11 }] }),
    ];
    mount({ cases: list, runs: [] });
    await screen.findByText("case 1");
    const row = (n: number) => screen.getByText(`case ${n}`).closest("[data-status], div[style]")?.parentElement?.parentElement as HTMLElement;
    const status = (n: number) => row(n).querySelector("[data-status]")?.getAttribute("data-status");
    expect([1, 2, 3, 4, 5].map(status)).toEqual(["pass", "fail", "error", "never", "never"]);
    expect(within(row(1)).getByText("expected 1 finding, got 1")).toBeInTheDocument();
    expect(within(row(1)).getByText("must find")).toBeInTheDocument();
    expect(within(row(1)).getByText("WARNING · bug")).toBeInTheDocument();
    expect(within(row(2)).getByText("expected 2 findings, got 0")).toBeInTheDocument();
    expect(within(row(3)).getByText("error: model timed out")).toBeInTheDocument();
    expect(within(row(4)).getByText("never run")).toBeInTheDocument();
    expect(within(row(5)).getByText("must not flag")).toBeInTheDocument();
    expect(within(row(5)).getByText("assert empty")).toBeInTheDocument();
    expect(within(row(5)).getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(within(row(5)).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("AC-72 empty list: the text and Run all evals disabled", async () => {
    mount({ cases: [], runs: [] });
    expect(
      await screen.findByText("No eval cases yet. Turn an accepted or dismissed finding into an eval case from a pull request's Agent runs tab."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run all evals" })).toBeDisabled();
  });

  it("AC-73 a row click and the Edit button open the modal in edit mode", async () => {
    mount({ cases: FIVE, runs: [] });
    fireEvent.click(await screen.findByText("case 2"));
    expect(await screen.findByText("Eval case · case 2")).toBeInTheDocument();
    expect(screen.getByText("Agent One · simulate a PR and assert the expected output")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0] as HTMLElement);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(screen.getByText("case 3").closest("div[style]")?.parentElement?.parentElement as HTMLElement).getByRole("button", { name: "Edit" }));
    expect(await screen.findByText("Eval case · case 3")).toBeInTheDocument();
  });

  it("AC-75 confirm -> one DELETE and the row disappears; cancel -> no request", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { calls } = mount({ cases: [c(1), c(2)], runs: [] });
    await screen.findByText("case 1");
    const del = (n: number) =>
      within(screen.getByText(`case ${n}`).closest("div[style]")?.parentElement?.parentElement as HTMLElement).getByRole("button", { name: "Delete" });
    fireEvent.click(del(1));
    expect(confirm).toHaveBeenCalledWith("Delete eval case case 1? Past runs keep their results.");
    expect(calls.filter((k) => k.method === "DELETE")).toEqual([]);
    confirm.mockReturnValue(true);
    fireEvent.click(del(1));
    await waitFor(() => expect(screen.queryByText("case 1")).toBeNull());
    expect(calls.filter((k) => k.method === "DELETE")).toEqual([{ method: "DELETE", path: `/eval-cases/${uid(101)}`, body: undefined }]);
    expect(screen.getByText("case 2")).toBeInTheDocument();
  });

  it("NFR-4 names, error text and chip stay literal", async () => {
    const evil = "<img src=x onerror=alert(1)>";
    mount({
      cases: [c(1, { name: evil, last_result: lastResult({ status: "error", error: "**bold** <b>x</b>" }) })],
      runs: [],
    });
    expect(await screen.findByText(evil)).toBeInTheDocument();
    expect(screen.getByText("error: **bold** <b>x</b>")).toBeInTheDocument();
    expect(document.body.querySelector("img, strong, b")).toBeNull();
  });
});

describe("EvalsTab runs", () => {
  it("AC-76 Run all evals sends one POST", async () => {
    const { calls } = mount({ cases: FIVE, runs: [] }, ({ method }) =>
      method === "POST" ? { status: 202, body: makeRun({ status: "queued" }) } : undefined,
    );
    const btn = await screen.findByRole("button", { name: "Run all evals" });
    await waitFor(() => expect(btn).toBeEnabled());
    fireEvent.click(btn);
    await waitFor(() => expect(calls.filter((k) => k.method === "POST")).toHaveLength(1));
    expect(calls.find((k) => k.method === "POST")?.path).toBe(RUNS);
  });

  it("AC-76 a running run disables the button and shows its progress", async () => {
    mount({ cases: FIVE, runs: [makeRun({ status: "running", cases_done: 2, cases_total: 5, recall: null })] });
    expect(await screen.findByText("Running 2 / 5 cases…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run all evals" })).toBeDisabled();
  });

  it("AC-78 the three 409 texts and the key link", async () => {
    const cases: [string, string][] = [
      ["eval_run_in_progress", "A run of this agent is already in progress"],
      ["eval_no_cases", "Add an eval case first"],
      ["eval_model_unconfigured", "No API key for openrouter — add one in Settings"],
    ];
    for (const [code, text] of cases) {
      mount({ cases: FIVE, runs: [] }, ({ method }) => (method === "POST" ? { status: 409, body: errBody(code, "server words") } : undefined));
      const btn = await screen.findByRole("button", { name: "Run all evals" });
      await waitFor(() => expect(btn).toBeEnabled());
      fireEvent.click(btn);
      const found = await screen.findByText(text);
      if (code === "eval_model_unconfigured") expect(found.closest("a")).toHaveAttribute("href", "/settings/api-keys");
      expect(screen.queryByText("server words")).toBeNull();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("AC-79 a 500 on the cases GET shows the error; Retry repeats it", async () => {
    let fail = true;
    const { calls } = mount({ cases: FIVE, runs: [] }, ({ method, path }) =>
      method === "GET" && path === CASES && fail ? { status: 500, body: errBody("boom", "cases exploded") } : undefined,
    );
    expect(await screen.findByText("cases exploded")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(gets(calls, CASES)).toHaveLength(2));
    expect(await screen.findByText("Eval cases")).toBeInTheDocument();
  });

  it("AC-79 a 500 on the runs GET shows the error; Retry repeats it", async () => {
    let fail = true;
    const { calls } = mount({ cases: FIVE, runs: [] }, ({ method, path }) =>
      method === "GET" && path === RUNS && fail ? { status: 500, body: errBody("boom", "runs exploded") } : undefined,
    );
    expect(await screen.findByText("runs exploded")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(gets(calls, RUNS)).toHaveLength(2));
  });
});

describe("EvalsTab run watching (AC-77)", () => {
  const times: number[] = [];
  const running = makeRun({ id: uid(9), status: "running", cases_done: 1, cases_total: 5, recall: null });

  it("polls every 2 s while running; at the end one toast, polling stops, the cases are read again", async () => {
    const state: State = { cases: FIVE, runs: [running] };
    times.length = 0;
    const { calls } = mount(state, ({ method, path }) => {
      if (method === "GET" && path === RUNS) times.push(Date.now());
      return undefined;
    });
    await screen.findByText("Running 1 / 5 cases…");
    expect(gets(calls, CASES)).toHaveLength(1);
    await waitFor(() => expect(times.length).toBeGreaterThanOrEqual(2), { timeout: 3500 });
    const gap = (times[1] as number) - (times[0] as number);
    expect(gap).toBeGreaterThanOrEqual(1900);
    expect(gap).toBeLessThan(2700);

    state.runs = [makeRun({ id: uid(9), status: "done", cases_passed: 4, cases_total: 5 })];
    expect(await screen.findByText("Eval run finished — 4/5 cases passed", {}, { timeout: 3500 })).toBeInTheDocument();
    await waitFor(() => expect(gets(calls, CASES).length).toBeGreaterThanOrEqual(2));
    const after = gets(calls, RUNS).length;
    await new Promise((r) => setTimeout(r, 2400));
    expect(gets(calls, RUNS)).toHaveLength(after);
    expect(screen.getAllByText("Eval run finished — 4/5 cases passed")).toHaveLength(1);
  }, 20000);

  it("a failed run toasts its error", async () => {
    const state: State = { cases: FIVE, runs: [running] };
    mount(state);
    await screen.findByText("Running 1 / 5 cases…");
    state.runs = [makeRun({ id: uid(9), status: "failed", error: "key removed", recall: null })];
    expect(await screen.findByText("Eval run failed: key removed", {}, { timeout: 3500 })).toBeInTheDocument();
  }, 10000);

  it("a failed 2 s poll keeps the tab and its data; the run's end still toasts", async () => {
    const state: State = { cases: FIVE, runs: [running] };
    let failRuns = false;
    const { client } = mount(state, ({ method, path }) =>
      failRuns && method === "GET" && path === RUNS ? { status: 500, body: errBody("boom", "runs exploded") } : undefined,
    );
    await screen.findByText("Running 1 / 5 cases…");
    failRuns = true;
    await waitFor(() => expect(client.getQueryState(["eval-runs", uid(1)])?.status).toBe("error"), { timeout: 3500 });
    // the last data stays on screen; the error of a background read does not replace the tab
    expect(screen.queryByText("runs exploded")).toBeNull();
    expect(screen.getByText("Running 1 / 5 cases…")).toBeInTheDocument();
    expect(screen.getByText("Eval cases")).toBeInTheDocument();
    // the watcher stayed mounted, so the end of the run is still seen
    failRuns = false;
    state.runs = [makeRun({ id: uid(9), status: "done", cases_passed: 4, cases_total: 5 })];
    expect(await screen.findByText("Eval run finished — 4/5 cases passed", {}, { timeout: 3500 })).toBeInTheDocument();
  }, 15000);

  it("a run that is already finished when the runs are read after the POST still toasts and re-reads cases", async () => {
    const state: State = { cases: FIVE, runs: [] };
    const id = uid(20);
    const { calls } = mount(state, ({ method }) => {
      if (method !== "POST") return undefined;
      // the run ends before any GET shows it queued or running
      state.runs = [makeRun({ id, status: "done", cases_passed: 5, cases_failed: 0, cases_total: 5 })];
      return { status: 202, body: makeRun({ id, status: "queued", cases_done: 0, cases_passed: 0, cases_failed: 0, recall: null, precision: null, finished_at: null }) };
    });
    const btn = await screen.findByRole("button", { name: "Run all evals" });
    await waitFor(() => expect(btn).toBeEnabled());
    fireEvent.click(btn);
    expect(await screen.findByText("Eval run finished — 5/5 cases passed")).toBeInTheDocument();
    await waitFor(() => expect(gets(calls, CASES).length).toBeGreaterThanOrEqual(2));
    expect(screen.getAllByText("Eval run finished — 5/5 cases passed")).toHaveLength(1);
  });

  it("after a 409 eval_run_in_progress the runs are read again: progress shown, button disabled", async () => {
    const state: State = { cases: FIVE, runs: [] };
    const { calls } = mount(state, ({ method }) => {
      if (method !== "POST") return undefined;
      // a run started elsewhere (another tab, the dashboard)
      state.runs = [makeRun({ id: uid(21), status: "running", cases_done: 2, cases_total: 5, recall: null })];
      return { status: 409, body: errBody("eval_run_in_progress", "busy") };
    });
    const btn = await screen.findByRole("button", { name: "Run all evals" });
    await waitFor(() => expect(btn).toBeEnabled());
    fireEvent.click(btn);
    expect(await screen.findByText("Running 2 / 5 cases…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run all evals" })).toBeDisabled();
    expect(gets(calls, RUNS)).toHaveLength(2);
  });

  it("no toast when the tab opens on finished runs only", async () => {
    mount({ cases: FIVE, runs: [NEW] });
    await screen.findByText("RECALL");
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByText(/Eval run (finished|failed)/)).toBeNull();
  });
});

describe("EvalsTab runs table fit (Plan 017 AC-80 polish)", () => {
  it("the metric bar box is 36 px wide in the tab", async () => {
    mount({ cases: FIVE, runs: [NEW] });
    const table = await screen.findByRole("table");
    const bar = within(table).getByText("75%").previousElementSibling as HTMLElement;
    expect(bar.style.width).toBe("36px");
  });
});
