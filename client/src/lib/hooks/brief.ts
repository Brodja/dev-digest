/* hooks/brief.ts — PR Brief (plan 011 §6): the stored brief of a PR, and one
   generation. The read never starts a generation. */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { LOCAL_ERROR_TOAST } from "../mutation-meta";
import type { PrBriefRecord } from "@devdigest/shared";

export const briefKey = (prId: string | null | undefined) => ["pr-brief", prId] as const;

/** GET /pulls/:id/brief. `retry: false` — a failure is shown with its own Retry. */
export function usePrBrief(prId: string | null | undefined) {
  return useQuery({
    queryKey: briefKey(prId),
    queryFn: () => api.get<PrBriefRecord>(`/pulls/${prId}/brief`),
    enabled: !!prId,
    retry: false,
  });
}

/** POST /pulls/:id/brief — writes the result into the read query's cache.
   The PR Brief section shows the error itself, so the global mutation toast is off. */
export function useGenerateBrief(prId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PrBriefRecord>(`/pulls/${prId}/brief`),
    onSuccess: (record) => qc.setQueryData(briefKey(prId), record),
    meta: LOCAL_ERROR_TOAST,
  });
}
