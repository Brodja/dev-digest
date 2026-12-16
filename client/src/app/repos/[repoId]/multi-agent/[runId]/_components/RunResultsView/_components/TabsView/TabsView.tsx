/* TabsView — frame lab-mar-5: one tab per agent, the selected agent's summary and finding cards.
   ← and → select the previous or next tab and move the focus there; only the selected tab is in the Tab order. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, CircularScore, Icon } from "@devdigest/ui";
import type { AgentColumn, MultiAgentRun } from "@devdigest/shared";
import { FindingCard } from "@/components/FindingCard";
import { formatCost } from "@/components/RunCostBadge";
import { useFindingAction } from "@/lib/hooks/reviews";
import { formatSeconds } from "@/lib/run-format";
import { scoreColor } from "@/app/repos/[repoId]/multi-agent/[runId]/_components/RunResultsView/helpers";
import { RunStatusBadge } from "@/app/repos/[repoId]/multi-agent/[runId]/_components/RunResultsView/_components/RunStatusBadge";
import { s } from "./styles";

export function TabsView({
  run,
  selected,
  onSelect,
  onTrace,
  repoFullName,
  headSha,
}: {
  run: MultiAgentRun;
  /** The selected column's run id; unknown or null = the first. */
  selected: string | null;
  onSelect: (runId: string) => void;
  onTrace: (runId: string) => void;
  repoFullName: string | null;
  headSha: string | null;
}) {
  const t = useTranslations("runs");
  const action = useFindingAction();
  const baseId = React.useId();
  const col: AgentColumn | undefined = run.columns.find((c) => c.run_id === selected) ?? run.columns[0];
  if (!col) return null;
  const name = (c: AgentColumn) => c.agent_name ?? t("results.deletedAgent");
  const tabId = (c: AgentColumn) => `${baseId}-tab-${c.run_id}`;
  const panelId = `${baseId}-panel`;

  // From the focused tab, not the selected one: the URL changes a moment after a key press.
  const onTabKey = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const next = run.columns[(index + step + run.columns.length) % run.columns.length];
    if (step === 0 || !next) return;
    e.preventDefault();
    document.getElementById(tabId(next))?.focus();
    onSelect(next.run_id);
  };

  return (
    <div style={s.root}>
      <div style={s.tabs} role="tablist" aria-label={t("results.agentTabs")}>
        {run.columns.map((c, i) => (
          <button
            key={c.run_id}
            id={tabId(c)}
            type="button"
            role="tab"
            aria-selected={c.run_id === col.run_id}
            aria-controls={panelId}
            tabIndex={c.run_id === col.run_id ? 0 : -1}
            style={s.tab(c.run_id === col.run_id)}
            onClick={() => onSelect(c.run_id)}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            <Icon.Cpu size={14} />
            {name(c)}
            <span style={s.tabScore(scoreColor(c.score))}>{c.score ?? "—"}</span>
          </button>
        ))}
      </div>

      <div style={s.panel} role="tabpanel" id={panelId} aria-labelledby={tabId(col)}>
        <div style={s.card}>
          {col.score === null ? <span style={s.noScore}>—</span> : <CircularScore score={col.score} size={44} />}
          <div style={s.main}>
            <span style={s.name}>{name(col)}</span>
            {col.status === "done" && <span style={s.text}>{col.summary ?? t("tabs.noSummary")}</span>}
            {(col.status === "failed" || col.status === "cancelled") &&
              (col.status === "failed" || col.error) && (
                <span style={s.errorText}>{col.error ?? t("results.runFailed")}</span>
              )}
          </div>
          <div style={s.side}>
            <Button kind="ghost" size="sm" onClick={() => onTrace(col.run_id)}>
              {t("viewTrace")}
            </Button>
            <span>
              {formatSeconds(col.duration_ms)} · {formatCost(col.cost_usd)}
            </span>
            <RunStatusBadge status={col.status} />
            {col.status === "done" && <span>{t("column.findingsCount", { count: col.findings.length })}</span>}
          </div>
        </div>

        {col.status === "done" &&
          (col.findings.length === 0 ? (
            <span style={s.empty}>{t("column.noFindings")}</span>
          ) : (
            <div style={s.findings}>
              {col.findings.map((f, i) => (
                <FindingCard
                  key={f.id}
                  f={f}
                  defaultExpanded={i === 0}
                  inactiveActions
                  pending={action.isPending}
                  repoFullName={repoFullName}
                  headSha={headSha}
                  onAction={(act) => action.mutate({ findingId: f.id, action: act, prId: run.pr_id })}
                />
              ))}
            </div>
          ))}
      </div>
    </div>
  );
}
