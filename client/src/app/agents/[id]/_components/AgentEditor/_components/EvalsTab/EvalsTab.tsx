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
import { RunsTable } from "@/components/RunsTable";
import { ApiError } from "@/lib/api";
import { isActiveRun } from "@/lib/eval-format";
import {
  useDeleteEvalCase,
  useEvalCases,
  useEvalRuns,
  useStartEvalRun,
} from "@/lib/hooks/eval";
import { MetricStrip } from "./_components/MetricStrip";
import { CaseRow } from "./_components/CaseRow";
import { useRunWatcher } from "./hooks";
import { passingCount } from "./helpers";
import { s } from "./styles";

export function EvalsTab({ agent }: { agent: Agent }) {
  const t = useTranslations("eval");
  const cases = useEvalCases(agent.id);
  const runs = useEvalRuns(agent.id);
  const start = useStartEvalRun();
  const del = useDeleteEvalCase();
  const [editing, setEditing] = React.useState<EvalCaseRecord | null>(null);
  useRunWatcher(agent.id, runs.data?.runs);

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
  if (cases.isError || runs.isError) {
    return (
      <div style={s.wrap}>
        {cases.isError && (
          <ErrorState title={t("evalsTab.loadError")} body={cases.error.message} onRetry={() => void cases.refetch()} />
        )}
        {runs.isError && (
          <ErrorState title={t("evalsTab.loadError")} body={runs.error.message} onRetry={() => void runs.refetch()} />
        )}
      </div>
    );
  }

  const list = cases.data?.cases ?? [];
  const runList = runs.data?.runs ?? [];
  const active = runList.find((r) => isActiveRun(r.status));

  const runError = (() => {
    const err = start.error;
    if (!err) return null;
    const code = err instanceof ApiError ? err.code : undefined;
    if (code === "eval_model_unconfigured") {
      return (
        <Link href="/settings/api-keys" style={s.link}>
          {t("evalsTab.noKey", { provider: agent.provider })}
        </Link>
      );
    }
    if (code === "eval_run_in_progress") return t("evalsTab.inProgress");
    if (code === "eval_no_cases") return t("evalsTab.noCases");
    return err.message;
  })();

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
          {active && (
            <span style={s.runStatus}>
              {t("evalsTab.running", { done: active.cases_done, total: active.cases_total })}
            </span>
          )}
          <Button
            kind="primary"
            size="sm"
            icon="Play"
            disabled={list.length === 0 || !!active || start.isPending}
            onClick={() => start.mutate({ agentId: agent.id })}
          >
            {t("evalsTab.runAll")}
          </Button>
        </div>
        {runError && <div style={s.inlineError}>{runError}</div>}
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

      {runList.length > 0 && <RunsTable runs={runList} />}
      {editing && (
        <EvalCaseModal mode="edit" evalCase={editing} agentName={agent.name} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
