// Covers:
// - AC-27: the page shows the rows newest first as the API sends them, with the title, and no filters
// - AC-27: an empty list -> "No CI runs yet"
// - AC-28: the stored rows are visible while the first refresh is pending; Refresh is disabled until the answer
// - AC-28: the refresh runs when the page opens (one POST, also under React.StrictMode) and once more per click
// - AC-28: `errors` with a repository -> its name and reason above the table, the rows still shown; the lines stay during the next refresh
// - AC-28: a failed refresh request -> its message, the rows stay
// - AC-28: a `running` row -> a refresh after 30 s, again 30 s after a failed one; no more when the last running row is gone and on unmount
// - AC-28: no `running` row -> no timed refresh
// - AC-28: a first failed read -> error and Retry; a failed repeated read keeps the rows
// - NFR-5 / U-5: an agent name and a refresh error text with `<img onerror>` stay literal
// - NFR-6: renders under a provider that throws on a missing key
import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor, act, within } from "@testing-library/react";
import { renderCi, stubCi, makeRunList, errBody, hold, calls_, newClient, XSS, type Call } from "@/test/ci-fixtures";

vi.mock("next/navigation", () => ({ usePathname: () => "/ci-runs", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/lib/repo-context", () => ({ useActiveRepo: () => ({ repoId: null }) }));

import { CiRunsView } from "./CiRunsView";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const posts = (calls: Call[]) => calls_(calls, "POST", "/ci-runs/refresh");
const STORED = makeRunList([
  { agent: "Newest", pr_number: 30 },
  { agent: "Middle", pr_number: 20 },
  { agent: "Oldest", pr_number: 10 },
]);

describe("CiRunsView", () => {
  it("AC-27 / AC-28: stored rows show while the refresh is pending, newest first; Refresh is disabled", async () => {
    const calls = stubCi(({ method, path }) =>
      path === "/ci-runs" && method === "GET" ? { body: STORED } : path === "/ci-runs/refresh" ? { pending: true } : undefined,
    );
    renderCi(<CiRunsView />);
    await screen.findByText("Newest");
    expect(screen.getByRole("heading", { name: "CI Runs" })).toBeInTheDocument();
    const order = screen.getAllByRole("row").slice(1).map((r) => within(r).getByText(/^(Newest|Middle|Oldest)$/).textContent);
    expect(order).toEqual(["Newest", "Middle", "Oldest"]);
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("AC-27: no rows -> the empty text", async () => {
    stubCi(({ path }) => (path === "/ci-runs" ? { body: makeRunList([]) } : path === "/ci-runs/refresh" ? { body: makeRunList([]) } : undefined));
    renderCi(<CiRunsView />);
    expect(await screen.findByText("No CI runs yet")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("AC-28: one POST on opening under StrictMode, one more per click; errors keep the rows, plain text, and stay during the next refresh", async () => {
    const second = hold();
    let n = 0;
    const calls = stubCi(({ method, path }) => {
      if (path === "/ci-runs" && method === "GET") return { body: STORED };
      if (path === "/ci-runs/refresh") {
        n += 1;
        if (n === 1) return { body: makeRunList([{ agent: XSS }], [{ repo: "acme/web", code: "github_unavailable", message: `rate limit ${XSS}` }]) };
        return second.promise;
      }
      return undefined;
    });
    const { container } = renderCi(<CiRunsView />, newClient(), { strict: true });
    const line = await screen.findByText(`acme/web — rate limit ${XSS}`);
    expect(posts(calls)).toHaveLength(1);
    expect(container.querySelector("img")).toBeNull();
    expect(line.closest("[role=alert]")).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText(XSS)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(posts(calls)).toHaveLength(2));
    // the last outcome stays while the next refresh runs
    expect(screen.getByText(`acme/web — rate limit ${XSS}`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
    await act(async () => second.release({ body: makeRunList([{ agent: "After" }]) }));
    await screen.findByText("After");
    expect(screen.queryByText(/rate limit/)).not.toBeInTheDocument();
  });

  it("AC-28: a failed refresh request shows its message and keeps the rows", async () => {
    stubCi(({ method, path }) =>
      path === "/ci-runs" && method === "GET"
        ? { body: STORED }
        : path === "/ci-runs/refresh"
          ? { status: 502, body: errBody("github_unavailable", "GitHub is down") }
          : undefined,
    );
    renderCi(<CiRunsView />);
    expect(await screen.findByText(/Couldn't refresh from GitHub: GitHub is down/)).toBeInTheDocument();
    expect(screen.getByText("Newest")).toBeInTheDocument();
  });

  it("AC-28: a first failed read shows the error and Retry reads again; a failed repeated read keeps the rows", async () => {
    let fail = true;
    const calls = stubCi(({ method, path }) => {
      if (path === "/ci-runs" && method === "GET")
        return fail ? { status: 500, body: errBody("boom", "read failed") } : { body: STORED };
      if (path === "/ci-runs/refresh") return { status: 500, body: errBody("boom", "nope") };
      return undefined;
    });
    const client = newClient();
    renderCi(<CiRunsView />, client);
    expect(await screen.findByText("Couldn't load the CI runs")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Newest");
    expect(calls_(calls, "GET", "/ci-runs")).toHaveLength(2);
    fail = true;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["ci-runs", "all"] });
    });
    expect(screen.getByText("Newest")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load the CI runs")).not.toBeInTheDocument();
  });
});

describe("CiRunsView timer", () => {
  const running = makeRunList([{ agent: "Busy", status: "running", verdict: null }]);
  const idle = makeRunList([{ agent: "Busy" }]);

  it("AC-28: refreshes every 30 s while a row runs, also after a failed refresh, and stops when none runs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const answers = [{ body: running }, { status: 500, body: errBody("x", "down") }, { body: running }, { body: idle }];
    let i = 0;
    const calls = stubCi(({ method, path }) => {
      if (path === "/ci-runs" && method === "GET") return { body: running };
      if (path === "/ci-runs/refresh") return answers[Math.min(i++, answers.length - 1)];
      return undefined;
    });
    renderCi(<CiRunsView />);
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    await screen.findByText("Refresh");
    const tick = async () => {
      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
    };
    await tick();
    await waitFor(() => expect(posts(calls)).toHaveLength(2)); // after the first, a failed answer follows
    await screen.findByText(/Couldn't refresh from GitHub: down/);
    await tick();
    await waitFor(() => expect(posts(calls)).toHaveLength(3));
    await tick();
    await waitFor(() => expect(posts(calls)).toHaveLength(4)); // answer: nothing runs
    await screen.findByText("Refresh");
    await tick();
    await tick();
    expect(posts(calls)).toHaveLength(4);
  });

  it("AC-28: no running row -> no timed refresh; unmount ends the timer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = stubCi(({ method, path }) =>
      path === "/ci-runs" && method === "GET" ? { body: idle } : path === "/ci-runs/refresh" ? { body: idle } : undefined,
    );
    const first = renderCi(<CiRunsView />);
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    await screen.findByText("Refresh");
    await act(async () => {
      vi.advanceTimersByTime(90_000);
    });
    expect(posts(calls)).toHaveLength(1);
    first.unmount();

    const calls2 = stubCi(({ method, path }) =>
      path === "/ci-runs" && method === "GET" ? { body: running } : path === "/ci-runs/refresh" ? { body: running } : undefined,
    );
    const second = renderCi(<CiRunsView />);
    await waitFor(() => expect(posts(calls2)).toHaveLength(1));
    await screen.findByText("Refresh");
    second.unmount();
    await act(async () => {
      vi.advanceTimersByTime(90_000);
    });
    expect(posts(calls2)).toHaveLength(1);
  });
});
