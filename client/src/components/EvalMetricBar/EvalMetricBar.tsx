/* EvalMetricBar — a metric as a bar with a whole percentage, or "—" when null.
   barWidth = fixed bar box in px; absent = the bar fills its cell. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { ProgressBar } from "@devdigest/ui";
import { pct } from "@/lib/eval-format";
import { s } from "./styles";

export function EvalMetricBar({ value, color, barWidth }: { value: number | null; color: string; barWidth?: number }) {
  const t = useTranslations("eval");
  const p = pct(value);
  if (p === null) return <span>{t("format.na")}</span>;
  return (
    <div style={s.metric}>
      <div style={s.bar(barWidth)}>
        <ProgressBar value={p} color={color} />
      </div>
      <span className="tnum">{t("format.pct", { value: p })}</span>
    </div>
  );
}
