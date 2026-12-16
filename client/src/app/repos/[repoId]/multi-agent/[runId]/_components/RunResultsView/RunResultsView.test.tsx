// Covers:
// - AC-17: header (PR number + title, "<n> agents · parallel · <time> total · <cost>", Configure run, run selector) and one column per agent run in order
// - AC-17: a column shows name ("Deleted agent" when gone), status, duration, cost, score; done: findings with severity, title, file:line and the count
// - AC-17: running -> Cancel posts to that agent run only and the run is read again; failed -> stored error, or "Run failed"
// - AC-17 / U-4: the run selector lists the repository's runs, opens the picked one, and names a shown run that is not in the list
// - AC-18: running/running -> done/running -> done/done changes the columns in that order, and no read follows the last one
// - AC-19: a reload on the Tabs view with a running agent shows that run, Tabs, polling on, no POST
// - AC-20 / EC-3: a done agent without findings shows score, "No findings.", "0 findings", and "did not flag" in the other agent's group
// - AC-21 / EC-2: 3 failed columns -> 3 errors, totals "—", the "At least two finished" text; 3 cancelled -> no error text; Configure run keeps the PR
// - AC-24: the conflicts switch is off at load, filters to conflicts, the empty texts, one cell per take, several findings of one agent in one cell, state kept across views
// - AC-25: View trace opens the drawer on the live log (running) or the stored trace (done); closing keeps run and view; an unknown trace id opens nothing
// - AC-26: 404 / 422 -> "not found" + link to Configure run (also on a repeated read); first-read error + Retry; a failed repeated read keeps the data, the next good one changes it
// - NFR-4 / EC-19: HTML in PR title, agent name, summary, finding title, file and error is text in Columns, Tabs and the disagreement block
// - NFR-5: renders under a message provider that throws on a missing key
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import type { AgentColumn, FindingGroup, MultiAgentRun } from "@devdigest/shared";
import { RunTrace as TraceSchema } from "@/vendor/shared/contracts/trace";
import {
  stubApi,
  newClient,
  renderMa,
  makeColumn,
  makeFinding,
  makeGroup,
  makeRun,
  makeRunList,
  makePr,
  nav,
  useNavSearchParams,
  FakeEventSource,
  uid,
  errBody,
  XSS,
  type Call,
} from "@/test/multi-agent-fixtures";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", async () => {
  const f = await import("@/test/multi-agent-fixtures");
  return { useRouter: () => router, useSearchParams: f.useNavSearchParams };
});
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/repo-not-found", () => ({ RepoNotFound: () => <div>repo-not-found</div> }));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: { id: "r1", full_name: "acme/web" } }),
  useRepoNotFound: () => false,
}));

import { RunResultsView } from "./RunResultsView";

void useNavSearchParams;
const RUN_ID = uid(900);

const TRACE = TraceSchema.parse({
  config: { agent: "Alpha", version: "1", provider: "openai", model: "gpt-4.1", pr: 482, source: "local" },
  stats: { duration_ms: 8200, tokens_in: 12000, tokens_out: 1500, cost_usd: 0.0123456, findings: 1, grounding: "2/2 passed" },
  prompt_assembly: { system: "sys", skills: null, memory: null, specs: null, user: "usr" },
  tool_calls: [],
  raw_output: "{}",
  memory_pulled: [],
  specs_read: [],
  log: [{ t: "00.10", kind: "info", msg: "Starting review" }],
});

const F1 = makeFinding(1, { title: "Null deref", file: "src/a.ts", start_line: 10, end_line: 10 });
const A = (over: Partial<AgentColumn> = {}) => makeColumn(1, { agent_name: "Alpha", score: 90, findings: [F1], ...over });
const B = (over: Partial<AgentColumn> = {}) => makeColumn(2, { agent_name: "Beta", score: 100, findings: [], ...over });
const running = (n: number, name: string): AgentColumn =>
  makeColumn(n, { agent_name: name, status: "running", score: null, verdict: null, summary: null, duration_ms: null, cost_usd: null, findings: [] });
const failed = (n: number, error: string | null): AgentColumn =>
  makeColumn(n, { agent_name: `Agent ${n}`, status: "failed", error, score: null, verdict: null, summary: null, duration_ms: null, cost_usd: null, findings: [] });
