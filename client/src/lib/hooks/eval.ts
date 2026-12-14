/* hooks/eval.ts — React Query hooks for the eval pipeline (cases, runs, run details).
   Every read has retry: false so a failed request shows its error and Retry at once. */
"use client";

import { useQuery, useQueries, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { LOCAL_ERROR_TOAST } from "../mutation-meta";
import { isActiveRun } from "../eval-format";
import type {
  EvalCaseDraft,
  EvalCaseInput,
  EvalCaseList,
  EvalCaseRecord,
  EvalCaseUpdate,
  EvalDashboard,
  EvalOkResult,
  EvalRunDetail,
  EvalRunList,
  EvalRunRecord,
} from "@devdigest/shared";

const casesKey = (agentId: string) => ["eval-cases", agentId] as const;
const runsKey = (agentId: string) => ["eval-runs", agentId] as const;

/** The draft of an eval case from a decided finding. One GET per opening. */
export function useEvalCaseDraft(findingId: string) {
  return useQuery({
    queryKey: ["eval-case-draft", findingId],
    queryFn: () => api.get<EvalCaseDraft>(`/findings/${findingId}/eval-case-draft`),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** Save the case of a finding for an agent. The caller handles the error inline. */
export function useCreateEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, body }: { agentId: string; body: EvalCaseInput }) =>
      api.post<EvalCaseRecord>(`/agents/${agentId}/eval-cases`, body),
    meta: LOCAL_ERROR_TOAST,
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: casesKey(v.agentId) }),
  });
}

/** Edit a case's name and expected output. */
export function useUpdateEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; agentId: string; body: EvalCaseUpdate }) =>
      api.put<EvalCaseRecord>(`/eval-cases/${id}`, body),
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: casesKey(v.agentId) }),
  });
}

export function useDeleteEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string; agentId: string }) => api.del<EvalOkResult>(`/eval-cases/${id}`),
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: casesKey(v.agentId) }),
  });
}

export function useEvalCases(agentId: string) {
  return useQuery({
    queryKey: casesKey(agentId),
    queryFn: () => api.get<EvalCaseList>(`/agents/${agentId}/eval-cases`),
    retry: false,
  });
}

/** The agent's runs, newest first; read again every 2 s while one is queued or running. */
export function useEvalRuns(agentId: string) {
  return useQuery({
    queryKey: runsKey(agentId),
    queryFn: () => api.get<EvalRunList>(`/agents/${agentId}/eval-runs`),
    retry: false,
    refetchInterval: (query) =>
      (query.state.data?.runs ?? []).some((r) => isActiveRun(r.status)) ? 2000 : false,
  });
}

/** Start a run of all the agent's cases. The caller shows the error inline.
    Runs are read again after an error too: a 409 eval_run_in_progress means a run started
    elsewhere, and only a fresh list shows its progress and disables the button. */
export function useStartEvalRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId }: { agentId: string }) =>
      api.post<EvalRunRecord>(`/agents/${agentId}/eval-runs`),
    meta: LOCAL_ERROR_TOAST,
    onSettled: (_d, _e, v) => qc.invalidateQueries({ queryKey: runsKey(v.agentId) }),
  });
}

/** One detail query per run id (Compare). */
export function useEvalRunDetails(runIds: readonly string[]) {
  return useQueries({
    queries: runIds.map((id) => ({
      queryKey: ["eval-run", id],
      queryFn: () => api.get<EvalRunDetail>(`/eval-runs/${id}`),
      retry: false,
    })),
  });
}

/** The workspace's eval dashboard; read again every 2 s while any run is queued or running. */
export function useEvalDashboard() {
  return useQuery({
    queryKey: ["eval-dashboard"],
    queryFn: () => api.get<EvalDashboard>("/eval/dashboard"),
    retry: false,
    staleTime: 0,
    refetchInterval: (query) => {
      const d = query.state.data;
      if (!d) return false;
      const active = d.agents.some((a) => a.active_run !== null) || d.recent_runs.some((r) => isActiveRun(r.status));
      return active ? 2000 : false;
    },
  });
}
