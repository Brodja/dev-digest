// Covers:
// - AC-91: crumb, title, subtitle, AGENTS rows in the API's order; no "Run all agents"
// - AC-92: a row with runs / without ("No eval runs yet") / with an active run ("Running 1/3"); 1-value series -> no sparkline; row links to /eval/<id>
// - AC-93: recent runs: cells, "Running 1/3", "Failed" labels, nothing for done; row links to the agent page
// - AC-94: empty recent_runs -> the text
// - AC-95: an active run -> GET every 2 s; after it ends no further GET; a mount during a run polls (EC-33)
// - AC-96: a 500 -> error and Retry; Retry -> a second GET; a failed background read keeps the dashboard
// - NFR-4: agent name and run error with HTML/Markdown stay literal
// - NFR-5: renders under StrictIntl without a missing key
// - C-14/C-15: the fixtures parse with the client contract
import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import type { EvalDashboard } from "@devdigest/shared";
import { makeDashAgent, makeDashboard, makeRun, renderEval, stubApi, errBody, uid } from "@/test/eval-fixtures";
import { ranAtText } from "@/lib/eval-format";

const shell = vi.fn();
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children, crumb }: { children: React.ReactNode; crumb?: { label: string }[] }) => {
    shell(crumb);
    return <div>{children}</div>;
  },
}));

import { EvalDashboardView } from "./EvalDashboardView";

beforeEach(() => shell.mockReset());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DASH = "/eval/dashboard";
const done = makeRun({ id: uid(50), agent_id: uid(1), agent_name: "Alpha", agent_version: 4, cases_passed: 2, cases_total: 3, recall: 0.78, precision: 0.5, grounding_pass_rate: null });
const gets = (calls: { method: string; path: string }[]) => calls.filter((c) => c.path === DASH);

const BASE = makeDashboard({
  agents: [
    makeDashAgent(1, "Alpha", { latest_run: done, recall_series: [0.5, 0.78] }),
    makeDashAgent(2, "Beta", { recall_series: [0.9] }),
    makeDashAgent(3, "Gamma", { active_run: makeRun({ id: uid(51), agent_id: uid(3), status: "running", cases_done: 1, cases_total: 3, recall: null }) }),
  ],
  recent_runs: [done],
});