const conflictGroup: FindingGroup = makeGroup({
  title: "Null deref",
  conflict: true,
  takes: [
    { run_id: A().run_id, agent_id: A().agent_id, verdict: "WARNING", finding_ids: [F1.id] },
    { run_id: B().run_id, agent_id: B().agent_id, verdict: "ignored", finding_ids: [] },
  ],
});

type Reply = { status?: number; body?: unknown };
interface Opts {
  /** The n-th read (1-based) of the run answers `runs[min(n, len) - 1]`. */
  runs?: Array<Reply | MultiAgentRun>;
  list?: unknown;
  trace?: unknown;
  cancel?: Reply;
}
const isReply = (r: Reply | MultiAgentRun): r is Reply => "body" in r || "status" in r;

function api(o: Opts = {}): { calls: Call[]; runReads: () => number } {
  const seq = o.runs ?? [makeRun({ id: RUN_ID, columns: [A(), B()], groups: [conflictGroup] })];
  let reads = 0;
  const calls = stubApi(({ method, path }) => {
    if (method === "GET" && /^\/multi-agent-runs\//.test(path)) {
      const r = seq[Math.min(reads++, seq.length - 1)]!;
      return isReply(r) ? r : { body: r };
    }
    if (path === "/repos/r1/multi-agent-runs") return { body: o.list ?? makeRunList([{ id: RUN_ID }, { id: uid(901), pr_number: 481 }]) };
    if (path === "/repos/r1/pulls") return { body: [makePr(482, "Add rate limiter", { id: uid(700) })] };
    if (method === "POST" && /^\/runs\/.+\/cancel$/.test(path)) return o.cancel ?? { body: { ok: true } };
    if (method === "GET" && /^\/runs\/.+\/trace$/.test(path)) return { body: o.trace ?? TRACE };
    return undefined;
  });
  return { calls, runReads: () => calls.filter((c) => c.method === "GET" && /^\/multi-agent-runs\//.test(c.path)).length };
}

const mount = (runId = RUN_ID, client = newClient()) => renderMa(<RunResultsView repoId="r1" runId={runId} />, client);
/** The card of a column: name -> head text -> head -> card. */
const card = (name: string) => screen.getAllByText(name)[0]!.parentElement!.parentElement!.parentElement!;
const posts = (calls: Call[]) => calls.filter((c) => c.method === "POST");

beforeEach(() => {
  nav.set("");
  router.push.mockReset();
  router.replace.mockReset();
  router.replace.mockImplementation((url: string) => nav.set(url.split("?")[1] ?? ""));
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RunResultsView — Columns", () => {
  it("AC-17: header, one column per agent in order, findings, counts", async () => {
    api();
    mount();
    await screen.findByText("Add rate limiter");
    expect(screen.getByText("#482")).toBeInTheDocument();
    expect(screen.getByText("2 agents · parallel · 8.2s total · $0.10")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Configure run" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Columns" })).toHaveAttribute("aria-pressed", "true");

    const a = within(card("Alpha"));
    expect(a.getByText("Done")).toBeInTheDocument();
    expect(a.getByText("8.2s · $0.05")).toBeInTheDocument();
    expect(a.getByText("Null deref")).toBeInTheDocument();
    expect(a.getByText("src/a.ts:10")).toBeInTheDocument();
    expect(a.getByTitle("Warning")).toBeInTheDocument();
    expect(a.getByText("1 finding")).toBeInTheDocument();
    expect(a.getByText("90")).toBeInTheDocument();
    const names = screen.getAllByText(/^(Alpha|Beta)$/).map((e) => e.textContent);
    expect(names.slice(0, 2)).toEqual(["Alpha", "Beta"]);
  });

  it("AC-17: one column of each status -> its texts; Cancel only on the running one; 20 runs in the selector", async () => {
    const cancelled = { ...failed(4, "stopped by user"), status: "cancelled" as const };
    const list = makeRunList(Array.from({ length: 20 }, (_, i) => ({ id: i === 0 ? RUN_ID : uid(960 + i), pr_number: 482 - i })));
    api({
      list,
      runs: [makeRun({ id: RUN_ID, columns: [running(1, "Runner"), A({ agent_name: "Finisher" }), failed(3, "provider 429"), cancelled], groups: [] })],
    });
    mount();
    await screen.findByText("Runner");
    expect(["Running", "Done", "Failed", "Cancelled"].map((t) => screen.getAllByText(t).length)).toEqual([1, 1, 1, 1]);
    expect(screen.getByText("provider 429")).toBeInTheDocument();
    expect(screen.getByText("stopped by user")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
    expect(within(card("Runner")).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    const done = within(card("Finisher"));
    expect(done.getByText("8.2s · $0.05")).toBeInTheDocument();
    expect(done.getByText("90")).toBeInTheDocument();
    expect(screen.getByText("4 agents · parallel · 8.2s total · $0.10")).toBeInTheDocument();
    expect(within(screen.getByRole("combobox", { name: "Multi-agent run" })).getAllByRole("option")).toHaveLength(20);
  });

  it("AC-17: a deleted agent, a failed column with its error, one without an error", async () => {
    api({ runs: [makeRun({ id: RUN_ID, columns: [A({ agent_id: null, agent_name: null }), failed(2, "provider 429"), failed(3, null)], groups: [] })] });
    mount();
    await screen.findByText("Deleted agent");
    expect(screen.getByText("provider 429")).toBeInTheDocument();
    expect(screen.getByText("Run failed")).toBeInTheDocument();
    expect(screen.getAllByText("Failed")).toHaveLength(2);
  });

  it("AC-17: Cancel posts for that agent run only, and the run is read again", async () => {
    const { calls, runReads } = api({ runs: [makeRun({ id: RUN_ID, columns: [running(1, "Alpha"), running(2, "Beta")], groups: [] })] });
    mount();
    await screen.findByText("Alpha");
    const cancels = screen.getAllByRole("button", { name: "Cancel" });
    expect(cancels).toHaveLength(2);
    const before = runReads();
    fireEvent.click(cancels[1]!);
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0]!.path).toBe(`/runs/${uid(502)}/cancel`);
    await waitFor(() => expect(runReads()).toBeGreaterThan(before));
  });

  it("AC-17: the run selector lists the runs, opens the picked one; a shown run missing from the list is the selected option", async () => {
    api();
    mount();
    const sel = (await screen.findByRole("combobox", { name: "Multi-agent run" })) as HTMLSelectElement;
    expect(within(sel).getAllByRole("option")).toHaveLength(2);
    expect(sel.value).toBe(RUN_ID);
    expect(within(sel).getAllByRole("option")[0]!.textContent).toMatch(/^#482 · \d{4}-\d\d-\d\d \d\d:\d\d · 2 agents$/);
    fireEvent.change(sel, { target: { value: uid(901) } });
    expect(router.push).toHaveBeenCalledWith(`/repos/r1/multi-agent/${uid(901)}`);
  });

  it("AC-17: a shown run that is not in the list is the selected option", async () => {
    api({ list: makeRunList([{ id: uid(905), pr_number: 400 }]) });
    mount();
    const sel = (await screen.findByRole("combobox", { name: "Multi-agent run" })) as HTMLSelectElement;
    expect(sel.value).toBe(RUN_ID);
    expect(within(sel).getAllByRole("option")).toHaveLength(2);
  });

  it("AC-21: Configure run opens with the same PR", async () => {
    api();
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Configure run" }));
    expect(router.push).toHaveBeenCalledWith("/repos/r1/multi-agent/configure?pr=482");
  });

  it("AC-21 / EC-2: three failed columns -> three errors, both totals —, the compare text", async () => {
    api({
      runs: [
        makeRun({
          id: RUN_ID,
          columns: [failed(1, "err one"), failed(2, "err two"), failed(3, "err three")],
          total_duration_ms: null,
          total_cost_usd: null,
          groups: [],
        }),
      ],
    });
    mount();
    for (const e of ["err one", "err two", "err three"]) await screen.findByText(e);
    expect(screen.getByText("3 agents · parallel · — total · —")).toBeInTheDocument();
    expect(screen.getByText("At least two finished agents are needed to compare.")).toBeInTheDocument();
  });

  it("AC-21: three cancelled columns show the status and no error text", async () => {
    const cancelled = (n: number) => ({ ...failed(n, null), status: "cancelled" as const });
    api({ runs: [makeRun({ id: RUN_ID, columns: [cancelled(1), cancelled(2), cancelled(3)], total_duration_ms: null, total_cost_usd: null, groups: [] })] });
    mount();
    await screen.findAllByText("Cancelled");
    expect(screen.getAllByText("Cancelled")).toHaveLength(3);
    expect(screen.queryByText("Run failed")).toBeNull();
    expect(screen.getByText("At least two finished agents are needed to compare.")).toBeInTheDocument();
  });

  it("AC-20 / EC-3: a done agent without findings: score, No findings., 0 findings, did not flag in the other's group", async () => {
    api();
    mount();
    await screen.findAllByText("Beta");
    const b = within(card("Beta"));
    expect(b.getByText("No findings.")).toBeInTheDocument();
    expect(b.getByText("0 findings")).toBeInTheDocument();
    expect(b.getByText("100")).toBeInTheDocument();
    const block = screen.getByText("Where agents disagree").closest("section")!;
    const cell = within(block).getByText("did not flag").parentElement!;
    expect(cell.textContent).toBe("Betadid not flag"); // the name and "did not flag" only
  });
});

describe("RunResultsView — polling and reload", () => {
  it("AC-18: running/running -> done/running -> done/done, then no more reads", async () => {
    const s1 = makeRun({ id: RUN_ID, columns: [running(1, "Alpha"), running(2, "Beta")], groups: [], total_duration_ms: null, total_cost_usd: null });
    const s2 = makeRun({ id: RUN_ID, columns: [A(), running(2, "Beta")], groups: [] });
    const s3 = makeRun({ id: RUN_ID, columns: [A(), B()], groups: [conflictGroup] });
    const { runReads } = api({ runs: [s1, s2, s3] });
    mount();
    await screen.findAllByText("Running");
    expect(screen.getAllByText("Running")).toHaveLength(2);
    await waitFor(() => expect(screen.getAllByText("Done")).toHaveLength(1), { timeout: 4000 });
    expect(screen.getAllByText("Running")).toHaveLength(1);
    expect(screen.getByText("Null deref")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Running")).toBeNull(), { timeout: 4000 });
    expect(screen.getAllByText("Done")).toHaveLength(2);
    expect(screen.getAllByText("did not flag")).toHaveLength(1); // the groups updated too
    const n = runReads();
    expect(n).toBe(3);
    await new Promise((r) => setTimeout(r, 2500));
    expect(runReads()).toBe(n);
  }, 20000);

  it("AC-26 / AC-18: the 2 s reading itself meets a 500 and then a good answer: the data stays, then changes", async () => {
    const s1 = makeRun({ id: RUN_ID, columns: [running(1, "Alpha"), running(2, "Beta")], groups: [], total_duration_ms: null, total_cost_usd: null });
    const s3 = makeRun({ id: RUN_ID, columns: [A(), running(2, "Beta")], groups: [] });
    const { runReads } = api({ runs: [s1, { status: 500, body: errBody("boom", "blip") }, s3] });
    mount();
    await screen.findAllByText("Running");
    await waitFor(() => expect(runReads()).toBe(2), { timeout: 4000 }); // the failed read
    expect(screen.getAllByText("Running")).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Multi-agent run not found")).toBeNull();
    await waitFor(() => expect(screen.getAllByText("Done")).toHaveLength(1), { timeout: 4000 }); // reading went on
    expect(runReads()).toBe(3);
  }, 15000);

  it("AC-19: a reload on the Tabs view of a running run shows it, polls, and starts no run", async () => {
    nav.set("view=tabs");
    const { calls, runReads } = api({ runs: [makeRun({ id: RUN_ID, columns: [running(1, "Alpha"), B()], groups: [], total_duration_ms: null, total_cost_usd: null })] });
    mount();
    await screen.findByRole("tablist");
    expect(calls.some((c) => c.path === `/multi-agent-runs/${RUN_ID}`)).toBe(true);
    expect(screen.getByRole("button", { name: "Tabs" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(runReads()).toBeGreaterThanOrEqual(2), { timeout: 4000 });
    expect(posts(calls)).toHaveLength(0);
  }, 10000);
});

describe("RunResultsView — disagreements", () => {
  const second: FindingGroup = makeGroup({
    file: "src/b.ts",
    start_line: 5,
    end_line: 9,
    title: "Agree here",
    conflict: false,
    takes: [],
  });
  const F2 = makeFinding(2, { title: "Second look", file: "src/b.ts", start_line: 5, end_line: 9, severity: "CRITICAL" });
  const F3 = makeFinding(3, { title: "Third look", file: "src/b.ts", start_line: 6, end_line: 6, severity: "SUGGESTION" });
  const both = makeGroup({
    ...second,
    takes: [
      { run_id: A().run_id, agent_id: A().agent_id, verdict: "CRITICAL", finding_ids: [F2.id, F3.id] },
      { run_id: B().run_id, agent_id: B().agent_id, verdict: "WARNING", finding_ids: [F1.id] },
    ],
  });
  const run = () =>
    makeRun({ id: RUN_ID, columns: [A({ findings: [F1, F2, F3] }), B({ findings: [makeFinding(1)] })], groups: [conflictGroup, both] });

  it("AC-24: entries with file:line and file:a-b, one cell per take, several findings in one cell; off at load", async () => {
    api({ runs: [run()] });
    mount();
    await screen.findByText("Where agents disagree");
    const block = within(screen.getByText("Where agents disagree").closest("section")!);
    expect(block.getByRole("switch", { name: "Show only conflicts" })).toHaveAttribute("aria-checked", "false");
    expect(block.getByText("src/a.ts:10")).toBeInTheDocument();
    expect(block.getByText("src/b.ts:5-9")).toBeInTheDocument();
    expect(block.getByText("Agree here")).toBeInTheDocument();
    const cellA = block.getByText("Second look").parentElement!.parentElement!;
    expect(cellA).toHaveTextContent("Alpha");
    expect(cellA).toHaveTextContent("Third look");
    expect(block.getAllByText("did not flag")).toHaveLength(1);
  });

  it("AC-24: with the switch on only conflicts; the switch keeps its state when the view changes", async () => {
    api({ runs: [run()] });
    mount();
    await screen.findByText("Where agents disagree");
    const sw = () => screen.getByRole("switch", { name: "Show only conflicts" });
    const block = () => within(screen.getByText("Where agents disagree").closest("section")!);
    fireEvent.click(sw());
    expect(block().queryByText("src/b.ts:5-9")).toBeNull();
    expect(block().getByText("src/a.ts:10")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tabs" }));
    await screen.findByRole("tablist");
    expect(sw()).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    expect(sw()).toHaveAttribute("aria-checked", "true");
  });

  const section = () => within(screen.getByText("Where agents disagree").closest("section")!);

  it("AC-24: one conflict + one unanimous group -> 2 entries, switch on -> 1; severities in capitals", async () => {
    api({ runs: [run()] });
    mount();
    await screen.findByText("Where agents disagree");
    expect(section().getAllByText(/^src\/[ab]\.ts:/)).toHaveLength(2);
    ["WARNING", "CRITICAL", "SUGGESTION"].forEach((sev) => expect(section().getAllByText(sev).length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole("switch", { name: "Show only conflicts" }));
    expect(section().getAllByText(/^src\/[ab]\.ts:/)).toHaveLength(1);
    fireEvent.click(screen.getByRole("switch", { name: "Show only conflicts" }));
    expect(section().getAllByText(/^src\/[ab]\.ts:/)).toHaveLength(2);
  });

  it("AC-24: only unanimous groups and the switch on -> the agree text", async () => {
    api({ runs: [makeRun({ id: RUN_ID, columns: [A({ findings: [F1, F2, F3] }), B({ findings: [makeFinding(1)] })], groups: [both] })] });
    mount();
    await screen.findByText("Where agents disagree");
    expect(section().getByText("src/b.ts:5-9")).toBeInTheDocument();
    expect(screen.queryByText("No conflicts — the agents agree on every flagged location.")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Show only conflicts" }));
    expect(section().getByText("No conflicts — the agents agree on every flagged location.")).toBeInTheDocument();
    expect(section().queryByText("src/b.ts:5-9")).toBeNull();
  });

  it("AC-24 / EC-3: all agents done without findings -> the agree text", async () => {
    api({ runs: [makeRun({ id: RUN_ID, columns: [B(), B({ run_id: uid(503), agent_name: "Gamma" })], groups: [] })] });
    mount();
    await screen.findByText("No conflicts — the agents agree on every flagged location.");
  });

  it("AC-24 / EC-8: one done and one running agent -> the compare text in place of the entries", async () => {
    api({ runs: [makeRun({ id: RUN_ID, columns: [A(), running(2, "Beta")], groups: [conflictGroup] })] });
    mount();
    await screen.findByText("At least two finished agents are needed to compare.");
    expect(section().queryByText("src/a.ts:10")).toBeNull();
    expect(section().queryByText("did not flag")).toBeNull();
  });
});

describe("RunResultsView — trace drawer", () => {
  it("AC-25: a running column opens the live log of that run; closing keeps the run and view", async () => {
    nav.set("view=tabs&foo=1");
    api({ runs: [makeRun({ id: RUN_ID, columns: [running(1, "Alpha"), B()], groups: [] })] });
    mount();
    await screen.findByRole("tablist");
    fireEvent.click(screen.getAllByRole("button", { name: "View trace" })[0]!);
    await waitFor(() => expect(FakeEventSource.instances.map((e) => e.url)).toEqual([expect.stringContaining(`/runs/${uid(501)}/events`)]));
    expect(screen.getByText(/Agent run · Alpha/)).toBeInTheDocument();
    expect(router.replace).toHaveBeenLastCalledWith(expect.stringContaining(`trace=${uid(501)}`), { scroll: false });
    fireEvent.click(screen.getAllByRole("button", { name: /close/i })[0]!);
    await waitFor(() => expect(screen.queryByText(/Agent run · Alpha/)).toBeNull());
    expect(nav.search).toContain("view=tabs");
    expect(nav.search).toContain("foo=1");
    expect(nav.search).not.toContain("trace");
    expect(screen.getByRole("tablist")).toBeInTheDocument();
  });

  it("AC-25: a done column opens its stored trace with cost and grounding", async () => {
    const { calls } = api();
    mount();
    await screen.findAllByText("Alpha");
    fireEvent.click(screen.getAllByRole("button", { name: "View trace" })[0]!);
    await screen.findByText("2/2 passed");
    expect(calls.some((c) => c.path === `/runs/${uid(501)}/trace`)).toBe(true);
    expect(screen.getByTestId("run-cost")).toHaveTextContent("$0.0123");
    expect(screen.getByText("TOKENS")).toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("AC-25: an unknown trace id opens nothing", async () => {
    nav.set("trace=00000000-0000-4000-8000-00000000dead");
    const { calls } = api();
    mount();
    await screen.findAllByText("Alpha");
    expect(screen.queryByText(/Agent run ·/)).toBeNull();
    expect(calls.some((c) => /\/trace$/.test(c.path))).toBe(false);
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});

describe("RunResultsView — errors", () => {
  it.each([404, 422])("AC-26: %i on the first read -> not found with a link to Configure run", async (status) => {
    api({ runs: [{ status, body: errBody("not_found", "nope") }] });
    mount(status === 422 ? "not-a-uuid" : RUN_ID);
    await screen.findByText("Multi-agent run not found");
    expect(screen.getByRole("link", { name: "Configure run" })).toHaveAttribute("href", "/repos/r1/multi-agent/configure");
  });

  it("AC-26: a failed first read -> error and Retry repeats the request", async () => {
    const { runReads } = api({ runs: [{ status: 500, body: errBody("boom", "api down") }, makeRun({ id: RUN_ID, columns: [A(), B()], groups: [] })] });
    mount();
    const retry = await screen.findByRole("button", { name: /retry/i });
    expect(screen.getByText("api down")).toBeInTheDocument();
    fireEvent.click(retry);
    await screen.findByText("Add rate limiter");
    expect(runReads()).toBe(2);
  });

  it("AC-26: a failed repeated read keeps the data; the next good one changes it; a 404 then is not found", async () => {
    const client = newClient();
    api({
      runs: [
        makeRun({ id: RUN_ID, columns: [A(), B()], groups: [] }),
        { status: 500, body: errBody("boom", "blip") },
        makeRun({ id: RUN_ID, columns: [A({ agent_name: "Alpha renamed" }), B()], groups: [] }),
        { status: 404, body: errBody("not_found", "gone") },
      ],
    });
    mount(RUN_ID, client);
    await screen.findByText("Alpha");
    await client.refetchQueries({ queryKey: ["multi-agent-run"] });
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    await client.refetchQueries({ queryKey: ["multi-agent-run"] });
    await screen.findByText("Alpha renamed");
    await client.refetchQueries({ queryKey: ["multi-agent-run"] });
    await screen.findByText("Multi-agent run not found");
  });
});

describe("RunResultsView — NFR-4 / EC-19", () => {
  it("the trace drawer's findings section shows title, file, rationale and suggestion with HTML as literal text", async () => {
    const f = makeFinding(8, {
      title: `title ${XSS}`,
      file: `file ${XSS}`,
      rationale: `rationale ${XSS}`,
      suggestion: `suggestion ${XSS}`,
      start_line: 3,
      end_line: 3,
    });
    api({ runs: [makeRun({ id: RUN_ID, columns: [A({ findings: [f] }), B()], groups: [] })] });
    mount();
    await screen.findAllByText("Alpha");
    fireEvent.click(screen.getAllByRole("button", { name: "View trace" })[0]!);
    await screen.findByText("2/2 passed");
    const drawer = within(screen.getByRole("dialog"));
    if (!drawer.queryByText(`title ${XSS}`)) fireEvent.click(drawer.getByText("Findings")); // open it when collapsed
    expect(await drawer.findByText(`title ${XSS}`)).toBeInTheDocument();
    expect(drawer.getByText(`file ${XSS}:3`)).toBeInTheDocument();
    expect(drawer.getByText(`rationale ${XSS}`)).toBeInTheDocument();
    expect(drawer.getByText(`suggestion ${XSS}`, { exact: false })).toBeInTheDocument();
    const root = screen.getByRole("dialog");
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("[onerror]")).toBeNull();
  });

  it("the trace drawer shows HTML in the agent name, the log and the column error as text", async () => {
    const bad = { ...failed(2, XSS), agent_name: XSS };
    const trace = TraceSchema.parse({ ...TRACE, log: [{ t: "00.10", kind: "info", msg: XSS }] });
    api({ runs: [makeRun({ id: RUN_ID, columns: [A(), bad], groups: [] })], trace });
    mount();
    await screen.findAllByText(XSS);
    fireEvent.click(screen.getAllByRole("button", { name: "View trace" })[1]!);
    await screen.findByText(`Agent run · ${XSS}`);
    fireEvent.click(screen.getByText("log"));
    await waitFor(() => expect(screen.getAllByText(XSS, { exact: false }).length).toBeGreaterThan(2));
    expect(screen.getAllByText(XSS).length).toBeGreaterThan(1); // the error and the log line as literal text
    expect(document.body.querySelector("img")).toBeNull();
    expect(document.body.querySelector("[onerror]")).toBeNull();
  });

  it("renders HTML in PR title, agent name, summary, finding title/file and error as text in Columns, Tabs and disagreements", async () => {
    const evil = makeFinding(7, { title: XSS, file: `${XSS}.ts`, rationale: XSS, suggestion: XSS });
    const col = A({ agent_name: XSS, summary: XSS, findings: [evil] });
    const bad = failed(2, XSS);
    const group = makeGroup({
      file: `${XSS}.ts`,
      title: XSS,
      conflict: true,
      takes: [
        { run_id: col.run_id, agent_id: col.agent_id, verdict: "WARNING", finding_ids: [evil.id] },
        { run_id: B().run_id, agent_id: B().agent_id, verdict: "ignored", finding_ids: [] },
      ],
    });
    api({ runs: [makeRun({ id: RUN_ID, pr_title: XSS, columns: [col, B(), bad], groups: [group] })] });
    mount();
    await screen.findAllByText(XSS, { exact: false });
    expect(document.body.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tabs" }));
    await screen.findByRole("tablist");
    expect(screen.getAllByText(XSS).length).toBeGreaterThan(0);
    expect(document.body.querySelector("img")).toBeNull();
    // the selected tab's finding card, expanded: rationale + suggestion go through Markdown
    expect(document.body.querySelector("[onerror]")).toBeNull();
  });
});
