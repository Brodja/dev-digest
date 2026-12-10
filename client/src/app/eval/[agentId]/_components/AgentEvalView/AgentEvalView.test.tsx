// Covers:
// - AC-97: "All agents" link, crumb, name + model chip, subtitle "Regression harness · 2 runs on the 3-case set · d4", selector -> push /eval/<other>
// - AC-97 / AC-76..78: Run eval -> one POST; a running run -> disabled + "Running 1 / 3 cases…"; 409 eval_no_cases -> "Add an eval case first"; running -> done -> one toast; no "30 days", no "Run all agents"; a failed background read of the runs keeps the page
// - AC-98: recall 0.78 -> 0.82 shows "82%" and "↑ 0.04"; d3 -> d4 shows "dataset changed"; "2 invalid citations"
// - AC-99: precision 0.93 -> 0.91 on v7 -> "Precision dipped 2 pts on v7"; two dips joined by " · "; another dataset or a 0.4-point drop -> no banner
// - AC-100: the runs table renders; ticking two runs and Compare opens the modal
// - AC-101 / U-7 / EC-36: a 404 on the runs GET -> "Agent not found" and a link to /eval; a non-uuid id -> the same with no request
// - C-4, C-9, C-10: reads GET /agents/:id/eval-cases and /eval-runs; Compare reads GET /eval-runs/:id twice
// - NFR-4: agent name and failed-run error stay literal
// - NFR-5: renders under StrictIntl without a missing key
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import type { EvalRunRecord } from "@devdigest/shared";
import { makeAgent, makeCase, makeDetail, makeRun, renderEval, stubApi, errBody, uid, type Router } from "@/test/eval-fixtures";
import { ranAtText } from "@/lib/eval-format";

const push = vi.fn();
const shell = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), useParams: () => ({}) }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children, crumb }: { children: React.ReactNode; crumb?: { label: string }[] }) => {
    shell(crumb);
    return <div>{children}</div>;
  },
}));

import { AgentEvalView } from "./AgentEvalView";

