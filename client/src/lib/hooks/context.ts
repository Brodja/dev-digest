/* hooks/context.ts — React Query hooks for the Project Context page
   (specs/2026-12-03-project-context.md): the repo's document listing, one
   document's content, and Refresh (re-read the clone; no GitHub fetch). */
"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import { LOCAL_ERROR_TOAST } from "../mutation-meta";
import type {
  AgentContextList,
  ContextDocumentContent,
  ContextListing,
  SkillContextList,
} from "@devdigest/shared";

export function useContextListing(repoId: string) {
  return useQuery({
    queryKey: ["context", repoId],
    queryFn: () => api.get<ContextListing>(`/repos/${repoId}/context`),
    enabled: !!repoId,
  });
}

const notFoundNoRetry = (count: number, err: unknown) =>
  !(err instanceof ApiError && err.status === 404) && count < 1;

/** A document deleted since the listing answers 404: no retry, the preview offers Refresh. */
export function useContextDocument(repoId: string, path: string | null) {
  return useQuery({
    queryKey: ["context", repoId, "doc", path],
    queryFn: () =>
      api.get<ContextDocumentContent>(
        `/repos/${repoId}/context/document?path=${encodeURIComponent(path ?? "")}`,
      ),
    enabled: !!repoId && !!path,
    retry: notFoundNoRetry,
  });
}

/** Refresh: invalidates the listing and every open document; the server re-reads the clone. */
export function useRefreshContext(repoId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["context", repoId] });
}

/** The agent's own document list (C-5): paths in prompt order, inherited, run budget. */
export function useAgentContext(agentId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-context", agentId],
    queryFn: () => api.get<AgentContextList>(`/agents/${agentId}/context`),
    enabled: !!agentId,
  });
}

export interface SetAgentContextInput {
  agentId: string;
  paths: string[];
}

/**
 * Replace the agent's document list (PUT). Optimistic: the tab shows the change at once and
 * restores the list if the server refuses. The caller shows the error toast (it knows the
 * change was undone), so the global one is skipped. Saves leave the agent's version alone.
 */
export function useSetAgentContext() {
  const qc = useQueryClient();
  return useMutation({
    meta: LOCAL_ERROR_TOAST,
    mutationFn: ({ agentId, paths }: SetAgentContextInput) =>
      api.put<AgentContextList>(`/agents/${agentId}/context`, { paths }),
    onMutate: async ({ agentId, paths }) => {
      const key = ["agent-context", agentId];
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<AgentContextList>(key);
      if (previous) qc.setQueryData<AgentContextList>(key, { ...previous, paths });
      return { previous };
    },
    onError: (_err, { agentId }, ctx) => {
      qc.setQueryData(["agent-context", agentId], ctx?.previous);
    },
    onSuccess: (data, { agentId }) => {
      qc.setQueryData(["agent-context", agentId], data);
    },
    onSettled: () => {
      // "Used by" on the Project Context page depends on every agent's list.
      qc.invalidateQueries({ queryKey: ["context"] });
    },
  });
}

/** The skill's own document list (C-7): paths in order inside the skill, run budget. */
export function useSkillContext(skillId: string | null | undefined) {
  return useQuery({
    queryKey: ["skill-context", skillId],
    queryFn: () => api.get<SkillContextList>(`/skills/${skillId}/context`),
    enabled: !!skillId,
  });
}

export interface SetSkillContextInput {
  skillId: string;
  paths: string[];
}

/** Replace the skill's document list (PUT); optimistic like `useSetAgentContext`. */
export function useSetSkillContext() {
  const qc = useQueryClient();
  return useMutation({
    meta: LOCAL_ERROR_TOAST,
    mutationFn: ({ skillId, paths }: SetSkillContextInput) =>
      api.put<SkillContextList>(`/skills/${skillId}/context`, { paths }),
    onMutate: async ({ skillId, paths }) => {
      const key = ["skill-context", skillId];
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<SkillContextList>(key);
      if (previous) qc.setQueryData<SkillContextList>(key, { ...previous, paths });
      return { previous };
    },
    onError: (_err, { skillId }, ctx) => {
      qc.setQueryData(["skill-context", skillId], ctx?.previous);
    },
    onSuccess: (data, { skillId }) => {
      qc.setQueryData(["skill-context", skillId], data);
    },
    onSettled: () => {
      // Every agent using the skill inherits its documents; "Used by" depends on them too.
      qc.invalidateQueries({ queryKey: ["agent-context"] });
      qc.invalidateQueries({ queryKey: ["context"] });
    },
  });
}

/**
 * Per-path existence checks through C-4 (same query key as `useContextDocument`, so the cache
 * is shared): a path maps to its document when found, `null` on 404, `undefined` while loading
 * or on another error. Used when the listing is truncated and cannot tell absent from cut.
 * When `enabled` is false (or no repo) the map is empty: nothing is being checked.
 */
export function useDocumentChecks(repoId: string, paths: readonly string[], enabled: boolean) {
  const results = useQueries({
    queries: paths.map((path) => ({
      queryKey: ["context", repoId, "doc", path],
      queryFn: () =>
        api.get<ContextDocumentContent>(
          `/repos/${repoId}/context/document?path=${encodeURIComponent(path)}`,
        ),
      enabled: enabled && !!repoId,
      retry: notFoundNoRetry,
    })),
  });
  const checks = new Map<string, ContextDocumentContent | null | undefined>();
  // Checks not fetched (listing complete, no clone, no repo): no entry, so the path reads as missing.
  if (!enabled || !repoId) return checks;
  paths.forEach((path, i) => {
    const r = results[i];
    checks.set(path, r?.data ?? (r?.error instanceof ApiError && r.error.status === 404 ? null : undefined));
  });
  return checks;
}
