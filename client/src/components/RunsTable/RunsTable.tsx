/* RunsTable — the agent's eval runs, newest first, with a two-run selection that
   opens the Compare modal. Queued, running and failed runs cannot be selected. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Checkbox } from "@devdigest/ui";
import type { EvalRunRecord } from "@devdigest/shared";
import { CompareModal } from "@/components/CompareModal";
import { EvalMetricBar } from "@/components/EvalMetricBar";
import { EvalRunStatus } from "@/components/EvalRunStatus";
import { costText, isFinishedRun, ranAtText } from "@/lib/eval-format";
import { toggleSelected } from "./helpers";
import { s } from "./styles";

export function RunsTable({ runs, barWidth }: { runs: EvalRunRecord[]; barWidth?: number }) {
  const t = useTranslations("eval");
  const [selected, setSelected] = React.useState<string[]>([]);
  const [compareIds, setCompareIds] = React.useState<[string, string] | null>(null);

  const columns = ["ranAt", "version", "model", "dataset", "status", "recall", "precision", "grounding", "pass", "cost"] as const;
  // barWidth marks the compact table of the Evals tab; the agent page renders the full one.
  const compact = barWidth !== undefined;

  return (
    <div style={s.wrap}>
      <div style={s.head}>
        <span style={s.title}>{t("runsTable.title")}</span>
        <span style={s.hint}>
          {selected.length === 0 ? t("runsTable.selectHint") : t("runsTable.selected", { count: selected.length })}
        </span>
        <Button
          kind="secondary"
          size="sm"
          disabled={selected.length !== 2}
          onClick={() => setCompareIds([selected[0] as string, selected[1] as string])}
        >
          {t("runsTable.compare")}
        </Button>
      </div>
      <div style={s.scroll}>
        <table style={s.table}>
          <thead>
            <tr>
              <th style={s.th} />
              {columns.map((c) => (
                <th key={c} style={s.th}>
                  {t(`runsTable.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const cost = costText(r.cost_usd);
              return (
                <tr key={r.id}>
                  <td style={s.td}>
                    {isFinishedRun(r.status) && (
                      <Checkbox
                        checked={selected.includes(r.id)}
                        onChange={() => setSelected((sel) => toggleSelected(sel, r.id))}
                        ariaLabel={ranAtText(r.ran_at)}
                      />
                    )}
                  </td>
                  <td className="mono" style={s.tdRan}>
                    {ranAtText(r.ran_at)}
                  </td>
                  <td style={s.td}>{t("format.version", { n: r.agent_version })}</td>
                  <td style={compact ? s.tdModelCompact : s.tdModel} title={r.model}>
                    {r.model}
                  </td>
                  <td style={s.td}>{t("format.dataset", { n: r.dataset_version })}</td>
                  <td style={compact ? s.tdStatusCompact : s.td}>
                    <EvalRunStatus run={r} />
                  </td>
                  <td style={s.td}>
                    <EvalMetricBar value={r.recall} color="var(--accent)" barWidth={barWidth} />
                  </td>
                  <td style={s.td}>
                    <EvalMetricBar value={r.precision} color="var(--ok)" barWidth={barWidth} />
                  </td>
                  <td style={s.td}>
                    <EvalMetricBar value={r.grounding_pass_rate} color="var(--warn)" barWidth={barWidth} />
                  </td>
                  <td style={s.td}>{t("format.ratio", { passed: r.cases_passed, total: r.cases_total })}</td>
                  <td style={s.td}>{cost === null ? t("format.na") : t("format.cost", { value: cost })}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {compareIds && <CompareModal runIds={compareIds} onClose={() => setCompareIds(null)} />}
    </div>
  );
}
