/* RunsTable — the agent's eval runs, newest first, with a two-run selection that
   opens the Compare modal. Queued, running and failed runs cannot be selected. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Checkbox, ProgressBar } from "@devdigest/ui";
import type { EvalRunRecord } from "@devdigest/shared";
import { CompareModal } from "@/components/CompareModal";
import { costText, isFinishedRun, pct, ranAtText } from "@/lib/eval-format";
import { statusLabel, toggleSelected } from "./helpers";
import { s } from "./styles";

type Translate = ReturnType<typeof useTranslations>;

function Metric({ t, value, color }: { t: Translate; value: number | null; color: string }) {
  const p = pct(value);
  if (p === null) return <span>{t("format.na")}</span>;
  return (
    <div style={s.metric}>
      <div style={s.metricBar}>
        <ProgressBar value={p} color={color} />
      </div>
      <span className="tnum">{t("format.pct", { value: p })}</span>
    </div>
  );
}

function Status({ t, run }: { t: Translate; run: EvalRunRecord }) {
  const label = statusLabel(run);
  if (!label) return null;
  switch (label.key) {
    case "queued":
      return <span>{t("runsTable.queued")}</span>;
    case "running":
      return <span>{t("runsTable.running", { done: label.done, total: label.total })}</span>;
    case "partial":
      return <span style={s.partial}>{t("runsTable.partial", { count: label.count })}</span>;
    case "failed":
      return (
        <span style={s.failed} title={run.error ?? undefined}>
          {t("runsTable.failed")}
        </span>
      );
  }
}

export function RunsTable({ runs }: { runs: EvalRunRecord[] }) {
  const t = useTranslations("eval");
  const [selected, setSelected] = React.useState<string[]>([]);
  const [compareIds, setCompareIds] = React.useState<[string, string] | null>(null);

  const columns = ["ranAt", "version", "model", "dataset", "status", "recall", "precision", "grounding", "pass", "cost"] as const;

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
                  <td style={s.td}>{ranAtText(r.ran_at)}</td>
                  <td style={s.td}>{t("format.version", { n: r.agent_version })}</td>
                  <td style={s.td}>{r.model}</td>
                  <td style={s.td}>{t("format.dataset", { n: r.dataset_version })}</td>
                  <td style={s.td}>
                    <Status t={t} run={r} />
                  </td>
                  <td style={s.td}>
                    <Metric t={t} value={r.recall} color="var(--accent)" />
                  </td>
                  <td style={s.td}>
                    <Metric t={t} value={r.precision} color="var(--ok)" />
                  </td>
                  <td style={s.td}>
                    <Metric t={t} value={r.grounding_pass_rate} color="var(--warn)" />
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
