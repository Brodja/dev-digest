/* EvalsTab — the agent's eval metrics, cases and runs (spec 2026-12-10-eval-pipeline):
   metric strip of the last two finished runs, the case list with Run all evals,
   and the runs table with Compare. Every value from the API renders as plain text. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge, Button, ErrorState, Skeleton } from "@devdigest/ui";
import type { Agent, EvalCaseRecord } from "@devdigest/shared";
import { EvalCaseModal } from "@/components/EvalCaseModal";
import { RunEvalButton } from "@/components/RunEvalButton";
import { RunsTable } from "@/components/RunsTable";
import {
  useDeleteEvalCase,
  useEvalCases,
  useEvalRuns,
} from "@/lib/hooks/eval";
import { MetricStrip } from "./_components/MetricStrip";
import { CaseRow } from "./_components/CaseRow";
import { passingCount } from "./helpers";
import { s } from "./styles";

export function EvalsTab({ agent }: { agent: Agent }) {
  const t = useTranslations("eval");
  const cases = useEvalCases(agent.id);
  const runs = useEvalRuns(agent.id);
  const del = useDeleteEvalCase();
  const [editing, setEditing] = React.useState<EvalCaseRecord | null>(null);
  if (cases.isLoading || runs.isLoading) {
    return (
      <div style={s.wrap}>
        <Skeleton height={22} width={200} />
        <Skeleton height={80} />
        <Skeleton height={44} />
        <Skeleton height={44} />
      </div>
    );
  }
  // Only a query with nothing to show is an error state; a failed 2 s poll keeps the tab (and the
  // run watcher inside RunEvalButton) mounted with the last data.
  const casesFailed = cases.isError && !cases.data;
  const runsFailed = runs.isError && !runs.data;
  if (casesFailed || runsFailed) {
    return (
      <div style={s.wrap}>
        {casesFailed && (
          <ErrorState title={t("evalsTab.loadError")} body={cases.error.message} onRetry={() => void cases.refetch()} />
        )}
        {runsFailed && (
          <ErrorState title={t("evalsTab.loadError")} body={runs.error.message} onRetry={() => void runs.refetch()} />
        )}
      </div>
    );
  }

  const list = cases.data?.cases ?? [];
  const runList = runs.data?.runs ?? [];
  const remove = (c: EvalCaseRecord) => {
    if (window.confirm(t("evalsTab.deleteConfirm", { name: c.name }))) {
      del.mutate({ id: c.id, agentId: agent.id });
    }
  };

  return (
    <div style={s.wrap}>
      <section style={s.section}>
        <div style={s.sectionHead}>
          <span style={s.h2}>{t("evalsTab.metrics")}</span>
          <span style={s.spacer} />
          <Link href={`/eval/${agent.id}`} style={s.link}>
            {t("evalsTab.dashboardLink")}
          </Link>
        </div>
        <MetricStrip runs={runList} />
        <div style={s.note}>{t("evalsTab.scoringNote")}</div>
      </section>

      <section style={s.section}>
        <div style={s.sectionHead}>
          <span style={s.h2}>{t("evalsTab.casesHeading")}</span>
          <Badge>{t("evalsTab.passing", { passed: passingCount(list), total: list.length })}</Badge>
          <Badge>{t("evalsTab.caseCount", { count: list.length })}</Badge>
          <Badge mono>{t("format.dataset", { n: cases.data?.dataset_version ?? 0 })}</Badge>
          <span style={s.spacer} />
          <RunEvalButton
            agentId={agent.id}
            provider={agent.provider}
            runs={runList}
            caseCount={list.length}
            label={t("evalsTab.runAll")}
          />
        </div>
        {list.length === 0 ? (
          <div style={s.empty}>{t("evalsTab.empty")}</div>
        ) : (
          <div style={s.rows}>
            {list.map((c) => (
              <CaseRow key={c.id} c={c} onEdit={() => setEditing(c)} onDelete={() => remove(c)} />
            ))}
          </div>
        )}
      </section>

      {runList.length > 0 && <RunsTable runs={runList} barWidth={36} />}
      {editing && (
        <EvalCaseModal mode="edit" evalCase={editing} agentName={agent.name} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
