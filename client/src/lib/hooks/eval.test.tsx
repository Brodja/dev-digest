// Covers:
// - C-1..C-5, C-8..C-10: the fixtures every eval UI test uses parse with the client contract
// - C-5: useEvalCaseDraft sends exactly one GET /findings/:id/eval-case-draft
// - C-6: useCreateEvalCase POSTs source_finding_id, name, expected_output to /agents/:id/eval-cases
// - C-7: useUpdateEvalCase PUTs name and expected_output to /eval-cases/:id
// - C-16: useDeleteEvalCase sends DELETE /eval-cases/:id and parses { ok: true }
// - C-4/C-9/C-10: list, runs and run-detail hooks use their GET paths
// - C-17: a 409 envelope reaches the caller as ApiError.code
import { describe, it, expect, afterEach, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { EvalOkResult } from "@/vendor/shared/contracts/eval";
import { ApiError } from "@/lib/api";
import {
  makeCase,
  makeDraft,
  makeRun,
  makeDetail,
  stubApi,
  errBody,
  queryWrapper,
  uid,
} from "@/test/eval-fixtures";
import {
  useEvalCaseDraft,
  useCreateEvalCase,
  useUpdateEvalCase,
  useDeleteEvalCase,
  useEvalCases,
  useEvalRuns,
  useEvalRunDetails,
} from "./eval";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("eval hooks", () => {
  it("fixtures parse with the contract (C-1, C-5, C-8, C-10)", () => {
    expect(makeCase().owner_kind).toBe("agent");
    expect(makeDraft().existing_cases).toEqual([]);
    expect(makeRun().status).toBe("done");
    expect(makeDetail().results).toEqual([]);
  });

  it("draft: one GET of the finding's draft path (C-5)", async () => {
    const calls = stubApi(() => ({ body: makeDraft() }));
    const { result } = renderHook(() => useEvalCaseDraft("f-1"), { wrapper: queryWrapper() });
    await waitFor(() => expect(result.current.data?.name).toBe("draft name"));
    expect(calls).toEqual([{ method: "GET", path: "/findings/f-1/eval-case-draft", body: undefined }]);
  });

  it("create: POST with source_finding_id, name, expected_output only (C-6)", async () => {
    const calls = stubApi(() => ({ status: 201, body: makeCase() }));
    const { result } = renderHook(() => useCreateEvalCase(), { wrapper: queryWrapper() });
    const body = {
      source_finding_id: uid(200),
      name: "n",
      expected_output: [{ file: "src/a.ts", start_line: 11, end_line: 12 }],
    };
    await act(async () => {
      await result.current.mutateAsync({ agentId: uid(1), body });
    });
    expect(calls[0]).toEqual({ method: "POST", path: `/agents/${uid(1)}/eval-cases`, body });
  });

  it("update: PUT with name and expected_output (C-7)", async () => {
    const calls = stubApi(() => ({ body: makeCase() }));
    const { result } = renderHook(() => useUpdateEvalCase(), { wrapper: queryWrapper() });
    const body = { name: "new", expected_output: [{ file: "src/a.ts", start_line: 11 }] };
    await act(async () => {
      await result.current.mutateAsync({ id: uid(100), agentId: uid(1), body });
    });
    expect(calls[0]).toEqual({ method: "PUT", path: `/eval-cases/${uid(100)}`, body });
  });

  it("delete: DELETE parses { ok: true } (C-16)", async () => {
    const calls = stubApi(() => ({ body: { ok: true } }));
    const { result } = renderHook(() => useDeleteEvalCase(), { wrapper: queryWrapper() });
    let res: unknown;
    await act(async () => {
      res = await result.current.mutateAsync({ id: uid(100), agentId: uid(1) });
    });
    expect(calls[0]).toMatchObject({ method: "DELETE", path: `/eval-cases/${uid(100)}` });
    expect(EvalOkResult.parse(res)).toEqual({ ok: true });
  });

  it("reads: cases, runs and run details use their GET paths (C-4, C-9, C-10)", async () => {
    const calls = stubApi(({ path }) => {
      if (path.endsWith("/eval-cases")) return { body: { agent_id: uid(1), dataset_version: 2, cases: [makeCase()] } };
      if (path.endsWith("/eval-runs")) return { body: { agent_id: uid(1), runs: [makeRun()] } };
      return { body: makeDetail() };
    });
    const w = queryWrapper();
    const cases = renderHook(() => useEvalCases(uid(1)), { wrapper: w });
    const runs = renderHook(() => useEvalRuns(uid(1)), { wrapper: w });
    const det = renderHook(() => useEvalRunDetails([uid(400)]), { wrapper: w });
    await waitFor(() => expect(cases.result.current.data?.dataset_version).toBe(2));
    await waitFor(() => expect(runs.result.current.data?.runs).toHaveLength(1));
    await waitFor(() => expect(det.result.current[0]?.data?.system_prompt).toBe("You are a reviewer."));
    expect(calls.map((c) => `${c.method} ${c.path}`).sort()).toEqual(
      [`GET /agents/${uid(1)}/eval-cases`, `GET /agents/${uid(1)}/eval-runs`, `GET /eval-runs/${uid(400)}`].sort(),
    );
  });

  it("a 409 envelope reaches the caller as ApiError.code (C-17)", async () => {
    stubApi(() => ({ status: 409, body: errBody("eval_case_name_taken", "taken") }));
    const { result } = renderHook(() => useCreateEvalCase(), { wrapper: queryWrapper() });
    let err: unknown;
    await act(async () => {
      err = await result.current
        .mutateAsync({ agentId: uid(1), body: { source_finding_id: uid(200), name: "n", expected_output: [] } })
        .catch((e: unknown) => e);
    });
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe("eval_case_name_taken");
    expect((err as ApiError).status).toBe(409);
  });
});
