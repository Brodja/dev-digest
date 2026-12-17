/* /ci-runs — the 100 newest CI runs. The stored rows show at once; a refresh from GitHub runs
   when the page opens, by the button, and every 30 s while a row is `running`. A failed refresh
   or a failed repeated read keeps the rows. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { CiRefreshErrors } from "@/components/CiRefreshErrors";
import { CiRunsTable } from "@/components/CiRunsTable";
import { useCiRefresh, useCiRuns } from "@/lib/hooks/ci";
import { s } from "./styles";

export function CiRunsView() {
  const t = useTranslations("ci");
  const runs = useCiRuns();
  const rows = runs.data?.runs;
  const { refresh, busy, errors, failure } = useCiRefresh(rows?.some((r) => r.status === "running") ?? false);

  let body: React.ReactNode;
  if (rows && rows.length > 0) {
    body = <CiRunsTable runs={rows} />;
  } else if (rows) {
    body = <EmptyState icon="Workflow" title={t("runs.emptyTitle")} body={t("runs.emptyBody")} />;
  } else if (runs.isError) {
    // A failed repeated read keeps `data`; only a first read that failed lands here.
    body = <ErrorState title={t("runs.loadError")} body={runs.error.message} onRetry={() => void runs.refetch()} />;
  } else {
    body = (
      <div style={s.skeletons}>
        <Skeleton height={44} />
        <Skeleton height={44} />
        <Skeleton height={44} />
      </div>
    );
  }

  return (
    <AppShell crumb={[{ label: t("page.crumb") }]}>
      <div style={s.page}>
        <div style={s.head}>
          <div style={s.titles}>
            <h1 style={s.h1}>{t("runs.title")}</h1>
            <p style={s.subtitle}>{t("runs.subtitle")}</p>
          </div>
          <Button kind="secondary" icon="RefreshCw" loading={busy} disabled={busy} onClick={refresh}>
            {busy ? t("runs.refreshing") : t("runs.refresh")}
          </Button>
        </div>
        <CiRefreshErrors errors={errors} failure={failure} />
        {body}
      </div>
    </AppShell>
  );
}
