// Covers:
// - AC-13: the menu shows "Pick agents to run", one row per agent by name with its mean time, "disabled" tag, enabled ones ticked
// - AC-13: "Clear" while something is ticked, "Select all" when nothing is; closing and opening restores the default ticks
// - AC-13 / EC-18: the Configure agents link and the merged warning; no request before the click except agents and averages
// - AC-15: no tick -> the run button is disabled and a click sends no POST; one tick -> enabled
// - AC-16 / EC-17: two clicks in one tick send one POST with agentIds in list order; the menu closed meanwhile still navigates
// - AC-16: after the launch the PR's active runs, runs, reviews and the run list are stale
// - AC-26: a failed launch keeps the menu open with the same ticks and shows the error; a menu closed meanwhile opens again
// - NFR-4: an agent name and a launch error with HTML render as text
// - NFR-5: renders under a message provider that throws on a missing key
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import {
  stubApi,
  newClient,
  renderMa,
  makeEstimates,
  agentItem,
  uid,
  errBody,
  XSS,
  type Call,
} from "@/test/multi-agent-fixtures";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
}));

import { RunReviewDropdown } from "./RunReviewDropdown";

const AGENTS = [
  agentItem(1, "Zeta"),
  agentItem(2, "Alpha"),
  agentItem(3, "Mid", { enabled: false }),
];
const ESTIMATES = makeEstimates([
  { n: 2, ms: 8200, cost: 0.05 },
  { n: 1, ms: 12000, cost: 0.1 },
]);

function api(launch?: () => { status?: number; body?: unknown; pending?: boolean }): Call[] {
  return stubApi(({ method, path }) => {
    if (method === "GET" && path === "/agents") return { body: AGENTS };
    if (method === "GET" && path === "/multi-agent/estimates") return { body: ESTIMATES };
    if (method === "POST" && path === `/pulls/${uid(700)}/review`)
      return (launch ?? (() => ({ body: { pr_id: uid(700), runs: [], reviews: [], multi_agent_run_id: uid(900) } })))();
    return undefined;
  });
}

async function openMenu(props: Partial<React.ComponentProps<typeof RunReviewDropdown>> = {}, client = newClient()) {
  const view = renderMa(<RunReviewDropdown repoId="r1" prId={uid(700)} {...props} />, client);
  fireEvent.click(screen.getByRole("button", { name: /run review/i }));
  await screen.findByRole("checkbox", { name: "Alpha" });
  return view;
}

const runBtn = (n: number) => screen.getByRole("button", { name: `Run multi-agent review (${n})` });

