// Covers:
// - AC-12: a run list with 2 runs -> the newest one opens (router.replace to its page)
// - AC-12: an empty run list -> Configure run opens
// - AC-12: an already cached list is not used before the fresh one arrives
// - AC-26: a failed list shows the error and Retry, and Retry repeats the request
// - NFR-5: renders under a message provider that throws on a missing key
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { stubApi, newClient, renderMa, makeRunList, uid, errBody } from "@/test/multi-agent-fixtures";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/repo-not-found", () => ({ RepoNotFound: () => <div>repo-not-found</div> }));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: { id: "r1", full_name: "acme/web" } }),
  useRepoNotFound: () => false,
}));

import { LatestRunView } from "./LatestRunView";

beforeEach(() => replace.mockReset());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("LatestRunView", () => {
  it("AC-12: opens the newest run of two", async () => {
    stubApi(({ path }) => (path === "/repos/r1/multi-agent-runs" ? { body: makeRunList([{}, {}]) } : undefined));
    renderMa(<LatestRunView repoId="r1" />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/repos/r1/multi-agent/${uid(900)}`));
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("AC-12: an empty list opens Configure run", async () => {
    stubApi(() => ({ body: makeRunList([]) }));
    renderMa(<LatestRunView repoId="r1" />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/repos/r1/multi-agent/configure"));
  });

  it("AC-12: a cached list is not used before the fresh one arrives", async () => {
    const client = newClient();
    client.setQueryData(["multi-agent-runs", "r1"], makeRunList([{ id: uid(950) }]));
    stubApi(() => ({ body: makeRunList([{ id: uid(951) }]) }));
    renderMa(<LatestRunView repoId="r1" />, client);
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(replace.mock.calls.map((c) => c[0])).toEqual([`/repos/r1/multi-agent/${uid(951)}`]);
  });

  it("AC-26: a failed list shows the error and Retry repeats the request", async () => {
    let fail = true;
    const calls = stubApi(() =>
      fail ? { status: 500, body: errBody("boom", "list exploded") } : { body: makeRunList([{}]) },
    );
    renderMa(<LatestRunView repoId="r1" />);
    const retry = await screen.findByRole("button", { name: /retry/i });
    expect(screen.getByText("list exploded")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    fail = false;
    fireEvent.click(retry);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/repos/r1/multi-agent/${uid(900)}`));
    expect(calls.length).toBe(2);
  });
});
