/* hooks/blast.ts — GET /pulls/:id/blast (plan 005): changed symbols, their callers,
   affected endpoints/crons and the health of the repo-intel index behind them. */
"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { BlastRadiusResponse } from "@devdigest/shared";

export const blastKey = (prId: string | null | undefined) => ["blast", prId] as const;

export function useBlastRadius(prId: string | null | undefined) {
  return useQuery({
    queryKey: blastKey(prId),
    queryFn: () => api.get<BlastRadiusResponse>(`/pulls/${prId}/blast`),
    enabled: !!prId,
  });
}
