/* ContextTab — the agent's Project Context documents (specs/2026-12-03-project-context.md):
   the attached paths first, in prompt order, then the active repo's other documents. Every
   tick, untick or move PUTs the whole list at once; a failed save is undone with a toast. */
"use client";

import React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Badge, Drawer, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { DocumentPreview } from "@/components/DocumentPreview";
import { formatTokens } from "@/lib/context-docs";
import {
  useAgentContext,
  useContextListing,
  useDocumentChecks,
  useRefreshContext,
  useSetAgentContext,
} from "@/lib/hooks/context";
import { useActiveRepo } from "@/lib/repo-context";
import { useToast } from "@/lib/toast";
import { useDragReorder } from "../../hooks";
import { ContextRow } from "./_components/ContextRow";
import { appendPath, buildRows, filterRows, footerTokens, movePath, removePath } from "./helpers";
import { s } from "./styles";

export function ContextTab({ agentId }: { agentId: string }) {
  const t = useTranslations("agents");
  const format = useFormatter();
  const toast = useToast();
  const { activeRepo } = useActiveRepo();
  const repoId = activeRepo?.id ?? "";
  const repoName = activeRepo?.full_name ?? "";
  const list = useAgentContext(agentId);
  const listing = useContextListing(repoId);
  const refresh = useRefreshContext(repoId);
  const setList = useSetAgentContext();
  const [filter, setFilter] = React.useState("");
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);

  const paths = React.useMemo(() => list.data?.paths ?? [], [list.data]);
  const listingData = listing.data;
  const cloneReady = !!listingData?.clone_available;
  const documents = React.useMemo(() => (cloneReady ? (listingData?.documents ?? []) : []), [cloneReady, listingData]);
  // A truncated listing cannot tell an absent path from a cut one: ask C-4 for the absent ones.
  const absent = paths.filter((p) => !documents.some((d) => d.path === p));
  const checks = useDocumentChecks(repoId, absent, cloneReady && !!listingData?.truncated);

  const commit = (next: string[]) =>
    setList.mutate(
      { agentId, paths: next },
      { onError: (err) => toast.error(t("context.saveFailed", { message: (err as Error).message })) },
    );
  const move = (from: number, to: number) => commit(movePath(paths, from, to));
  const { dragIndex, overIndex, rowProps } = useDragReorder(move);

  if (list.isLoading || (!!repoId && listing.isLoading)) {
    return (
      <div style={s.wrap}>
        <Skeleton height={22} width={200} />
        <Skeleton height={44} style={{ marginTop: 16 }} />
        <Skeleton height={44} style={{ marginTop: 6 }} />
      </div>
    );
  }
  if (list.isError || !list.data) {
    return <ErrorState body={t("context.loadError")} onRetry={() => void list.refetch()} />;
  }

  const rows = buildRows(paths, documents, checks);
  const shown = filterRows(rows, filter);
  const filtering = filter.trim() !== "";
  const total = footerTokens(paths, list.data.inherited, rows, documents);
  const overBudget = total > list.data.budget_tokens;

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <h2 style={s.h2}>{t("context.title")}</h2>
        <Badge color="var(--accent-text)" bg="var(--accent-bg)">
          {t("context.attachedCount", { attached: paths.length, total: rows.length })}
        </Badge>
        <div style={s.filter}>
          <Icon.Search size={13} style={s.filterIcon} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("context.filterPlaceholder")}
            aria-label={t("context.filterPlaceholder")}
            style={s.filterInput}
          />
        </div>
      </div>
      <p style={s.hint}>{t("context.orderHint")}</p>
      {!cloneReady && (
        <p role="status" style={s.notice}>
          {t("context.noRepo")}
        </p>
      )}

      <ol style={s.list} aria-label={t("context.title")}>
        {shown.map((row) => (
          <ContextRow
            key={row.path}
            row={row}
            repoName={repoName}
            index={paths.indexOf(row.path)}
            attachedCount={paths.length}
            filtering={filtering}
            dragging={row.attached && dragIndex === paths.indexOf(row.path)}
            dragOver={row.attached && overIndex === paths.indexOf(row.path) && dragIndex !== overIndex}
            dragProps={rowProps(paths.indexOf(row.path))}
            canPreview={cloneReady}
            onToggle={() => commit(row.attached ? removePath(paths, row.path) : appendPath(paths, row.path))}
            onMove={move}
            onPreview={() => setPreviewPath(row.path)}
          />
        ))}
      </ol>
      {shown.length === 0 && (
        <p style={s.none}>{filtering ? t("context.noMatch", { q: filter }) : t("context.noDocuments")}</p>
      )}

      <div style={s.footer}>
        <span className="tnum" style={s.total}>
          {t("context.footerTotal", { tokens: formatTokens(total) })}
        </span>
        <span style={s.note}>{t("context.footerNote")}</span>
        {overBudget && (
          <p role="alert" style={s.warn}>
            {t("context.budgetWarning", { budget: format.number(list.data.budget_tokens) })}
          </p>
        )}
      </div>

      {previewPath && (
        <Drawer title={t("context.previewTitle")} subtitle={previewPath} onClose={() => setPreviewPath(null)}>
          <DocumentPreview repoId={repoId} path={previewPath} onRefresh={() => void refresh()} />
        </Drawer>
      )}
    </div>
  );
}
