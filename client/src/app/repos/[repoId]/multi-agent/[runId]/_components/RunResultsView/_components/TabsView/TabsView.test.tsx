// Covers:
// - AC-22: one tab per agent with its score; the selected agent's score, summary, duration, cost and finding cards
// - AC-22 / U-1: a finding shows category, confidence, rationale and suggested fix; no summary -> "No summary."
// - AC-22: switching Columns -> Tabs -> Columns shows the same run and sends no POST
// - AC-22: ArrowRight / ArrowLeft select the next / previous tab, wrap at the ends and move the focus; the tab list is named and each tab is tied to the panel
// - AC-23: Accept sends one accept request and the "accepted" mark shows after the run is read again; then Turn into eval case opens the case modal
// - AC-23: Learn and Reply to author are visible, disabled, and a click sends no request
// - NFR-4: rationale and suggestion with HTML render without an <img> element
// - NFR-5: renders under a message provider that throws on a missing key
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { makeDraft } from "@/test/eval-fixtures";
import {
  stubApi,
  renderMa,
  makeColumn,
  makeFinding,
  makeRun,
  makeRunList,
  nav,
  uid,
  XSS,
  type Call,
} from "@/test/multi-agent-fixtures";
import type { MultiAgentRun } from "@devdigest/shared";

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

import { RunResultsView } from "@/app/repos/[repoId]/multi-agent/[runId]/_components/RunResultsView/RunResultsView";

const RUN_ID = uid(900);
const F1 = makeFinding(1, { title: "Null deref", category: "security", confidence: 0.8, rationale: "Because **x**", suggestion: "Do y" });
const run = (over: Partial<MultiAgentRun> = {}, f = F1) =>
  makeRun({
    id: RUN_ID,
    columns: [
      makeColumn(1, { agent_name: "Alpha", score: 90, summary: "Alpha summary", findings: [f] }),
      makeColumn(2, { agent_name: "Beta", score: 55, summary: null, findings: [] }),
    ],
    groups: [],
    ...over,
  });

function api(runs: MultiAgentRun[]): Call[] {
  let reads = 0;
  return stubApi(({ method, path }) => {
    if (method === "GET" && path === `/multi-agent-runs/${RUN_ID}`) return { body: runs[Math.min(reads++, runs.length - 1)] };
    if (path === "/repos/r1/multi-agent-runs") return { body: makeRunList([{ id: RUN_ID }]) };
    if (path === "/repos/r1/pulls") return { body: [] };
    if (method === "POST" && /^\/findings\/.+\/accept$/.test(path)) return { body: { finding: F1 } };
    if (path === `/findings/${F1.id}/eval-case-draft`) return { body: makeDraft() };
    return undefined;
  });
}
const mount = () => renderMa(<RunResultsView repoId="r1" runId={RUN_ID} />);
const posts = (calls: Call[]) => calls.filter((c) => c.method === "POST");

