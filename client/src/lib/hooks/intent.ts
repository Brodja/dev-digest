/* hooks/intent.ts — PR intent (plan 002 §6.4): the cached or freshly classified
   intent of a PR, and a forced recompute. */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { PrIntentRecord } from "@devdigest/shared";

const intentKey = (prId: string | null | undefined) => ["pr-intent", prId] as const;

/** GET /pulls/:id/intent. `retry: false` — a failure must never re-call the LLM. */
export function usePrIntent(prId: string | null | undefined) {
  return useQuery({
    queryKey: intentKey(prId),
    queryFn: () => api.get<PrIntentRecord>(`/pulls/${prId}/intent`),
    enabled: !!prId,
    retry: false,
  });
}

/** POST /pulls/:id/intent/recompute — writes the result into the read query's cache.
   Errors (incl. 429) use the global mutation toast. */
export function useRecomputeIntent(prId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PrIntentRecord>(`/pulls/${prId}/intent/recompute`),
    onSuccess: (record) => qc.setQueryData(intentKey(prId), record),
  });
}
