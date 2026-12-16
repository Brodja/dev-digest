/* AgentColumnCard — one agent run: head (name, duration, cost, status, score), body by status, foot. */
"use client";

import { useTranslations } from "next-intl";
import { Button, CircularScore, Icon, SEV, Skeleton, type Severity } from "@devdigest/ui";
import type { AgentColumn } from "@devdigest/shared";
import { formatCost } from "@/components/RunCostBadge";
import { useCancelRun } from "@/lib/hooks/reviews";
import { formatSeconds, lineLabel } from "@/lib/run-format";
import { RunStatusBadge } from "@/app/repos/[repoId]/multi-agent/[runId]/_components/RunResultsView/_components/RunStatusBadge";
import { s } from "./styles";

export function AgentColumnCard({ column, onTrace }: { column: AgentColumn; onTrace: () => void }) {
  const t = useTranslations("runs");
  // Called in the card, so each Cancel has its own pending state.
  const cancel = useCancelRun();
  const name = column.agent_name ?? t("results.deletedAgent");

  return (
    <div style={s.card}>
      <div style={s.head}>
        <span style={s.tile}>
          <Icon.Cpu size={14} />
        </span>
        <div style={s.headText}>
          <span style={s.name}>{name}</span>
          <span style={s.meta}>
            {formatSeconds(column.duration_ms)} · {formatCost(column.cost_usd)}
          </span>
          <span>
            <RunStatusBadge status={column.status} />
          </span>
        </div>
        {column.score === null ? (
          <span style={s.noScore}>—</span>
        ) : (
          <CircularScore score={column.score} size={34} />
        )}
      </div>

      <div style={s.body}>
        {column.status === "done" &&
          (column.findings.length === 0 ? (
            <span style={s.empty}>{t("column.noFindings")}</span>
          ) : (
            column.findings.map((f) => {
              const sev = SEV[f.severity as Severity] ?? SEV.SUGGESTION;
              const SevIcon = Icon[sev.icon];
              return (
                <div key={f.id} style={s.finding(sev.c)}>
                  <span title={t(`severity.${f.severity.toLowerCase()}`)} style={{ ...s.findingIcon, color: sev.c }}>
                    <SevIcon size={13} aria-label={t(`severity.${f.severity.toLowerCase()}`)} />
                  </span>
                  <span style={s.findingText}>
                    <span style={s.findingTitle}>{f.title}</span>
                    <span className="mono" style={s.findingLoc}>
                      {f.file}:{lineLabel(f)}
                    </span>
                  </span>
                </div>
              );
            })
          ))}
        {column.status === "failed" && <span style={s.errorText}>{column.error ?? t("results.runFailed")}</span>}
        {column.status === "cancelled" && column.error && <span style={s.errorText}>{column.error}</span>}
        {column.status === "running" && (
          <>
            <Skeleton height={34} />
            <Skeleton height={34} />
          </>
        )}
      </div>

      <div style={s.foot}>
        <Button kind="ghost" size="sm" onClick={onTrace}>
          {t("viewTrace")}
        </Button>
        <span style={s.footEnd}>
          {column.status === "done" && t("column.findingsCount", { count: column.findings.length })}
          {column.status === "running" && (
            <Button
              kind="secondary"
              size="sm"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate(column.run_id)}
            >
              {t("results.cancel")}
            </Button>
          )}
        </span>
      </div>
    </div>
  );
}
