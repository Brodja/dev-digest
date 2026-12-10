/* MetricCards — RECALL, PRECISION and GROUNDING PASS RATE of the newest finished run, with
   the change against the previous one and a sparkline of the last 10 finished runs (AC-98). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Sparkline } from "@devdigest/ui";
import type { EvalRunRecord } from "@devdigest/shared";
import { finishedPair, pct } from "@/lib/eval-format";
import { absDelta, metricSeries, type MetricField } from "../../helpers";
import { s } from "./styles";

const CARDS = [
  { key: "recall", field: "recall", color: "var(--accent)" },
  { key: "precision", field: "precision", color: "var(--ok)" },
  { key: "grounding", field: "grounding_pass_rate", color: "var(--warn)" },
] as const satisfies readonly { key: string; field: MetricField; color: string }[];

export function MetricCards({ runs }: { runs: readonly EvalRunRecord[] }) {
  const t = useTranslations("eval");
  const [latest, previous] = finishedPair(runs);
  const datasetChanged = !!latest && !!previous && latest.dataset_version !== previous.dataset_version;

  return (
    <div style={s.grid}>
      {CARDS.map((c) => {
        const p = latest ? pct(latest[c.field]) : null;
        const d = latest && previous && !datasetChanged ? absDelta(latest[c.field], previous[c.field]) : null;
        const series = metricSeries(runs, c.field);
        return (
          <div key={c.key} style={s.card}>
            <div style={s.label}>{t(`agentPage.${c.key}`)}</div>
            <div style={s.line}>
              <div className="tnum" style={s.value(c.color)}>
                {p === null ? t("format.na") : t("format.pct", { value: p })}
              </div>
              {series.length >= 2 && <Sparkline data={series} w={56} h={20} color={c.color} />}
            </div>
            {datasetChanged && <div style={s.delta("var(--text-muted)")}>{t("evalsTab.datasetChanged")}</div>}
            {d && (
              <div style={s.delta(d.dir === "up" ? "var(--ok)" : "var(--crit)")}>
                {t(d.dir === "up" ? "agentPage.deltaUp" : "agentPage.deltaDown", { n: d.text })}
              </div>
            )}
            {c.key === "grounding" && latest && (
              <div style={s.sub}>{t("evalsTab.invalidCitations", { count: latest.invalid_citations })}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
