/* MetricStrip — the newest finished run's four numbers, with the change against
   the run before it (or "dataset changed" when the two ran on different datasets). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { EvalRunRecord } from "@devdigest/shared";
import { finishedPair, pct, pctDelta } from "@/lib/eval-format";
import { s } from "./styles";

const PCT_CARDS = [
  { key: "recall", field: "recall", color: "var(--accent)" },
  { key: "precision", field: "precision", color: "var(--ok)" },
  { key: "grounding", field: "grounding_pass_rate", color: "var(--warn)" },
] as const;

export function MetricStrip({ runs }: { runs: readonly EvalRunRecord[] }) {
  const t = useTranslations("eval");
  const [latest, previous] = finishedPair(runs);
  const datasetChanged = !!latest && !!previous && latest.dataset_version !== previous.dataset_version;

  return (
    <div style={s.strip}>
      {PCT_CARDS.map((c) => {
        const p = latest ? pct(latest[c.field]) : null;
        const d = latest && previous && !datasetChanged ? pctDelta(latest[c.field], previous[c.field]) : null;
        return (
          <div key={c.key} style={s.card}>
            <div style={s.label}>{t(`evalsTab.${c.key}`)}</div>
            <div className="tnum" style={s.value(c.color)}>
              {p === null ? t("format.na") : t("format.pct", { value: p })}
            </div>
            {datasetChanged && <div style={s.delta("var(--text-muted)")}>{t("evalsTab.datasetChanged")}</div>}
            {d && (
              <div style={s.delta(d.dir === "up" ? "var(--ok)" : "var(--crit)")}>
                {t(d.dir === "up" ? "evalsTab.deltaUp" : "evalsTab.deltaDown", { n: d.n })}
              </div>
            )}
            {c.key === "grounding" && latest && (
              <div style={s.sub}>{t("evalsTab.invalidCitations", { count: latest.invalid_citations })}</div>
            )}
          </div>
        );
      })}
      <div style={s.card}>
        <div style={s.label}>{t("evalsTab.casesPassed")}</div>
        <div className="tnum" style={s.value("var(--text-primary)")}>
          {latest ? t("format.ratio", { passed: latest.cases_passed, total: latest.cases_total }) : t("format.na")}
        </div>
      </div>
    </div>
  );
}
