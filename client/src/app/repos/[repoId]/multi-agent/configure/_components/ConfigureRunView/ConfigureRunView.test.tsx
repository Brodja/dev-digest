// Covers:
// - AC-14: the PR select lists "#<number> · <title>"; before a PR is picked "Pick a pull request first" and no "≈" estimate
// - AC-14 / U-3: after the pick (also from ?pr=482) one row per agent with name, description, mean time and cost, ticked as in AC-13
// - AC-14: the estimate is the largest mean time and the sum of the mean costs of the ticked agents; "—" when a ticked agent has no mean
// - AC-14: the link reads "Select all" with an agent unticked and "Clear" with all ticked; one click on a card or its checkbox is one toggle
// - AC-14: changing the PR keeps the ticks
// - AC-15: no PR, or a PR and no tick -> the button is disabled and sends no POST; a PR and one tick -> enabled
// - AC-16: a double click sends one POST with agentIds in list order, then opens the run's page
// - AC-21: Configure run is opened with ?pr=<number> and that PR is picked
// - AC-26: a failed PR list -> error and Retry; failed averages -> "—" with the pickers working; a failed launch -> error, same ticks
// - NFR-4: PR title, agent name, description and the launch error with HTML render as text
// - NFR-5: renders under a message provider that throws on a missing key
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import {
  stubApi,
  renderMa,
  makeEstimates,
  makePr,
  agentItem,
  uid,
  errBody,
  XSS,
  type Call,
} from "@/test/multi-agent-fixtures";

const nav = vi.hoisted(() => {
  const state = { search: "", listeners: new Set<() => void>() };
  return {
    state,
    set(q: string) {
      state.search = q;
      state.listeners.forEach((l) => l());
    },
  };
});
const push = vi.hoisted(() => vi.fn());
const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async () => {
  const React = await import("react");
  return {
    useRouter: () => ({ push, replace }),
    useSearchParams: () => {
      const s = React.useSyncExternalStore(
        (cb) => {
          nav.state.listeners.add(cb);
          return () => nav.state.listeners.delete(cb);
        },
        () => nav.state.search,
        () => nav.state.search,
      );
      return React.useMemo(() => new URLSearchParams(s), [s]);
    },
  };
});
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/repo-not-found", () => ({ RepoNotFound: () => <div>repo-not-found</div> }));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: { id: "r1", full_name: "acme/web" } }),
  useRepoNotFound: () => false,
}));

import { ConfigureRunView } from "./ConfigureRunView";

const PULLS = [makePr(481, "Older PR", { id: uid(781) }), makePr(482, "Add rate limiter", { id: uid(782) })];
const AGENTS = [
  agentItem(1, "Zeta", { description: "zeta desc" }),
  agentItem(2, "Alpha", { description: "alpha desc" }),
  agentItem(3, "Mid", { enabled: false, description: "mid desc" }),
];
const ESTIMATES = makeEstimates([
  { n: 2, ms: 8200, cost: 0.06 },
  { n: 1, ms: 7400, cost: 0.05 },
]);

interface Opts {
  pulls?: unknown;
  pullsStatus?: number;
  estimates?: { status?: number; body: unknown };
  agents?: unknown;
  launch?: () => { status?: number; body?: unknown; pending?: boolean };
}
function api(o: Opts = {}): Call[] {
  return stubApi(({ method, path }) => {
    if (path === "/repos/r1/pulls") return { status: o.pullsStatus, body: o.pulls ?? PULLS };
    if (path === "/agents") return { body: o.agents ?? AGENTS };
    if (path === "/multi-agent/estimates") return o.estimates ?? { body: ESTIMATES };
    if (method === "POST" && path === `/pulls/${uid(782)}/review`)
      return (o.launch ?? (() => ({ body: { pr_id: uid(782), runs: [], reviews: [], multi_agent_run_id: uid(900) } })))();
    return undefined;
  });
}

const runBtn = (n: number) => screen.getByRole("button", { name: `Run multi-agent review (${n})` });
const tick = (name: string) => screen.getByRole("checkbox", { name });
const mount = () => renderMa(<ConfigureRunView repoId="r1" />);

