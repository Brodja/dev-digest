/* /eval/:agentId — one agent's eval page: header with Run eval, regression banner, metric
   cards, trend chart and the runs table with Compare. Every value renders as plain text. */
"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Badge, Button, Dropdown, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { RunEvalButton } from "@/components/RunEvalButton";
import { RunsTable } from "@/components/RunsTable";
import { ApiError } from "@/lib/api";
import { finishedPair } from "@/lib/eval-format";
import { useAgents } from "@/lib/hooks/agents";
import { useEvalCases, useEvalRuns } from "@/lib/hooks/eval";
import { isUuid } from "./helpers";
import { MetricCards } from "./_components/MetricCards";
import { RegressionBanner } from "./_components/RegressionBanner";
import { TrendChart } from "./_components/TrendChart";
import { s } from "./styles";

const isMissing = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 422);

function NotFound() {
  const t = useTranslations("eval");
  return (
    <AppShell crumb={[{ label: t("page.crumbSkillsLab") }, { label: t("page.crumbEvalDashboard"), href: "/eval" }]}>
      <div style={s.page}>
        <div style={s.notFound}>
          <h1 style={s.notFoundTitle}>{t("agentPage.notFound")}</h1>
          <Link href="/eval" style={s.link}>
            {t("agentPage.backToDashboard")}
          </Link>
        </div>
      </div>
    </AppShell>
  );
}

function AgentEvalData({ agentId }: { agentId: string }) {
  const t = useTranslations("eval");
  const router = useRouter();
  const agents = useAgents();
  const cases = useEvalCases(agentId);
  const runs = useEvalRuns(agentId);

  const agent = agents.data?.find((a) => a.id === agentId);
  if (isMissing(cases.error) || isMissing(runs.error)) return <NotFound />;
  if (agents.data && !agent) return <NotFound />;

  const crumb = (name?: string) => [
    { label: t("page.crumbSkillsLab") },
    { label: t("page.crumbEvalDashboard"), href: "/eval" },
    ...(name ? [{ label: name }] : []),
  ];

  // Only a query with nothing to show is an error state; a failed 2 s poll keeps the page (and the
  // run watcher inside RunEvalButton) mounted with the last data.
  const failed = [cases, runs, agents].find((q) => q.isError && !q.data);
  if (failed) {
    return (
      <AppShell crumb={crumb()}>
        <div style={s.page}>
          <ErrorState
            title={t("agentPage.loadError")}
            body={(failed.error as Error).message}
            onRetry={() => void failed.refetch()}
          />
        </div>
      </AppShell>
    );
  }

  if (!agent || !cases.data || !runs.data) {
    return (
      <AppShell crumb={crumb()}>
        <div style={s.page}>
          <div style={s.skeletons}>
            <Skeleton height={40} width={320} />
            <Skeleton height={90} />
            <Skeleton height={160} />
          </div>
        </div>
      </AppShell>
    );
  }

  const runList = runs.data.runs;
  const [latest, previous] = finishedPair(runList);

  return (
    <AppShell crumb={crumb(agent.name)}>
      <div style={s.page}>
        <div style={s.head}>
          <div style={s.headText}>
            <Link href="/eval" style={s.back}>
              <Icon.ChevronLeft size={14} />
              {t("agentPage.allAgents")}
            </Link>
            <div style={s.titleLine}>
              <h1 style={s.h1}>{agent.name}</h1>
              <Badge mono>{agent.model}</Badge>
            </div>
            <p style={s.subtitle}>
              {t("agentPage.subtitle", {
                runs: runList.length,
                cases: cases.data.cases.length,
                dataset: cases.data.dataset_version,
              })}
            </p>
          </div>
          <div style={s.actions}>
            <Dropdown
              trigger={
                <Button kind="secondary" size="sm" icon="Cpu" iconRight="ChevronDown">
                  {agent.name}
                </Button>
              }
              items={(agents.data ?? [])
                .slice()
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((a) => ({ label: a.name, onClick: () => router.push(`/eval/${a.id}`) }))}
            />
            <RunEvalButton
              agentId={agentId}
              provider={agent.provider}
              runs={runList}
              caseCount={cases.data.cases.length}
              label={t("agentPage.runEval")}
            />
          </div>
        </div>
        <RegressionBanner latest={latest} previous={previous} />
        <MetricCards runs={runList} />
        <TrendChart runs={runList} />
        {runList.length > 0 ? <RunsTable runs={runList} /> : <div style={s.empty}>{t("dashboard.noRuns")}</div>}
      </div>
    </AppShell>
  );
}

export function AgentEvalView({ agentId }: { agentId: string }) {
  // A non-uuid id is "not found" without a request: the data part is mounted only for a uuid.
  return isUuid(agentId) ? <AgentEvalData agentId={agentId} /> : <NotFound />;
}
