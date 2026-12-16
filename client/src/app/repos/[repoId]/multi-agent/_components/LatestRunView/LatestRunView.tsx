/* LatestRunView — opens the newest multi-agent run of the repository, or Configure run
   when it has none. Waits for the fresh list: a cached one may name a deleted run. */
"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import { useMultiAgentRuns } from "@/lib/hooks/multi-agent";
import { useRepoNotFound } from "@/lib/repo-context";
import { s } from "./styles";

export function LatestRunView({ repoId }: { repoId: string }) {
  const t = useTranslations("runs");
  const router = useRouter();
  const repoNotFound = useRepoNotFound(repoId);
  const list = useMultiAgentRuns(repoNotFound ? "" : repoId);
  const crumb = [{ label: t("results.title"), href: `/repos/${repoId}/multi-agent` }];

  const ready = !repoNotFound && list.isSuccess && !list.isFetching;
  const firstId = list.data?.runs[0]?.id;
  React.useEffect(() => {
    if (!ready) return;
    router.replace(
      firstId
        ? `/repos/${repoId}/multi-agent/${encodeURIComponent(firstId)}`
        : `/repos/${repoId}/multi-agent/configure`,
    );
  }, [ready, firstId, repoId, router]);

  if (repoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }

  return (
    <AppShell crumb={crumb}>
      {list.isError ? (
        <ErrorState title={t("results.listError")} body={list.error?.message} onRetry={() => list.refetch()} />
      ) : (
        <div style={s.page}>
          <Skeleton height={28} width={240} />
          <Skeleton height={120} />
        </div>
      )}
    </AppShell>
  );
}
