/* hooks/context.ts — React Query hooks for the Project Context page
   (specs/2026-12-03-project-context.md): the repo's document listing, one
   document's content, and Refresh (re-read the clone; no GitHub fetch). */
"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import type { ContextDocumentContent, ContextListing } from "@devdigest/shared";

export function useContextListing(repoId: string) {
  return useQuery({
    queryKey: ["context", repoId],
    queryFn: () => api.get<ContextListing>(`/repos/${repoId}/context`),
    enabled: !!repoId,
  });
}

/** A document deleted since the listing answers 404: no retry, the preview offers Refresh. */
export function useContextDocument(repoId: string, path: string | null) {
  return useQuery({
    queryKey: ["context", repoId, "doc", path],
    queryFn: () =>
      api.get<ContextDocumentContent>(
        `/repos/${repoId}/context/document?path=${encodeURIComponent(path ?? "")}`,
      ),
    enabled: !!repoId && !!path,
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 1,
  });
}

/** Refresh: invalidates the listing and every open document; the server re-reads the clone. */
export function useRefreshContext(repoId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["context", repoId] });
}