beforeEach(() => {
  nav.set("view=tabs");
  router.replace.mockReset();
  router.replace.mockImplementation((url: string) => nav.set(url.split("?")[1] ?? ""));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TabsView", () => {
  it("AC-22: one tab per agent with its score; the first is selected with its details and finding card", async () => {
    api([run()]);
    mount();
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Alpha90", "Beta55"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    const panel = within(screen.getByRole("tabpanel"));
    expect(panel.getByText("Alpha summary")).toBeInTheDocument();
    expect(panel.getByText("8.2s · $0.05")).toBeInTheDocument();
    expect(panel.getByText("1 finding")).toBeInTheDocument();
    expect(panel.getByText("Null deref")).toBeInTheDocument();
    expect(panel.getByText("security")).toBeInTheDocument(); // the fixture's category
    expect(panel.getByTitle("Model confidence")).toHaveTextContent(/^80% conf$/);
    expect(panel.getByText("x", { selector: "strong" })).toBeInTheDocument(); // rationale through Markdown
    expect(panel.getByText("Do y")).toBeInTheDocument();
    expect(panel.getByText(/Suggested fix/)).toBeInTheDocument();
  });

  it("AC-22: an agent without a summary reads No summary.", async () => {
    api([run()]);
    mount();
    fireEvent.click((await screen.findAllByRole("tab"))[1]!);
    expect(router.replace).toHaveBeenCalledWith(expect.stringContaining("agent=" + uid(502)), { scroll: false });
    await waitFor(() => expect(within(screen.getByRole("tabpanel")).getByText("No summary.")).toBeInTheDocument());
    expect(within(screen.getByRole("tabpanel")).getByText("No findings.")).toBeInTheDocument();
    expect(within(screen.getByRole("tabpanel")).getByText("0 findings")).toBeInTheDocument();
  });

  it("AC-22: Tabs -> Columns -> Tabs shows the same run and sends no POST", async () => {
    const calls = api([run()]);
    mount();
    await screen.findByRole("tablist");
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByText("Add rate limiter")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tabs" }));
    await screen.findByRole("tablist");
    expect(posts(calls)).toHaveLength(0);
    expect(new Set(calls.filter((c) => c.path.startsWith("/multi-agent-runs/")).map((c) => c.path))).toEqual(new Set([`/multi-agent-runs/${RUN_ID}`]));
    expect(router.push).not.toHaveBeenCalled();
  });

  it("AC-22: the arrow keys move between the tabs; the tab list has a name and the panel belongs to the selected tab", async () => {
    const three = run();
    api([{ ...three, agent_count: 3, columns: [...three.columns, makeColumn(3, { agent_name: "Gamma", score: 70, findings: [] })] }]);
    mount();
    expect(await screen.findByRole("tablist", { name: "Agents" })).toBeInTheDocument();
    const tab = (name: RegExp) => screen.getByRole("tab", { name });
    const expectSelected = async (name: RegExp) => {
      await waitFor(() => expect(tab(name)).toHaveAttribute("aria-selected", "true"));
      // the focus follows the selection
      expect(tab(name)).toHaveFocus();
      // only the selected tab is in the Tab order
      expect(screen.getAllByRole("tab").filter((b) => b.tabIndex === 0)).toEqual([tab(name)]);
      // the panel is named by the selected tab, and the tab points at the panel
      const panel = screen.getByRole("tabpanel", { name });
      expect(tab(name)).toHaveAttribute("aria-controls", panel.id);
    };

    tab(/Alpha/).focus();
    await expectSelected(/Alpha/);
    fireEvent.keyDown(tab(/Alpha/), { key: "ArrowRight" });
    await expectSelected(/Beta/);
    fireEvent.keyDown(tab(/Beta/), { key: "ArrowLeft" });
    await expectSelected(/Alpha/);
    // the first tab wraps to the last one, and back
    fireEvent.keyDown(tab(/Alpha/), { key: "ArrowLeft" });
    await expectSelected(/Gamma/);
    fireEvent.keyDown(tab(/Gamma/), { key: "ArrowRight" });
    await expectSelected(/Alpha/);
    // another key selects nothing
    router.replace.mockClear();
    fireEvent.keyDown(tab(/Alpha/), { key: "ArrowDown" });
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("AC-23: Accept -> one request, the accepted mark after the re-read, then Turn into eval case opens the modal", async () => {
    const accepted = makeFinding(1, { ...F1, accepted_at: "2026-12-16T11:00:00.000Z" });
    const calls = api([run(), run({}, accepted)]);
    mount();
    const panel = () => within(screen.getByRole("tabpanel"));
    await screen.findByRole("tabpanel");
    expect(panel().queryByRole("button", { name: "Turn into eval case" })).toBeNull();
    fireEvent.click(panel().getByRole("button", { name: "Accept" }));
    await panel().findByText("accepted");
    expect(posts(calls).map((c) => c.path)).toEqual([`/findings/${F1.id}/accept`]);
    fireEvent.click(panel().getByRole("button", { name: "Turn into eval case" }));
    await waitFor(() => expect(calls.some((c) => c.path === `/findings/${F1.id}/eval-case-draft`)).toBe(true));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument()); // the case modal is open
  });

  it("AC-23: Learn and Reply to author are visible and disabled; a click sends no request", async () => {
    const calls = api([run()]);
    mount();
    await screen.findByRole("tabpanel");
    const learn = screen.getByRole("button", { name: "Learn" });
    const reply = screen.getByRole("button", { name: "Reply to author" });
    expect(learn).toBeDisabled();
    expect(reply).toBeDisabled();
    const before = calls.length;
    fireEvent.click(learn);
    fireEvent.click(reply);
    expect(calls.length).toBe(before);
  });

  it("NFR-4: rationale and suggestion with HTML make no <img>", async () => {
    api([run({}, makeFinding(1, { ...F1, rationale: XSS, suggestion: XSS }))]);
    mount();
    await screen.findByRole("tabpanel");
    // rationale and suggestion are there as literal text, not as markup
    expect(screen.getAllByText(XSS)).toHaveLength(2);
    expect(document.body.querySelector("img")).toBeNull();
    expect(document.body.querySelector("[onerror]")).toBeNull();
  });
});
