/* hooks/smart-diff.ts — GET /pulls/:id/smart-diff (plan 003): the PR's files
   grouped by role. Membership only; file data and order come from the PR detail. */
"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { SmartDiff } from "@devdigest/shared";

export const smartDiffKey = (prId: string | null | undefined) => ["smart-diff", prId] as const;

export function useSmartDiff(prId: string | null | undefined) {
  return useQuery({
    queryKey: smartDiffKey(prId),
    queryFn: () => api.get<SmartDiff>(`/pulls/${prId}/smart-diff`),
    enabled: !!prId,
  });
}