beforeEach(() => push.mockReset());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RunReviewDropdown picker", () => {
  it("AC-13: heading, rows by name with mean time, disabled tag, default ticks, Clear link", async () => {
    const calls = api();
    renderMa(<RunReviewDropdown repoId="r1" prId={uid(700)} warnMerged />);
    expect(calls).toHaveLength(0); // nothing is read before the click
    fireEvent.click(screen.getByRole("button", { name: /run review/i }));
    await screen.findByRole("checkbox", { name: "Alpha" });
    await screen.findByText("8.2s");

    expect(screen.getByText("Pick agents to run")).toBeInTheDocument();
    const boxes = screen.getAllByRole("checkbox").map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-checked")]);
    expect(boxes).toEqual([
      ["Alpha", "true"],
      ["Mid", "false"],
      ["Zeta", "true"],
    ]);
    expect(screen.getByText("disabled")).toBeInTheDocument();
    expect(screen.getByText("12.0s")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
    expect(runBtn(2)).toBeEnabled();
    expect(screen.getByRole("link", { name: /configure agents/i })).toBeInTheDocument();
    expect(screen.getByText("Already merged — review is informational")).toBeInTheDocument();
    // an agent without history shows "—" in place of its mean (only Mid has none)
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Mid" }).closest("label")).toHaveTextContent("—");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    expect(calls.map((c) => c.path).sort()).toEqual(["/agents", "/multi-agent/estimates"]);
  });

  it("AC-13: nothing ticked -> Select all; closing and opening restores the default ticks", async () => {
    api();
    await openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("button", { name: "Select all" })).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox").every((b) => b.getAttribute("aria-checked") === "false")).toBe(true);

    fireEvent.click(screen.getByRole("checkbox", { name: "Mid" }));
    fireEvent.click(screen.getByRole("button", { name: /run review/i })); // close
    expect(screen.queryByRole("checkbox", { name: "Alpha" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /run review/i })); // open
    await screen.findByRole("checkbox", { name: "Alpha" });
    expect(screen.getByRole("checkbox", { name: "Alpha" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: "Mid" })).toHaveAttribute("aria-checked", "false");
    expect(runBtn(2)).toBeEnabled();
  });

  it("AC-15: no tick -> disabled, no POST; one tick -> enabled", async () => {
    const calls = api();
    await openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    const b = runBtn(0);
    expect(b).toBeDisabled();
    fireEvent.click(b);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Alpha" }));
    expect(runBtn(1)).toBeEnabled();
  });

  it("AC-16: a double click sends one POST with agentIds in list order, then navigates", async () => {
    const calls = api();
    await openMenu();
    const b = runBtn(2);
    fireEvent.click(b);
    fireEvent.click(b);
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/repos/r1/multi-agent/${uid(900)}`));
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({ agentIds: [uid(2), uid(1)] });
  });

  it("AC-16: the run button stays disabled until the answer", async () => {
    const calls = stubApi(({ method, path }) => {
      if (path === "/agents") return { body: AGENTS };
      if (path === "/multi-agent/estimates") return { body: ESTIMATES };
      if (method === "POST") return { pending: true };
      return undefined;
    });
    await openMenu();
    fireEvent.click(runBtn(2));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(runBtn(2)).toBeDisabled();
    expect(push).not.toHaveBeenCalled();
  });

  it("AC-16: a finished launch navigates after the menu was closed and marks the reads stale", async () => {
    const client = newClient();
    const keys = [["pr-active-runs", uid(700)], ["pr-runs", uid(700)], ["reviews", uid(700)], ["multi-agent-runs", "r1"]];
    for (const key of keys) client.setQueryData(key, []);
    let reply!: (r: Response) => void;
    const d = new Promise<Response>((r) => (reply = r));
    const orig = stubApi(({ path }) => {
      if (path === "/agents") return { body: AGENTS };
      if (path === "/multi-agent/estimates") return { body: ESTIMATES };
      return undefined;
    });
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal("fetch", (u: string, i?: RequestInit) => (i?.method === "POST" ? d : base(u, i)));
    void orig;
    await openMenu({}, client);
    fireEvent.click(runBtn(2));
    fireEvent.click(screen.getAllByRole("button", { name: /running|run review/i })[0]!); // close
    reply(new Response(JSON.stringify({ pr_id: uid(700), runs: [], reviews: [], multi_agent_run_id: uid(901) }), { status: 200 }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/repos/r1/multi-agent/${uid(901)}`));
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
  });

  it("AC-26: a failed launch keeps the menu open with the same ticks and shows the error", async () => {
    const calls = api(() => ({ status: 500, body: errBody("boom", `bad ${XSS}`) }));
    await openMenu();
    fireEvent.click(screen.getByRole("checkbox", { name: "Zeta" })); // untick Zeta
    fireEvent.click(runBtn(1));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(`bad ${XSS}`); // NFR-4: literal text
    expect(alert.querySelector("img")).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Alpha" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: "Zeta" })).toHaveAttribute("aria-checked", "false");
    expect(push).not.toHaveBeenCalled();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    await waitFor(() => expect(runBtn(1)).toBeEnabled()); // the user can try again
  });

  it("AC-26: the menu closed during the request, then a 500 -> it opens again with the error and the same ticks", async () => {
    api();
    let reply!: (r: Response) => void;
    const held = new Promise<Response>((r) => (reply = r));
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal("fetch", (u: string, i?: RequestInit) => (i?.method === "POST" ? held : base(u, i)));
    await openMenu();
    fireEvent.click(screen.getByRole("checkbox", { name: "Zeta" })); // untick an enabled agent
    fireEvent.click(screen.getByRole("checkbox", { name: "Mid" })); // tick a disabled one
    fireEvent.click(runBtn(2));
    fireEvent.mouseDown(document.body); // close by a click outside
    // the menu is gone while the launch is still held
    expect(screen.queryByRole("checkbox", { name: "Alpha" })).toBeNull();

    reply(new Response(JSON.stringify(errBody("boom", "launch is down")), { status: 500 }));
    // the failure brings the menu back with the error in it
    expect(await screen.findByRole("alert")).toHaveTextContent("launch is down");
    // the ticks are those of the failed launch, not the default ones
    const ticks = async (name: string) => (await screen.findByRole("checkbox", { name })).getAttribute("aria-checked");
    expect([await ticks("Alpha"), await ticks("Mid"), await ticks("Zeta")]).toEqual(["true", "true", "false"]);
    // the user can try again, and nothing was opened
    expect(runBtn(2)).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
  });

  it("NFR-4: an agent name with HTML is text", async () => {
    stubApi(({ path }) =>
      path === "/agents" ? { body: [agentItem(1, XSS)] } : path === "/multi-agent/estimates" ? { body: ESTIMATES } : undefined,
    );
    const { container } = renderMa(<RunReviewDropdown repoId="r1" prId={uid(700)} />);
    fireEvent.click(screen.getByRole("button", { name: /run review/i }));
    await screen.findByText(XSS);
    expect(container.querySelector("img")).toBeNull();
    expect(document.body.querySelector("img")).toBeNull();
  });

  it("AC-26: failed averages -> — in their place, the picker still works", async () => {
    stubApi(({ path }) =>
      path === "/agents" ? { body: AGENTS } : { status: 500, body: errBody("x", "no stats") },
    );
    renderMa(<RunReviewDropdown repoId="r1" prId={uid(700)} />);
    fireEvent.click(screen.getByRole("button", { name: /run review/i }));
    await screen.findByRole("checkbox", { name: "Alpha" });
    await waitFor(() => expect(screen.getAllByText("—")).toHaveLength(3));
    fireEvent.click(screen.getByRole("checkbox", { name: "Alpha" }));
    expect(runBtn(1)).toBeEnabled();
  });

  it("AC-26: failed agents -> error and Retry", async () => {
    let ok = false;
    stubApi(({ path }) =>
      path === "/agents" ? (ok ? { body: AGENTS } : { status: 500, body: errBody("x", "agents down") }) : { body: ESTIMATES },
    );
    renderMa(<RunReviewDropdown repoId="r1" prId={uid(700)} />);
    fireEvent.click(screen.getByRole("button", { name: /run review/i }));
    const retry = await screen.findByRole("button", { name: /retry/i });
    ok = true;
    fireEvent.click(retry);
    await screen.findByRole("checkbox", { name: "Alpha" });
  });
});
