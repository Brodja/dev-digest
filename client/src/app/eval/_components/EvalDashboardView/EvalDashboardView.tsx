/* /eval — Eval Dashboard: one row per agent with its latest numbers, then the 20 newest
   runs of the workspace. The page reads again every 2 s while a run is active (the hook). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { ErrorState, SectionLabel, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { useEvalDashboard } from "@/lib/hooks/eval";
import { AgentRow } from "./_components/AgentRow";
import { RecentRunRow } from "./_components/RecentRunRow";
import { s } from "./styles";

export function EvalDashboardView() {
  const t = useTranslations("eval");
  const { data, isLoading, isError, error, refetch } = useEvalDashboard();

  let body: React.ReactNode;
  if (isLoading) {
    body = (
      <div style={s.skeletons}>
        <Skeleton height={60} />
        <Skeleton height={60} />
        <Skeleton height={60} />
      </div>
    );
  } else if (!data) {
    // A failed refetch keeps `data`, so the dashboard stays; only a first load that failed lands here.
    body = (
      <ErrorState
        title={t("dashboard.loadError")}
        body={error?.message ?? ""}
        onRetry={() => void refetch()}
      />
    );
  } else {
    body = (
      <>
        <section style={s.section}>
          <SectionLabel icon="Cpu">{t("dashboard.agents")}</SectionLabel>
          <div style={s.list}>
            {data.agents.map((a) => (
              <AgentRow key={a.agent_id} agent={a} />
            ))}
          </div>
        </section>
        <section style={s.section}>
          <SectionLabel icon="History">{t("dashboard.recentRuns")}</SectionLabel>
          {data.recent_runs.length === 0 ? (
            <div style={s.empty}>{t("dashboard.recentEmpty")}</div>
          ) : (
            <div style={s.list}>
              {data.recent_runs.map((r) => (
                <RecentRunRow key={r.id} run={r} />
              ))}
            </div>
          )}
        </section>
      </>
    );
  }

  return (
    <AppShell crumb={[{ label: t("page.crumbSkillsLab") }, { label: t("page.crumbEvalDashboard") }]}>
      <div style={s.page}>
        <h1 style={s.h1}>{t("dashboard.title")}</h1>
        <p style={s.subtitle}>{t("dashboard.subtitle")}</p>
        {body}
      </div>
    </AppShell>
  );
}
