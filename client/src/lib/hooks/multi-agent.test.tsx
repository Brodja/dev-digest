// Covers:
// - AC-12 / AC-26 (T2): the multi-agent reads are not repeated after a failure (retry false) and a cached answer is re-read on mount (staleTime 0), even under a client whose defaults say otherwise
// - AC-16 (T2): two launch calls in one tick send one POST with agentIds; a failed launch can be tried again
// - AC-13 (T2): picker rows sorted by name, enabled ticked at the start, the means joined by agent id, toggle / selectAll / clear
// - AC-16: after a launch the PR's active runs, runs, reviews and the run list are stale
// - AC-18 (T2): the run read stops polling when no column is running
// - AC-26: it also stops after a 404 or 422 on a repeated read, though the kept data still has a running column
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { renderHook, waitFor, act, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import {
  stubApi,
  makeColumn,
  makeEstimates,
  makeRun,
  makeRunList,
  agentItem,
  uid,
  errBody,
} from "@/test/multi-agent-fixtures";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

import { useAgentEstimates, useAgentPicker, useLaunchMultiAgent, useMultiAgentRun, useMultiAgentRuns } from "./multi-agent";

// Defaults that would hide a missing retry:false / staleTime:0 in the hooks.
const lenient = () => new QueryClient({ defaultOptions: { queries: { retry: 3, retryDelay: 1, staleTime: 60_000 } } });
const wrapper = (client: QueryClient) =>
  function W({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

beforeEach(() => push.mockReset());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("multi-agent reads", () => {
  const failedOnce = async (hook: () => { isError: boolean }, path: string) => {
    const calls = stubApi(() => ({ status: 500, body: errBody("x", "down") }));
    const { result } = renderHook(hook, { wrapper: wrapper(lenient()) });
    await waitFor(() => expect(result.current.isError).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.filter((c) => c.path === path)).toHaveLength(1);
  };
  it("runs list: a failed read is not repeated", () => failedOnce(() => useMultiAgentRuns("r1"), "/repos/r1/multi-agent-runs"));
  it("estimates: a failed read is not repeated", () => failedOnce(() => useAgentEstimates(), "/multi-agent/estimates"));
  it("run: a failed read is not repeated", () => failedOnce(() => useMultiAgentRun(uid(900)), `/multi-agent-runs/${uid(900)}`));

  it("a cached answer is read again on mount", async () => {
    const client = lenient();
    client.setQueryData(["multi-agent-runs", "r1"], makeRunList([{ id: uid(950) }]));
    const calls = stubApi(() => ({ body: makeRunList([{ id: uid(951) }]) }));
    const { result } = renderHook(() => useMultiAgentRuns("r1"), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.data?.runs[0]?.id).toBe(uid(951)));
    expect(calls).toHaveLength(1);
  });

  it("the run read does not poll when no column is running", async () => {
    const calls = stubApi(() => ({ body: makeRun({ id: uid(900), columns: [makeColumn(1), makeColumn(2, { status: "failed", error: "x", score: null })] }) }));
    const { result } = renderHook(() => useMultiAgentRun(uid(900)), { wrapper: wrapper(lenient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await new Promise((r) => setTimeout(r, 2300));
    expect(calls).toHaveLength(1);
  }, 8000);
});

describe("useMultiAgentRun after the run is gone", () => {
  it.each([404, 422])("a %i on a repeated read ends the polling, though the kept data has a running column", async (status) => {
    const running = makeRun({ id: uid(900), columns: [makeColumn(1, { status: "running", score: null })] });
    let reads = 0;
    const calls = stubApi(() => (reads++ === 0 ? { body: running } : { status, body: errBody("x", "gone") }));
    const client = lenient();
    const { result } = renderHook(() => useMultiAgentRun(uid(900)), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await act(() => client.refetchQueries({ queryKey: ["multi-agent-run"] }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    // the last data is kept, so only the error can stop the reading
    expect(result.current.data?.columns[0]?.status).toBe("running");
    await new Promise((r) => setTimeout(r, 2300));
    // the first read and the failed one; none after it
    expect(calls).toHaveLength(2);
  }, 8000);
});

describe("useAgentPicker", () => {
  it("rows by name, enabled ticked, means joined; toggle, select all, clear", async () => {
    stubApi(({ path }) =>
      path === "/agents"
        ? { body: [agentItem(1, "Zeta"), agentItem(2, "Alpha"), agentItem(3, "Mid", { enabled: false })] }
        : { body: makeEstimates([{ n: 2, ms: 8200, cost: 0.05 }]) },
    );
    const { result } = renderHook(() => useAgentPicker(), { wrapper: wrapper(lenient()) });
    await waitFor(() => expect(result.current.rows).toHaveLength(3));
    await waitFor(() => expect(result.current.rows[0]!.avgDurationMs).toBe(8200));
    expect(result.current.rows.map((r) => [r.name, r.ticked, r.avgDurationMs])).toEqual([
      ["Alpha", true, 8200],
      ["Mid", false, null],
      ["Zeta", true, null],
    ]);
    expect(result.current.tickedIds).toEqual([uid(2), uid(1)]);
    act(() => result.current.toggle(uid(3)));
    expect(result.current.tickedIds).toEqual([uid(2), uid(3), uid(1)]);
    act(() => result.current.clear());
    expect(result.current.tickedIds).toEqual([]);
    act(() => result.current.selectAll());
    expect(result.current.tickedIds).toHaveLength(3);
  });
});

describe("useLaunchMultiAgent", () => {
  const keys = (pr: string) => [["pr-active-runs", pr], ["pr-runs", pr], ["reviews", pr], ["multi-agent-runs", "r1"]];

  it("two calls in one tick send one POST; success navigates and marks the reads stale", async () => {
    const client = lenient();
    for (const k of keys(uid(700))) client.setQueryData(k, []);
    const calls = stubApi(() => ({ body: { pr_id: uid(700), runs: [], reviews: [], multi_agent_run_id: uid(900) } }));
    const { result } = renderHook(() => useLaunchMultiAgent("r1", uid(700)), { wrapper: wrapper(client) });
    act(() => {
      result.current.launch([uid(2), uid(1)]);
      result.current.launch([uid(2), uid(1)]);
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/repos/r1/multi-agent/${uid(900)}`));
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ agentIds: [uid(2), uid(1)] });
    for (const k of keys(uid(700))) expect(client.getQueryState(k)?.isInvalidated, JSON.stringify(k)).toBe(true);
  });

  it("no PR or no agent -> no request; a failed launch can be repeated", async () => {
    let fail = true;
    const calls = stubApi(() =>
      fail ? { status: 500, body: errBody("x", "nope") } : { body: { pr_id: uid(700), runs: [], reviews: [], multi_agent_run_id: uid(900) } },
    );
    const none = renderHook(() => useLaunchMultiAgent("r1", null), { wrapper: wrapper(lenient()) });
    act(() => none.result.current.launch([uid(1)]));
    const { result } = renderHook(() => useLaunchMultiAgent("r1", uid(700)), { wrapper: wrapper(lenient()) });
    act(() => result.current.launch([]));
    expect(calls).toHaveLength(0);
    act(() => result.current.launch([uid(1)]));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    fail = false;
    act(() => result.current.launch([uid(1)]));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(2);
  });
});
