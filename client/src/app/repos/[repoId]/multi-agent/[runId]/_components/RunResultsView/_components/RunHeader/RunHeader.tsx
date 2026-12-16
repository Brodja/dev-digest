/* RunHeader — frame lab-mar-4: Configure run, title, run selector, Columns / Tabs switch, PR line, totals. */
"use client";

import { useTranslations } from "next-intl";
import { Button, Icon, SelectInput } from "@devdigest/ui";
import type { MultiAgentRun, MultiAgentRunList } from "@devdigest/shared";
import { formatCost } from "@/components/RunCostBadge";
import { ranAtText } from "@/lib/eval-format";
import { formatSeconds } from "@/lib/run-format";
import { s } from "./styles";

type Entry = MultiAgentRunList["runs"][number];

export function RunHeader({
  run,
  runs,
  view,
  onView,
  onPickRun,
  onConfigure,
}: {
  run: MultiAgentRun;
  runs: Entry[];
  view: "columns" | "tabs";
  onView: (v: "columns" | "tabs") => void;
  onPickRun: (id: string) => void;
  onConfigure: () => void;
}) {
  const t = useTranslations("runs");
  // The shown run leads the options when the list lacks it, or the select would name another run.
  const entries = runs.some((r) => r.id === run.id) ? runs : [run, ...runs];
  const options = entries.map((r) => ({
    value: r.id,
    label: t("results.runOption", {
      number: r.pr_number,
      ranAt: ranAtText(r.ran_at),
      count: r.agent_count,
    }),
  }));

  return (
    <div style={s.root}>
      <div style={s.row}>
        <Button kind="secondary" size="sm" icon="Settings" onClick={onConfigure}>
          {t("results.configure")}
        </Button>
        <h1 style={s.h1}>{t("results.title")}</h1>
        <span style={s.selected}>{t("results.selected", { count: run.agent_count })}</span>
        <div style={s.end}>
          <div style={s.selectWrap}>
            <SelectInput
              mono={false}
              ariaLabel={t("results.runSelector")}
              value={run.id}
              options={options}
              onChange={onPickRun}
            />
          </div>
          <div style={s.toggle} role="group" aria-label={t("results.view")}>
            {(["columns", "tabs"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => onView(v)}
                style={{
                  ...s.toggleBtn,
                  background: view === v ? "var(--bg-elevated)" : "transparent",
                  color: view === v ? "var(--text-primary)" : "var(--text-muted)",
                }}
              >
                {t(`results.${v}`)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div style={s.row}>
        <span className="mono" style={s.prNumber}>
          #{run.pr_number}
        </span>
        <span style={s.prTitle}>{run.pr_title}</span>
        <span style={{ ...s.meta, marginLeft: "auto" }}>
          <Icon.Cpu size={13} />
          {t("results.meta", {
            count: run.agent_count,
            time: formatSeconds(run.total_duration_ms),
            cost: formatCost(run.total_cost_usd),
          })}
        </span>
      </div>
    </div>
  );
}
