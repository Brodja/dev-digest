"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Card, SectionLabel, Skeleton } from "@devdigest/ui";
import type { PrBriefRecord } from "@devdigest/shared";
import { formatCost } from "@/components/RunCostBadge";
import { droppedTotal, formatKTokens } from "./helpers";
import { BriefInputs } from "./_components/BriefInputs";
import { s } from "./styles";

interface BriefSummaryProps {
  brief: PrBriefRecord;
  /** A generation is running: skeletons replace the text, the refresh button is disabled. */
  pending: boolean;
  onRegenerate: () => void;
}

/** The model-written summary with how it was made. Every model-written string is rendered as plain text. */
export function BriefSummary({ brief, pending, onRegenerate }: BriefSummaryProps) {
  const t = useTranslations("brief");
  const dropped = droppedTotal(brief.dropped);

  const actions = (
    <div style={s.actions}>
      {brief.stale && !pending && (
        <Badge color="var(--warn)" icon="AlertTriangle">
          {t("summary.stale", { sha: brief.head_sha.slice(0, 7) })}
        </Badge>
      )}
      <Button
        kind="ghost"
        size="sm"
        icon="RefreshCw"
        loading={pending}
        aria-label={t("summary.regenerateAria")}
        onClick={onRegenerate}
      />
    </div>
  );

  return (
    <Card pad>
      <SectionLabel icon="Sparkles" right={actions}>
        {t("title")}
      </SectionLabel>

      {pending ? (
        <div style={s.skeleton} aria-label={t("summary.loading")}>
          <Skeleton height={16} width="90%" />
          <Skeleton height={16} width="75%" />
          <Skeleton height={14} width="40%" />
        </div>
      ) : (
        <>
          <p style={s.summary}>{brief.summary}</p>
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
          <BriefInputs
            missing={brief.missing_inputs}
            used={brief.specs_used}
            skipped={brief.specs_skipped}
          />
        </>
      )}
    </Card>
  );
}
