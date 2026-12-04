/* ProjectContextView — the Project Context page (specs/2026-12-03-project-context.md):
   the repo clone's specs / docs / insights grouped by type, a Markdown preview of the
   selected one, a footer with totals, and Refresh (re-reads the clone; no GitHub fetch). */
"use client";

import React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import { useContextListing, useRefreshContext } from "@/lib/hooks/context";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { DocumentList } from "./_components/DocumentList";
import { DocumentPreview } from "@/components/DocumentPreview";
import { formatTokens } from "./helpers";
import { UsedByMenu } from "./_components/UsedByMenu";
import { s } from "./styles";

export function ProjectContextView({ repoId }: { repoId: string }) {
  const t = useTranslations("context");
  const format = useFormatter();
  const { activeRepo } = useActiveRepo();
  const repoNotFound = useRepoNotFound(repoId);
  const listing = useContextListing(repoId);
  const refresh = useRefreshContext(repoId);
  const [selected, setSelected] = React.useState<string | null>(null);

  const crumb = [{ label: t("title") }];
  if (repoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }

  const { data, isLoading, isError, error, isFetching, refetch } = listing;
  const syncedAt = data?.synced_at
    ? t("syncedAt", { time: format.dateTime(new Date(data.synced_at), { dateStyle: "medium", timeStyle: "short" }) })
    : t("neverSynced");

  return (
    <AppShell crumb={crumb}>
      <div style={s.page}>
        <div style={s.header}>
          <div style={s.headerText}>
            <h1 style={s.h1}>{t("title")}</h1>
            <p style={s.subtitle}>{activeRepo?.full_name ? `${activeRepo.full_name} · ${t("subtitle")}` : t("subtitle")}</p>
          </div>
          <Button kind="secondary" size="sm" icon="RefreshCw" loading={isFetching && !isLoading} onClick={() => void refresh()}>
            {isFetching && !isLoading ? t("refreshing") : t("refresh")}
          </Button>
        </div>

        {isLoading && (
          <div role="status" aria-label={t("loading")} style={s.skeletons}>
            <Skeleton height={44} />
            <Skeleton height={44} />
            <Skeleton height={44} />
          </div>
        )}
        {isError && <ErrorState body={error instanceof Error ? error.message : t("loadError")} onRetry={() => void refetch()} />}

        {data && !data.clone_available && (
          <EmptyState icon="GitBranch" title={t("notCloned.title")} body={t("notCloned.body")} />
        )}
        {data && data.clone_available && data.documents.length === 0 && (
          <EmptyState icon="FileText" title={t("empty.title")} body={t("empty.body", { roots: data.roots.join(", ") })} />
        )}

        {data && data.clone_available && data.documents.length > 0 && (
          <>
            {data.truncated && (
              <p role="status" style={s.notice}>
                {t("truncated", { shown: data.documents.length, total: data.total_files })}
              </p>
            )}
            <div style={s.body}>
              <DocumentList documents={data.documents} selected={selected} onSelect={setSelected} />
              <DocumentPreview
                repoId={repoId}
                path={selected}
                onRefresh={() => void refresh()}
                headerExtra={
                  selected ? (
                    <UsedByMenu usedBy={data.documents.find((d) => d.path === selected)?.used_by ?? []} />
                  ) : undefined
                }
              />
            </div>
            <div style={s.footer}>
              <span>{t("footer", { count: data.documents.length, tokens: formatTokens(data.total_tokens) })}</span>
              <span>·</span>
              <span>{syncedAt}</span>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