beforeEach(() => {
  push.mockReset();
  shell.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ID = uid(1);
const CASES = `/agents/${ID}/eval-cases`;
const RUNS = `/agents/${ID}/eval-runs`;
const THREE = [1, 2, 3].map((n) => makeCase({ id: uid(100 + n), owner_id: ID, name: `case ${n}` }));

const NEW = makeRun({ id: uid(11), agent_id: ID, agent_version: 8, dataset_version: 4, ran_at: "2026-12-10T10:00:00.000Z", recall: 0.82, precision: 0.93, grounding_pass_rate: 0.9, invalid_citations: 2, cases_total: 3, cases_passed: 3 });
const OLD = makeRun({ id: uid(12), agent_id: ID, agent_version: 7, dataset_version: 4, ran_at: "2026-12-09T10:00:00.000Z", recall: 0.78, precision: 0.93, grounding_pass_rate: 0.9, cases_total: 3, cases_passed: 2 });

interface State {
  runs: EvalRunRecord[];
  agentName?: string;
  dataset?: number;
}
function serve(state: State, extra?: Router): Router {
  return (req) => {
    const x = extra?.(req);
    if (x) return x;
    if (req.method !== "GET") return undefined;
    if (req.path === "/agents") return { body: [makeAgent(1, state.agentName ?? "Alpha"), makeAgent(2, "Beta")] };
    if (req.path === CASES) return { body: { agent_id: ID, dataset_version: state.dataset ?? 4, cases: THREE } };
    if (req.path === RUNS) return { body: { agent_id: ID, runs: state.runs } };
    const run = state.runs.find((r) => req.path === `/eval-runs/${r.id}`);
    if (run) return { body: makeDetail({ ...run }) };
    return undefined;
  };
}
function mount(state: State, extra?: Router, id = ID) {
  const calls = stubApi(serve(state, extra));
  const view = renderEval(<AgentEvalView agentId={id} />);
  return { calls, ...view };
}
const card = (label: string) => screen.getByText(label).parentElement as HTMLElement;
const box = (r: EvalRunRecord) => screen.getByRole("checkbox", { name: ranAtText(r.ran_at) });

describe("AgentEvalView header (AC-97)", () => {
  it("crumb, All agents link, name + chip, subtitle; no 30 days, no Run all agents", async () => {
    mount({ runs: [NEW, OLD] });
    expect(await screen.findByRole("heading", { name: "Alpha" })).toBeInTheDocument();
    expect(shell).toHaveBeenLastCalledWith([{ label: "Skills Lab" }, { label: "Eval Dashboard", href: "/eval" }, { label: "Alpha" }]);
    expect(screen.getByRole("link", { name: /All agents/ })).toHaveAttribute("href", "/eval");
    expect(within(screen.getByRole("heading", { name: "Alpha" }).parentElement as HTMLElement).getByText("m1")).toBeInTheDocument();
    expect(screen.getByText("Regression harness · 2 runs on the 3-case set · d4")).toBeInTheDocument();
    expect(screen.queryByText(/30 days/)).toBeNull();
    expect(screen.queryByText(/Run all agents/i)).toBeNull();
  });

  it("the agent selector opens another agent's page", async () => {
    mount({ runs: [NEW, OLD] });
    await screen.findByRole("heading", { name: "Alpha" });
    fireEvent.click(screen.getByRole("button", { name: /Alpha/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Beta" }));
    expect(push).toHaveBeenCalledWith(`/eval/${uid(2)}`);
  });

  it("C-4/C-9: reads the cases and the runs of the agent in the URL", async () => {
    const { calls } = mount({ runs: [NEW, OLD] });
    await screen.findByRole("heading", { name: "Alpha" });
    expect(calls.map((c) => c.path)).toEqual(expect.arrayContaining([CASES, RUNS]));
  });
});

describe("AgentEvalView Run eval (AC-97 -> AC-76..78)", () => {
  it("one click, one POST", async () => {
    const { calls } = mount({ runs: [NEW, OLD] }, ({ method, path }) =>
      method === "POST" && path === RUNS ? { status: 202, body: makeRun({ id: uid(13), agent_id: ID, status: "queued", recall: null }) } : undefined,
    );
    await screen.findByRole("heading", { name: "Alpha" });
    fireEvent.click(screen.getByRole("button", { name: "Run eval" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
  });

  it("a running run -> disabled and 'Running 1 / 3 cases…'", async () => {
    const running = makeRun({ id: uid(13), agent_id: ID, status: "running", cases_done: 1, cases_total: 3, recall: null, ran_at: "2026-12-11T10:00:00.000Z" });
    mount({ runs: [running, NEW] });
    expect(await screen.findByText("Running 1 / 3 cases…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run eval" })).toBeDisabled();
  });

  it("a 409 eval_no_cases -> 'Add an eval case first'", async () => {
    mount({ runs: [NEW] }, ({ method }) => (method === "POST" ? { status: 409, body: errBody("eval_no_cases", "none") } : undefined));
    await screen.findByRole("heading", { name: "Alpha" });
    fireEvent.click(screen.getByRole("button", { name: "Run eval" }));
    expect(await screen.findByText("Add an eval case first")).toBeInTheDocument();
  });

  it("running -> done: one toast", async () => {
    const running = makeRun({ id: uid(13), agent_id: ID, status: "running", cases_done: 1, cases_total: 3, recall: null });
    const state: State = { runs: [running, OLD] };
    mount(state);
    await screen.findByText("Running 1 / 3 cases…");
    state.runs = [makeRun({ id: uid(13), agent_id: ID, status: "done", cases_total: 3, cases_passed: 2 }), OLD];
    expect(await screen.findByText("Eval run finished — 2/3 cases passed", {}, { timeout: 3500 })).toBeInTheDocument();
    expect(screen.getAllByText("Eval run finished — 2/3 cases passed")).toHaveLength(1);
  }, 10000);

  it("a failed background read of the runs keeps the page and its data", async () => {
    let fail = false;
    const { client } = mount({ runs: [NEW, OLD] }, ({ method, path }) =>
      fail && method === "GET" && path === RUNS ? { status: 500, body: errBody("boom", "runs exploded") } : undefined,
    );
    await screen.findByRole("heading", { name: "Alpha" });
    fail = true;
    await client.refetchQueries({ queryKey: ["eval-runs", ID] });
    await waitFor(() => expect(client.getQueryState(["eval-runs", ID])?.status).toBe("error"));
    expect(screen.queryByText("runs exploded")).toBeNull();
    expect(screen.queryByText("Could not load this agent's eval data.")).toBeNull();
    expect(screen.getByRole("heading", { name: "Alpha" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run eval" })).toBeInTheDocument();
  });
});

describe("AgentEvalView metrics (AC-98, EC-28)", () => {
  it("recall 0.78 -> 0.82: '82%' and '↑ 0.04'; invalid citations on grounding", async () => {
    mount({ runs: [NEW, OLD] });
    await screen.findByText("RECALL");
    expect(within(card("RECALL")).getByText("82%")).toBeInTheDocument();
    expect(within(card("RECALL")).getByText("↑ 0.04")).toBeInTheDocument();
    expect(within(card("PRECISION")).queryByText(/[↑↓]/)).toBeNull();
    expect(within(card("GROUNDING PASS RATE")).getByText("2 invalid citations")).toBeInTheDocument();
  });

  it("d3 -> d4: 'dataset changed' on each card, no arrows", async () => {
    mount({ runs: [NEW, makeRun({ ...OLD, dataset_version: 3 })] });
    await screen.findByText("RECALL");
    for (const l of ["RECALL", "PRECISION", "GROUNDING PASS RATE"]) {
      expect(within(card(l)).getByText("dataset changed")).toBeInTheDocument();
      expect(within(card(l)).queryByText(/[↑↓]/)).toBeNull();
    }
  });
});

describe("AgentEvalView regression banner (AC-99)", () => {
  it("precision 0.93 -> 0.91 on v8 -> one sentence", async () => {
    mount({ runs: [makeRun({ ...NEW, precision: 0.91 }), OLD] });
    expect(await screen.findByRole("alert")).toHaveTextContent("Precision dipped 2 pts on v8");
  });

  it("two dips are joined with ' · '", async () => {
    mount({ runs: [makeRun({ ...NEW, precision: 0.91, recall: 0.7 }), OLD] });
    expect(await screen.findByRole("alert")).toHaveTextContent("Recall dipped 8 pts on v8 · Precision dipped 2 pts on v8");
  });

  it("another dataset or a 0.4-point drop -> no banner", async () => {
    const view = mount({ runs: [makeRun({ ...NEW, precision: 0.5 }), makeRun({ ...OLD, dataset_version: 3 })] });
    await screen.findByText("RECALL");
    expect(screen.queryByRole("alert")).toBeNull();
    view.unmount();
    cleanup();
    mount({ runs: [makeRun({ ...NEW, precision: 0.922 }), makeRun({ ...OLD, precision: 0.926 })] });
    await screen.findByText("RECALL");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("AgentEvalView runs table and Compare (AC-100, C-10)", () => {
  it("renders the table; ticking two runs and Compare opens the modal and reads both details", async () => {
    const { calls } = mount({ runs: [NEW, OLD] });
    await screen.findByText("Select two runs to compare");
    fireEvent.click(box(NEW));
    fireEvent.click(box(OLD));
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(await screen.findByText("Compare runs · v7 → v8")).toBeInTheDocument();
    const details = calls.filter((c) => c.path.startsWith("/eval-runs/"));
    expect(details.map((c) => c.path).sort()).toEqual([`/eval-runs/${NEW.id}`, `/eval-runs/${OLD.id}`].sort());
  });

  it("no runs -> no table, the empty text", async () => {
    mount({ runs: [] });
    expect(await screen.findByText("No eval runs yet")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("AgentEvalView not found (AC-101, U-7, EC-36)", () => {
  it("a 404 on the runs GET -> 'Agent not found' and a link to /eval", async () => {
    mount({ runs: [] }, ({ method, path }) => (method === "GET" && path === RUNS ? { status: 404, body: errBody("not_found", "no") } : undefined));
    expect(await screen.findByText("Agent not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Eval Dashboard" })).toHaveAttribute("href", "/eval");
  });

  it("a non-uuid id -> the same text and no request", async () => {
    const { calls } = mount({ runs: [] }, undefined, "not-a-uuid");
    expect(await screen.findByText("Agent not found")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it("an id that is not among the agents -> not found", async () => {
    const other = uid(9);
    mount({ runs: [] }, ({ method, path }) => {
      if (method !== "GET") return undefined;
      if (path === `/agents/${other}/eval-cases`) return { body: { agent_id: other, dataset_version: 1, cases: [] } };
      if (path === `/agents/${other}/eval-runs`) return { body: { agent_id: other, runs: [] } };
      return undefined;
    }, other);
    expect(await screen.findByText("Agent not found")).toBeInTheDocument();
  });
});

describe("AgentEvalView plain text (NFR-4)", () => {
  it("an agent name with HTML and a failed run's error with Markdown stay literal", async () => {
    const evil = "<img src=x onerror=alert(1)>";
    const failed = makeRun({ id: uid(14), agent_id: ID, status: "failed", error: "**bold**", recall: null, precision: null, grounding_pass_rate: null, ran_at: "2026-12-11T10:00:00.000Z" });
    const { container } = mount({ runs: [failed, NEW, OLD], agentName: evil });
    expect(await screen.findByRole("heading", { name: evil })).toBeInTheDocument();
    expect(screen.getByText("Failed")).toHaveAttribute("title", "**bold**");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("strong")).toBeNull();
  });
});
