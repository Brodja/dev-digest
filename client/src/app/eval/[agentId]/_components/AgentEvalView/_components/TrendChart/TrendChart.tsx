/* TrendChart — recall, precision and grounding over the finished runs, oldest left (AC-103…105).
   A small hand-written SVG; a point shows a tooltip on hover or focus. Plain text only. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SectionLabel } from "@devdigest/ui";
import type { EvalRunRecord } from "@devdigest/shared";
import { costText, ranAtText } from "@/lib/eval-format";
import { trendPoints, xOf, yOf, VIEW_H, VIEW_W } from "./helpers";
import { s } from "./styles";

const SERIES = [
  { key: "recall", field: "recall", color: "var(--accent)" },
  { key: "precision", field: "precision", color: "var(--ok)" },
  { key: "grounding", field: "grounding_pass_rate", color: "var(--warn)" },
] as const;

const GRID = [0, 0.25, 0.5, 0.75, 1];

export function TrendChart({ runs }: { runs: readonly EvalRunRecord[] }) {
  const t = useTranslations("eval");
  const points = trendPoints(runs);
  const n = points.length;
  const [active, setActive] = React.useState<number | null>(null);
  const activePoint = active === null ? undefined : points[active];

  return (
    <div style={s.card}>
      <div style={s.head}>
        <div style={s.title}>
          <SectionLabel icon="TrendingUp">{t("trend.title")}</SectionLabel>
        </div>
        {SERIES.map((m) => (
          <span key={m.key} style={s.legend}>
            <span style={s.swatch(m.color)} />
            {t(`trend.${m.key}`)}
          </span>
        ))}
      </div>
      {n < 2 ? (
        <div style={s.needTwo}>{t("trend.needTwo")}</div>
      ) : (
        <div style={s.plot}>
          <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} width="100%" style={s.svg}>
            {GRID.map((g) => (
              <line key={g} x1={40} x2={860} y1={yOf(g)} y2={yOf(g)} stroke="var(--border)" strokeWidth={1} />
            ))}
            {SERIES.map((m) => {
              const pts = points.flatMap((p, i) => {
                const v = p.run[m.field];
                return v === null ? [] : [{ i, x: xOf(i, n), y: yOf(v) }];
              });
              return (
                <g key={m.key}>
                  <polyline
                    fill="none"
                    stroke={m.color}
                    strokeWidth={2}
                    points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
                  />
                  {pts.map((p) => (
                    <circle key={p.i} data-series={m.key} cx={p.x} cy={p.y} r={3.5} fill={m.color} />
                  ))}
                </g>
              );
            })}
            {points.map((p, i) => (
              <g
                key={p.run.id}
                tabIndex={0}
                aria-label={ranAtText(p.run.ran_at)}
                style={s.focusable}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                onBlur={() => setActive(null)}
              >
                {p.changedFrom !== null && (
                  <line
                    data-marker=""
                    x1={xOf(i, n)}
                    x2={xOf(i, n)}
                    y1={10}
                    y2={190}
                    stroke="var(--warn)"
                    strokeWidth={1}
                    strokeDasharray="4 3"
                  />
                )}
                <rect x={xOf(i, n) - 410 / (n - 1)} y={0} width={820 / (n - 1)} height={VIEW_H} fill="transparent" />
              </g>
            ))}
          </svg>
          {activePoint && active !== null && (
            <div role="tooltip" style={s.tooltip((xOf(active, n) / VIEW_W) * 100)}>
              <div>{ranAtText(activePoint.run.ran_at)}</div>
              <div style={s.tipMuted}>{activePoint.run.model}</div>
              <div>
                {t("format.version", { n: activePoint.run.agent_version })} ·{" "}
                {t("format.dataset", { n: activePoint.run.dataset_version })}
              </div>
              <div>
                {(() => {
                  const c = costText(activePoint.run.cost_usd);
                  return c === null ? t("format.na") : t("format.cost", { value: c });
                })()}{" "}
                · {t("trend.trial")}
              </div>
              {activePoint.changedFrom !== null && (
                <div style={s.tipWarn}>
                  {t("trend.datasetChanged", { a: activePoint.changedFrom, b: activePoint.run.dataset_version })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