beforeEach(() => {
  push.mockReset();
  replace.mockReset();
  nav.set("");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ConfigureRunView", () => {
  it("AC-14: before a PR is picked: options, empty step 2, no estimate, disabled button", async () => {
    const calls = api();
    mount();
    const select = await screen.findByRole("combobox", { name: "Pull request" });
    await screen.findByRole("option", { name: "#482 · Add rate limiter" });
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Select a pull request…",
      "#482 · Add rate limiter",
      "#481 · Older PR",
    ]);
    expect(screen.getByText("Pick a pull request first")).toBeInTheDocument();
    expect(screen.queryByText(/≈/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(runBtn(2)).toBeDisabled(); // AC-15: Configure run with no PR
    fireEvent.click(runBtn(2));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("AC-14 / AC-21: ?pr=482 opens with the PR picked: rows, means, default ticks, estimate", async () => {
    nav.set("pr=482");
    api();
    mount();
    await screen.findByRole("checkbox", { name: "Alpha" });
    await screen.findByText("≈ 8.2s · $0.11 · parallel");
    expect(screen.getByRole("combobox", { name: "Pull request" })).toHaveValue("482");
    expect(screen.queryByText("Pick a pull request first")).toBeNull();
    expect(screen.getAllByRole("checkbox").map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-checked")])).toEqual([
      ["Alpha", "true"],
      ["Mid", "false"],
      ["Zeta", "true"],
    ]);
    expect(screen.getByText("alpha desc")).toBeInTheDocument();
    expect(screen.getByText("8.2s · $0.06")).toBeInTheDocument();
    expect(screen.getByText("disabled")).toBeInTheDocument();
    expect(screen.getByText("— · —")).toBeInTheDocument(); // Mid has no mean
  });

  it("AC-14: a ticked agent without a mean makes both totals a dash", async () => {
    nav.set("pr=482");
    api();
    mount();
    await screen.findByText("≈ 8.2s · $0.11 · parallel");
    fireEvent.click(tick("Mid")); // a third ticked agent without history
    expect(screen.getByText("≈ — · — · parallel")).toBeInTheDocument();
    fireEvent.click(tick("Mid")); // unticked again -> the first text
    expect(screen.getByText("≈ 8.2s · $0.11 · parallel")).toBeInTheDocument();
    fireEvent.click(tick("Zeta"));
    expect(screen.getByText("≈ 8.2s · $0.06 · parallel")).toBeInTheDocument();
  });

  it("AC-14: the link reads Select all / Clear; one click on a card or its checkbox is one toggle", async () => {
    nav.set("pr=482");
    api();
    mount();
    await screen.findByRole("checkbox", { name: "Alpha" });
    fireEvent.click(screen.getByRole("button", { name: "Select all" })); // Mid is unticked
    expect(screen.getAllByRole("checkbox").every((b) => b.getAttribute("aria-checked") === "true")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getAllByRole("checkbox").every((b) => b.getAttribute("aria-checked") === "false")).toBe(true);

    fireEvent.click(tick("Alpha"));
    expect(tick("Alpha")).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByText("alpha desc")); // the card
    expect(tick("Alpha")).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByText("alpha desc"));
    expect(tick("Alpha")).toHaveAttribute("aria-checked", "true");
  });

  it("AC-14: picking another PR keeps the ticks", async () => {
    nav.set("pr=482");
    api();
    mount();
    await screen.findByRole("checkbox", { name: "Alpha" });
    fireEvent.click(tick("Alpha"));
    fireEvent.change(screen.getByRole("combobox", { name: "Pull request" }), { target: { value: "481" } });
    expect(replace).toHaveBeenCalledWith("/repos/r1/multi-agent/configure?pr=481", { scroll: false });
    nav.set("pr=481");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Pull request" })).toHaveValue("481"));
    expect(tick("Alpha")).toHaveAttribute("aria-checked", "false");
    expect(tick("Zeta")).toHaveAttribute("aria-checked", "true");
  });

  it("AC-15: a PR and no tick -> disabled, no POST; one tick -> enabled", async () => {
    nav.set("pr=482");
    const calls = api();
    mount();
    await screen.findByRole("checkbox", { name: "Alpha" });
    fireEvent.click(screen.getByRole("button", { name: "Select all" })); // Mid is unticked
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(runBtn(0)).toBeDisabled();
    fireEvent.click(runBtn(0));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(tick("Alpha"));
    expect(runBtn(1)).toBeEnabled();
  });

  it("AC-16: a double click sends one POST with agentIds in list order and opens the run", async () => {
    nav.set("pr=482");
    const calls = api();
    mount();
    await screen.findByRole("checkbox", { name: "Alpha" });
    fireEvent.click(runBtn(2));
    fireEvent.click(runBtn(2));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/repos/r1/multi-agent/${uid(900)}`));
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({ agentIds: [uid(2), uid(1)] });
  });

  it("AC-26: a failed launch shows the error on the same screen with the same ticks", async () => {
    nav.set("pr=482");
    api({ launch: () => ({ status: 500, body: errBody("boom", `launch ${XSS}`) }) });
    mount();
    await screen.findByRole("checkbox", { name: "Alpha" });
    fireEvent.click(tick("Zeta"));
    fireEvent.click(runBtn(1));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(`launch ${XSS}`);
    expect(alert.querySelector("img")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(tick("Alpha")).toHaveAttribute("aria-checked", "true");
    expect(tick("Zeta")).toHaveAttribute("aria-checked", "false");
  });

  it("AC-26: failed averages -> — in their place, the pickers still work", async () => {
    nav.set("pr=482");
    api({ estimates: { status: 500, body: errBody("x", "no stats") } });
    mount();
    await screen.findByRole("checkbox", { name: "Alpha" });
    await screen.findByText("≈ — · — · parallel");
    fireEvent.click(tick("Alpha"));
    expect(tick("Alpha")).toHaveAttribute("aria-checked", "false");
    expect(runBtn(1)).toBeEnabled();
  });

  it("AC-26: a failed PR list -> error and Retry repeats the request", async () => {
    let fail = true;
    const calls = stubApi(({ path }) => {
      if (path === "/repos/r1/pulls") return fail ? { status: 500, body: errBody("x", "gh down") } : { body: PULLS };
      if (path === "/agents") return { body: AGENTS };
      return { body: ESTIMATES };
    });
    mount();
    const retry = await screen.findByRole("button", { name: /retry/i });
    expect(screen.getByText("Couldn't load the pull requests")).toBeInTheDocument();
    const before = calls.filter((c) => c.path === "/repos/r1/pulls").length;
    fail = false;
    fireEvent.click(retry);
    await screen.findByRole("option", { name: "#482 · Add rate limiter" });
    expect(calls.filter((c) => c.path === "/repos/r1/pulls").length).toBe(before + 1);
  });

  it("AC-26: failed agents -> error and Retry repeats the request", async () => {
    nav.set("pr=482");
    let ok = false;
    const calls = stubApi(({ path }) => {
      if (path === "/repos/r1/pulls") return { body: PULLS };
      if (path === "/agents") return ok ? { body: AGENTS } : { status: 500, body: errBody("x", "agents down") };
      return { body: ESTIMATES };
    });
    mount();
    const retry = await screen.findByRole("button", { name: /retry/i });
    expect(screen.getByText("Couldn't load the agents")).toBeInTheDocument();
    ok = true;
    fireEvent.click(retry);
    await screen.findByRole("checkbox", { name: "Alpha" });
    expect(calls.filter((c) => c.path === "/agents")).toHaveLength(2);
  });

  it("NFR-4: PR title, agent name and description with HTML render as text", async () => {
    nav.set("pr=482");
    api({
      pulls: [makePr(482, XSS, { id: uid(782) })],
      agents: [agentItem(1, XSS, { description: XSS })],
    });
    const { container } = mount();
    await screen.findAllByText(XSS);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("option", { name: `#482 · ${XSS}` })).toBeInTheDocument();
  });
});