describe("EvalDashboardView", () => {
  it("AC-91 crumb, title, subtitle and three rows in the API's order; no Run all agents", async () => {
    stubApi(() => ({ body: BASE }));
    renderEval(<EvalDashboardView />);
    await screen.findByText("Beta");
    expect(shell).toHaveBeenCalledWith([{ label: "Skills Lab" }, { label: "Eval Dashboard" }]);
    expect(screen.getByRole("heading", { name: "Eval Dashboard" })).toBeInTheDocument();
    expect(screen.getByText("Regression harness across all reviewer agents · pick an agent to see its runs")).toBeInTheDocument();
    const rows = screen.getAllByRole("link").filter((a) => a.getAttribute("href")?.startsWith("/eval/") && within(a).queryByText("RECALL"));
    expect(rows.map((r) => r.getAttribute("href"))).toEqual([`/eval/${uid(1)}`, `/eval/${uid(2)}`, `/eval/${uid(3)}`]);
    expect(rows.map((r) => within(r).getByText(/Alpha|Beta|Gamma/).textContent)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(screen.queryByText(/Run all agents/i)).toBeNull();
  });

  it("AC-92 rows: last run, no runs, active run, whole percentages, sparkline only with 2+ values", async () => {
    stubApi(() => ({ body: BASE }));
    renderEval(<EvalDashboardView />);
    await screen.findByText("Beta");
    const row = (name: string) => screen.getAllByText(name)[0]!.closest("a") as HTMLElement; // agent rows come first
    const a = row("Alpha");
    expect(within(a).getByText(`Last run v4 · ${ranAtText(done.ran_at)} · 2/3 pass`)).toBeInTheDocument();
    expect(within(a).getByText("78%")).toBeInTheDocument();
    expect(within(a).getByText("50%")).toBeInTheDocument();
    expect(within(a).getByText("—")).toBeInTheDocument();
    expect(a.querySelector('svg[width="60"]')).not.toBeNull();
    const b = row("Beta");
    expect(within(b).getByText("No eval runs yet")).toBeInTheDocument();
    expect(b.querySelector('svg[width="60"]')).toBeNull(); // 1-value series
    expect(within(row("Gamma")).getByText("Running 1/3")).toBeInTheDocument();
  });

  it("AC-93 recent runs: bars and pass ratio, Running and Failed labels, nothing for done; row href", async () => {
    const running = makeRun({ id: uid(52), agent_id: uid(2), agent_name: "Beta", status: "running", cases_done: 1, cases_total: 3, recall: null });
    const failed = makeRun({ id: uid(53), agent_id: uid(3), agent_name: "Gamma", status: "failed", recall: null, precision: null, grounding_pass_rate: null, error: "key removed" });
    stubApi(() => ({ body: makeDashboard({ agents: [], recent_runs: [running, failed, done] }) }));
    renderEval(<EvalDashboardView />);
    expect(await screen.findByText("Recent eval runs · all agents")).toBeInTheDocument();
    const rowOf = (name: string) => screen.getByText(name).closest("a") as HTMLElement;
    expect(rowOf("Alpha")).toHaveAttribute("href", `/eval/${uid(1)}`);
    expect(within(rowOf("Alpha")).getByText("2/3")).toBeInTheDocument();
    expect(within(rowOf("Alpha")).getByText("v4")).toBeInTheDocument();
    expect(within(rowOf("Alpha")).getByText("78%")).toBeInTheDocument();
    expect(within(rowOf("Alpha")).queryByText(/Running|Failed|Queued|Partial/)).toBeNull();
    expect(within(rowOf("Beta")).getByText("Running 1/3")).toBeInTheDocument();
    expect(within(rowOf("Gamma")).getByText("Failed")).toHaveAttribute("title", "key removed");
  });

  it("AC-94 empty recent_runs -> the text", async () => {
    stubApi(() => ({ body: makeDashboard({ agents: [makeDashAgent(1, "Alpha")] }) }));
    renderEval(<EvalDashboardView />);
    expect(
      await screen.findByText("No eval runs yet. Turn findings into eval cases and run them from an agent's Evals tab."),
    ).toBeInTheDocument();
  });

  it("AC-95 / EC-33 polls every 2 s while a run is active (also on a mount during a run), stops after it ends", async () => {
    const running = makeRun({ id: uid(51), agent_id: uid(3), status: "running", cases_done: 1, cases_total: 3, recall: null });
    const activeAgent = makeDashAgent(3, "Gamma", { active_run: running });
    let state: EvalDashboard = makeDashboard({ agents: [activeAgent], recent_runs: [running] });
    const times: number[] = [];
    const calls = stubApi(({ path }) => {
      if (path !== DASH) return undefined;
      times.push(Date.now());
      return { body: state };
    });
    renderEval(<EvalDashboardView />);
    await screen.findAllByText("Running 1/3");
    await waitFor(() => expect(times.length).toBeGreaterThanOrEqual(2), { timeout: 3500 });
    const gap = (times[1] as number) - (times[0] as number);
    expect(gap).toBeGreaterThanOrEqual(1900);
    expect(gap).toBeLessThan(2700);

    const finished = makeRun({ ...running, status: "done", recall: 0.5 });
    state = makeDashboard({ agents: [makeDashAgent(3, "Gamma", { latest_run: finished })], recent_runs: [finished] });
    await waitFor(() => expect(screen.queryAllByText("Running 1/3")).toHaveLength(0), { timeout: 3500 });
    const after = gets(calls).length;
    await new Promise((r) => setTimeout(r, 2400));
    expect(gets(calls)).toHaveLength(after);
  }, 20000);

  it("AC-96 a 500 -> the error and Retry; Retry reads the dashboard again", async () => {
    let fail = true;
    const calls = stubApi(() => (fail ? { status: 500, body: errBody("boom", "dashboard exploded") } : { body: BASE }));
    renderEval(<EvalDashboardView />);
    expect(await screen.findByText("dashboard exploded")).toBeInTheDocument();
    expect(screen.getByText("Could not load the eval dashboard.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(gets(calls)).toHaveLength(2));
    expect(await screen.findByText("Beta")).toBeInTheDocument();
  });

  it("AC-96 a failed background read keeps the dashboard and its rows", async () => {
    let fail = false;
    stubApi(() => (fail ? { status: 500, body: errBody("boom", "dashboard exploded") } : { body: BASE }));
    const { client } = renderEval(<EvalDashboardView />);
    await screen.findByText("Beta");
    fail = true;
    await client.refetchQueries({ queryKey: ["eval-dashboard"] });
    await waitFor(() => expect(client.getQueryState(["eval-dashboard"])?.status).toBe("error"));
    expect(screen.queryByText("dashboard exploded")).toBeNull();
    expect(screen.queryByText("Could not load the eval dashboard.")).toBeNull();
    expect(screen.getByText("Beta")).toBeInTheDocument();
  });

  it("NFR-4 an agent name with HTML and a run error with Markdown stay literal", async () => {
    const evil = "<img src=x onerror=alert(1)>";
    const failed = makeRun({ id: uid(53), agent_id: uid(3), agent_name: evil, status: "failed", recall: null, precision: null, grounding_pass_rate: null, error: "**bold**" });
    stubApi(() => ({ body: makeDashboard({ agents: [makeDashAgent(3, evil)], recent_runs: [failed] }) }));
    const { container } = renderEval(<EvalDashboardView />);
    await screen.findByText("Failed");
    expect(screen.getAllByText(evil).length).toBe(2);
    expect(screen.getByText("Failed")).toHaveAttribute("title", "**bold**");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("strong")).toBeNull();
  });
});
