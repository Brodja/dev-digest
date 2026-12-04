"use client";

import React from "react";
import type { ContextDocument } from "@devdigest/shared";
import { useContextListing, useDocumentChecks } from "@/lib/hooks/context";
import { useActiveRepo } from "@/lib/repo-context";
import { buildRows } from "../helpers";

/**
 * The rows of a Context tab for the active repo: `paths` first in list order, then the repo's
 * other documents. A truncated listing cannot tell an absent path from a cut one, so every
 * absent path of `paths ∪ extraPaths` is checked through C-4 (the agent tab passes the
 * documents it inherits, whose tokens it sums).
 */
export function useContextRows(paths: readonly string[], extraPaths: readonly string[] = []) {
  const { activeRepo } = useActiveRepo();
  const repoId = activeRepo?.id ?? "";
  const repoName = activeRepo?.full_name ?? "";
  const listing = useContextListing(repoId);
  const listingData = listing.data;
  const cloneReady = !!listingData?.clone_available;
  const documents = React.useMemo<ContextDocument[]>(
    () => (cloneReady ? (listingData?.documents ?? []) : []),
    [cloneReady, listingData],
  );
  const wanted = [...new Set([...paths, ...extraPaths])];
  const absent = wanted.filter((p) => !documents.some((d) => d.path === p));
  const checks = useDocumentChecks(repoId, absent, cloneReady && !!listingData?.truncated);
  const rows = buildRows(paths, documents, checks);
  return { repoId, repoName, cloneReady, documents, checks, rows, isLoading: !!repoId && listing.isLoading };
}

export type ContextRowsState = ReturnType<typeof useContextRows>;
