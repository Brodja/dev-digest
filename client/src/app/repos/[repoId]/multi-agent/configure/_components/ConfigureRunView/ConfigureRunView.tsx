/* ConfigureRunView — /repos/:repoId/multi-agent/configure (frames lab-mar-2, lab-mar-3):
   step 1 picks a PR (?pr=<number>), step 2 the agents; one launch fans them out. */
"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import { formatCost } from "@/components/RunCostBadge";
import { useAgentPicker, useLaunchMultiAgent } from "@/lib/hooks/multi-agent";
import { usePulls } from "@/lib/hooks/core";
import { useRepoNotFound } from "@/lib/repo-context";
import { formatSeconds } from "@/lib/run-format";
import { AgentPickRow } from "./_components/AgentPickRow";
import { PrSelect } from "./_components/PrSelect";
import { estimateTotals, sortPulls } from "./helpers";
import { s } from "./styles";

export function ConfigureRunView({ repoId }: { repoId: string }) {
  const t = useTranslations("runs");
  const router = useRouter();
  const search = useSearchParams();
  const repoNotFound = useRepoNotFound(repoId);
  const pulls = usePulls(repoNotFound ? null : repoId);
  const { agents, rows, tickedIds, toggle, selectAll, clear } = useAgentPicker();

  const sorted = React.useMemo(() => sortPulls(pulls.data ?? []), [pulls.data]);
  // An unknown number counts as not picked.
  const picked = sorted.find((p) => String(p.number) === search.get("pr")) ?? null;
  const { launch, busy, error } = useLaunchMultiAgent(repoId, picked?.id ?? null);

  const crumb = [
    { label: t("results.title"), href: `/repos/${repoId}/multi-agent` },
    { label: t("configure.crumb") },
  ];

  if (repoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }

  const pick = (value: string) =>
    router.replace(`/repos/${repoId}/multi-agent/configure${value ? `?pr=${encodeURIComponent(value)}` : ""}`, {
      scroll: false,
    });

  const allTicked = rows.length > 0 && rows.every((r) => r.ticked);
  const totals = estimateTotals(rows.filter((r) => r.ticked));
  const canRun = !!picked && tickedIds.length > 0 && !busy;

  let prBody: React.ReactNode;
  if (pulls.isLoading) prBody = <Skeleton height={40} />;
  else if (pulls.isError && !pulls.data)
    prBody = <ErrorState title={t("configure.pullsError")} onRetry={() => pulls.refetch()} />;
  else prBody = <PrSelect pulls={sorted} value={picked ? String(picked.number) : ""} onChange={pick} />;

  let agentsBody: React.ReactNode;
  if (!picked) {
    agentsBody = (
      <div style={s.dashed}>
        <EmptyState icon="GitPullRequest" title={t("configure.emptyTitle")} body={t("configure.emptyBody")} />
      </div>
    );
  } else if (agents.isLoading) {
    agentsBody = (
      <div style={s.list}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} height={64} />
        ))}
      </div>
    );
  } else if (agents.isError && !agents.data) {
    agentsBody = <ErrorState title={t("picker.agentsError")} onRetry={() => agents.refetch()} />;
  } else {
    agentsBody = (
      <div style={s.list}>
        {rows.map((r) => (
          <AgentPickRow key={r.id} row={r} onToggle={() => toggle(r.id)} />
        ))}
      </div>
    );
  }

  return (
    <AppShell crumb={crumb}>
      <div style={s.page}>
        <div>
          <h1 style={s.h1}>{t("configure.title")}</h1>
          <p style={s.subtitle}>{t("configure.subtitle")}</p>
        </div>

        <section style={s.step}>
          <div style={s.stepHead}>
            <span style={s.stepNum}>1</span>
            {t("configure.stepPr")}
          </div>
          {prBody}
        </section>

        <section style={s.step}>
          <div style={s.stepHead}>
            <span style={picked ? s.stepNum : s.stepNumMuted}>2</span>
            <span style={picked ? undefined : s.stepLabelMuted}>{t("configure.stepAgents")}</span>
            {picked && rows.length > 0 && (
              <button type="button" style={s.link} onClick={allTicked ? clear : selectAll}>
                {allTicked ? t("picker.clear") : t("picker.selectAll")}
              </button>
            )}
          </div>
          {agentsBody}
        </section>

        <div style={s.footer}>
          <Button kind="primary" size="md" icon="Users" disabled={!canRun} onClick={() => launch(tickedIds)}>
            {t("picker.run", { count: tickedIds.length })}
          </Button>
          {picked && (
            <span style={s.estimate}>
              {t("configure.estimate", {
                time: formatSeconds(totals.durationMs),
                cost: formatCost(totals.costUsd),
              })}
            </span>
          )}
        </div>
        {error && (
          <div role="alert" style={s.error}>
            {error.message}
          </div>
        )}
      </div>
    </AppShell>
  );
}
