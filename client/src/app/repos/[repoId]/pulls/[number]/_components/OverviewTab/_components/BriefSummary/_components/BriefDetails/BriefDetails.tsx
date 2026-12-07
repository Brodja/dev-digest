"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { PrBriefRecord } from "@devdigest/shared";
import { formatCost } from "@/components/RunCostBadge";
import { droppedTotal, formatKTokens } from "../../helpers";
import { BriefInputs } from "../BriefInputs";
import { s } from "./styles";

/** How the brief was made: model, tokens, cost, what the output check removed, and the inputs it had or lacked. */
export function BriefDetails({ brief }: { brief: PrBriefRecord }) {
  const t = useTranslations("brief");
  const dropped = droppedTotal(brief.dropped);

  return (
    <>
      <div style={s.meta}>
        <Badge mono>{`${brief.provider}/${brief.model}`}</Badge>
        <span className="tnum">
          {t("summary.tokens", {
            tokensIn: formatKTokens(brief.tokens_in),
            tokensOut: formatKTokens(brief.tokens_out),
          })}
        </span>
        <span className="tnum">{formatCost(brief.cost_usd)}</span>
      </div>
      {dropped > 0 && <p style={s.note}>{t("summary.dropped", { count: dropped })}</p>}
      <BriefInputs missing={brief.missing_inputs} used={brief.specs_used} skipped={brief.specs_skipped} />
    </>
  );
}
