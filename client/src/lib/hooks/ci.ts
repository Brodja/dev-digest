/* hooks/ci.ts — reads, refresh and export of the Export-to-CI screens.
   Import from this file: hooks/index.ts does not re-export it, as multi-agent.ts.
   Every read: retry false, staleTime 0 — the stored rows are read fresh when a screen opens. */
"use client";

import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { LOCAL_ERROR_TOAST } from "../mutation-meta";
import type {
  Agent,
  CiExport,
  CiExportInput,
  CiFailOn,
  CiInstallation,
  CiPreview,
  CiPreviewInput,
  CiRunList,
} from "@devdigest/shared";

export const CI_RUNS_KEY = ["ci-runs"] as const;
export const CI_INSTALLATIONS_KEY = ["ci-installations"] as const;

const POLL_MS = 30_000;
const NO_ERRORS: CiRunList["errors"] = [];

/** The stored CI runs, newest first; of one agent when `agentId` is given. */
export function useCiRuns(agentId?: string) {
  return useQuery({
    queryKey: [...CI_RUNS_KEY, agentId ?? "all"],
    queryFn: () =>
      api.get<CiRunList>(agentId ? `/ci-runs?agent_id=${encodeURIComponent(agentId)}` : "/ci-runs"),
    retry: false,
    staleTime: 0,
  });
}

/** Where the agent is exported. */
export function useCiInstallations(agentId: string) {
  return useQuery({
    queryKey: [...CI_INSTALLATIONS_KEY, agentId],
    queryFn: () =>
      api.get<{ installations: CiInstallation[] }>(`/agents/${encodeURIComponent(agentId)}/ci-installations`),
    enabled: !!agentId,
    retry: false,
    staleTime: 0,
  });
}

/**
 * Read GitHub and store the runs: once on mount, again by `refresh()`, and every 30 s while `poll`.
 * One ref lock: a call while one runs does nothing (StrictMode, a double click), so one POST goes out.
 * `errors` and `failure` hold the last outcome and stay while the next refresh runs.
 */
export function useCiRefresh(poll: boolean) {
  const qc = useQueryClient();
  const lock = React.useRef(false);
  const [errors, setErrors] = React.useState<CiRunList["errors"]>(NO_ERRORS);
  const [failure, setFailure] = React.useState<string | null>(null);

  const mutation = useMutation({
    meta: LOCAL_ERROR_TOAST,
    mutationFn: () => api.post<CiRunList>("/ci-runs/refresh"),
    onSuccess: async (data) => {
      const allKey = [...CI_RUNS_KEY, "all"];
      await qc.cancelQueries({ queryKey: allKey });
      qc.setQueryData(allKey, data);
      setErrors(data.errors);
      setFailure(null);
      // The lists of single agents and the installations read again; nobody waits for them.
      void qc.invalidateQueries({ queryKey: CI_RUNS_KEY, predicate: (q) => q.queryKey[1] !== "all" });
      void qc.invalidateQueries({ queryKey: CI_INSTALLATIONS_KEY });
    },
    onError: (err) => {
      setErrors(NO_ERRORS);
      setFailure(err instanceof Error ? err.message : String(err));
    },
    onSettled: () => {
      lock.current = false;
    },
  });

  const { mutate } = mutation;
  const refresh = React.useCallback(() => {
    if (lock.current) return;
    lock.current = true;
    mutate();
  }, [mutate]);

  React.useEffect(() => {
    refresh();
  }, [refresh]);

  const busy = mutation.isPending;
  React.useEffect(() => {
    if (!poll || busy) return;
    const timer = setTimeout(refresh, POLL_MS);
    return () => clearTimeout(timer);
  }, [poll, busy, refresh]);

  return { refresh, busy, errors, failure };
}

/** The files of an export. A query whose function is a POST: the text never changes under the user. */
export function useCiPreview(agentId: string, input: CiPreviewInput, enabled: boolean) {
  return useQuery({
    queryKey: ["ci-preview", agentId, input],
    queryFn: () => api.post<CiPreview>(`/agents/${encodeURIComponent(agentId)}/export-ci/preview`, input),
    enabled: enabled && !!agentId,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
}

/** Open or update the PR. The wizard shows the error, so no global toast. */
export function useCiExport(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: LOCAL_ERROR_TOAST,
    mutationFn: (input: CiExportInput) =>
      api.post<CiExport>(`/agents/${encodeURIComponent(agentId)}/export-ci`, input),
    // Here and not in the wizard: it also runs when the wizard is gone.
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CI_INSTALLATIONS_KEY, agentId] }),
  });
}

/** The files as a zip Blob. */
export function useCiZip(agentId: string) {
  return useMutation({
    meta: LOCAL_ERROR_TOAST,
    mutationFn: (input: CiExportInput) =>
      api.download(`/agents/${encodeURIComponent(agentId)}/export-ci/zip`, input),
  });
}

/** Save "Fail CI on" at once. `scope`: two quick choices are sent one after the other. */
export function useSetCiFailOn(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: LOCAL_ERROR_TOAST,
    scope: { id: `ci-fail-on:${agentId}` },
    mutationFn: (level: CiFailOn) =>
      api.put<Agent>(`/agents/${encodeURIComponent(agentId)}`, { ci_fail_on: level }),
    onSuccess: (data) => {
      qc.setQueryData(["agent", agentId], data);
      void qc.invalidateQueries({ queryKey: ["agents"] });
      void qc.invalidateQueries({ queryKey: [...CI_INSTALLATIONS_KEY, agentId] });
    },
  });
}
