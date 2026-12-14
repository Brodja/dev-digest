/* AgentRow — one agent of the dashboard: name, model chip, last run, recall trend and
   the three latest metrics. A link to the agent's eval page. Plain text only (NFR-4). */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge, Icon, Sparkline } from "@devdigest/ui";
import type { EvalDashboardAgent } from "@devdigest/shared";
import { pct, ranAtText } from "@/lib/eval-format";
import { s } from "./styles";

export function AgentRow({ agent }: { agent: EvalDashboardAgent }) {
  const t = useTranslations("eval");
  const latest = agent.latest_run;
  const stat = (label: string, value: number | null | undefined, color: string) => {
    const p = pct(value ?? null);
    return (
      <div style={s.stat}>
        <div style={s.statLabel}>{label}</div>
        <div className="tnum" style={s.statValue(color)}>
          {p === null ? t("format.na") : t("format.pct", { value: p })}
        </div>
      </div>
    );
  };

  return (
    <Link href={`/eval/${agent.agent_id}`} style={s.row}>
      <span style={s.tile}>
        <Icon.Cpu size={16} />
      </span>
      <div style={s.main}>
        <div style={s.nameLine}>
          <span style={s.name}>{agent.name}</span>
          <Badge mono>{agent.model}</Badge>
        </div>
        <div style={s.last}>
          <span>
            {latest
              ? t("dashboard.lastRun", {
                  version: latest.agent_version,
                  ranAt: ranAtText(latest.ran_at),
                  passed: latest.cases_passed,
                  total: latest.cases_total,
                })
              : t("dashboard.noRuns")}
          </span>
          {agent.active_run && (
            <span style={s.running}>
              {t("dashboard.running", { done: agent.active_run.cases_done, total: agent.active_run.cases_total })}
            </span>
          )}
        </div>
      </div>
      {agent.recall_series.length >= 2 && <Sparkline data={agent.recall_series} w={60} h={24} color="var(--accent)" />}
      <div style={s.stats}>
        {stat(t("dashboard.recall"), latest?.recall, "var(--accent)")}
        {stat(t("dashboard.prec"), latest?.precision, "var(--ok)")}
        {stat(t("dashboard.ground"), latest?.grounding_pass_rate, "var(--warn)")}
      </div>
      <Icon.ChevronRight size={16} style={s.chevron} />
    </Link>
  );
}
