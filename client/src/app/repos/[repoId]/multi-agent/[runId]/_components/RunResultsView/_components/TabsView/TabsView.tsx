/* TabsView — frame lab-mar-5: one tab per agent, the selected agent's summary and finding cards. */
"use client";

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
  const col: AgentColumn | undefined = run.columns.find((c) => c.run_id === selected) ?? run.columns[0];
  if (!col) return null;
  const name = (c: AgentColumn) => c.agent_name ?? t("results.deletedAgent");

  return (
    <div style={s.root}>
      <div style={s.tabs} role="tablist">
        {run.columns.map((c) => (
          <button
            key={c.run_id}
            type="button"
            role="tab"
            aria-selected={c.run_id === col.run_id}
            style={s.tab(c.run_id === col.run_id)}
            onClick={() => onSelect(c.run_id)}
          >
            <Icon.Cpu size={14} />
            {name(c)}
            <span style={s.tabScore(scoreColor(c.score))}>{c.score ?? "—"}</span>
          </button>
        ))}
      </div>

      <div style={s.panel} role="tabpanel">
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
