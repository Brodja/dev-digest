/* RegressionBanner — warns when the newest finished run fell by 1+ points against the
   previous one on the same dataset version (AC-99). Nothing otherwise. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { EvalRunRecord } from "@devdigest/shared";
import { regressionDips } from "../../helpers";
import { s } from "./styles";

const METRIC_KEY = { recall: "metricRecall", precision: "metricPrecision", grounding: "metricGrounding" } as const;

export function RegressionBanner({ latest, previous }: { latest: EvalRunRecord | null; previous: EvalRunRecord | null }) {
  const t = useTranslations("eval");
  const dips = regressionDips(latest, previous);
  if (!latest || dips.length === 0) return null;
  return (
    <div style={s.banner} role="alert">
      <Icon.AlertTriangle size={16} />
      <span>
        {dips
          .map((d) =>
            t("agentPage.dip", {
              metric: t(`agentPage.${METRIC_KEY[d.metric]}`),
              n: d.n,
              version: latest.agent_version,
            }),
          )
          .join(" · ")}
      </span>
    </div>
  );
}
