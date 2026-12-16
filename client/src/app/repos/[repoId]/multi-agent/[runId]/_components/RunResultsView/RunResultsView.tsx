/* RunResultsView — /repos/:repoId/multi-agent/:runId. Owns the run read, the URL state
   (view, agent, trace) and the trace drawer. A repeated read that fails shows nothing. */
"use client";

import React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import RunTraceDrawer from "@/components/RunTraceDrawer";
import { ApiError } from "@/lib/api";
import { usePulls } from "@/lib/hooks/core";
import { useMultiAgentRun, useMultiAgentRuns } from "@/lib/hooks/multi-agent";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { ColumnsView } from "./_components/ColumnsView";
import { Disagreements } from "./_components/Disagreements";
import { RunHeader } from "./_components/RunHeader";
import { TabsView } from "./_components/TabsView";
import { findColumn } from "./helpers";
import { s } from "./styles";

export function RunResultsView({ repoId, runId }: { repoId: string; runId: string }) {
  const t = useTranslations("runs");
  const router = useRouter();
  const search = useSearchParams();
  const repoNotFound = useRepoNotFound(repoId);
  const run = useMultiAgentRun(repoNotFound ? "" : runId);
  const list = useMultiAgentRuns(repoNotFound ? "" : repoId);
  const pulls = usePulls(repoNotFound ? null : repoId);
  const { activeRepo } = useActiveRepo();

  const base = `/repos/${repoId}/multi-agent`;
  const crumb = [{ label: t("results.title"), href: base }];
  const view = search.get("view") === "tabs" ? "tabs" : "columns";

  const setParam = (key: string, val: string | null) => {
    const sp = new URLSearchParams(search.toString());
    if (val === null) sp.delete(key);
    else sp.set(key, val);
    const q = sp.toString();
    router.replace(`${base}/${encodeURIComponent(runId)}${q ? `?${q}` : ""}`, { scroll: false });
  };

  if (repoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }

  const status = run.error instanceof ApiError ? run.error.status : 0;
  if (run.isLoading) {
    return (
      <AppShell crumb={crumb}>
        <div style={s.page}>
          <Skeleton height={28} width={320} />
          <Skeleton height={220} />
        </div>
      </AppShell>
    );
  }
  if (status === 404 || status === 422) {
    return (
      <AppShell crumb={crumb}>
        <EmptyState
          icon="Users"
          title={t("results.notFound")}
          body={
            <Link href={`${base}/configure`} style={s.link}>
              {t("results.configure")}
            </Link>
          }
        />
      </AppShell>
    );
  }
  if (!run.data) {
    return (
      <AppShell crumb={crumb}>
        <ErrorState title={t("results.loadError")} body={run.error?.message} onRetry={() => run.refetch()} />
      </AppShell>
    );
  }

  const data = run.data;
  const traceColumn = findColumn(data.columns, search.get("trace"));

  return (
    <AppShell crumb={crumb}>
      <div style={s.page}>
        <RunHeader
          run={data}
          runs={list.data?.runs ?? []}
          view={view}
          onView={(v) => setParam("view", v === "tabs" ? "tabs" : null)}
          onPickRun={(id) => router.push(`${base}/${encodeURIComponent(id)}`)}
          onConfigure={() => router.push(`${base}/configure?pr=${data.pr_number}`)}
        />
        {view === "tabs" ? (
          <TabsView
            run={data}
            selected={search.get("agent")}
            onSelect={(id) => setParam("agent", id)}
            onTrace={(id) => setParam("trace", id)}
            repoFullName={activeRepo?.full_name ?? null}
            headSha={pulls.data?.find((p) => p.id === data.pr_id)?.head_sha ?? null}
          />
        ) : (
          <ColumnsView columns={data.columns} onTrace={(id) => setParam("trace", id)} />
        )}
        <Disagreements run={data} />
      </div>
      {traceColumn && (
        <RunTraceDrawer
          key={traceColumn.run_id}
          runId={traceColumn.run_id}
          agentName={traceColumn.agent_name ?? t("results.deletedAgent")}
          prNumber={data.pr_number}
          findings={traceColumn.findings}
          running={traceColumn.status === "running"}
          onClose={() => setParam("trace", null)}
        />
      )}
    </AppShell>
  );
}
