"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Card, SectionLabel, Skeleton } from "@devdigest/ui";
import type { PrBriefRecord } from "@devdigest/shared";
import { VerdictBanner } from "@/app/repos/[repoId]/pulls/[number]/_components/VerdictBanner";
import type { LatestVerdict } from "../../helpers";
import { BriefDetails } from "./_components/BriefDetails";
import { s } from "./styles";

interface BriefSummaryProps {
  brief: PrBriefRecord;
  /** A generation is running: skeletons replace the text, the refresh button is disabled. */
  pending: boolean;
  onRegenerate: () => void;
  /** The PR's latest review verdict: set, the block is its verdict banner with the brief's summary as text; null or absent, the plain summary card. */
  verdict?: LatestVerdict | null;
}

/** The model-written summary with how it was made. Every model-written string is rendered as plain text. */
export function BriefSummary({ brief, pending, onRegenerate, verdict = null }: BriefSummaryProps) {
  const t = useTranslations("brief");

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

  const skeleton = (
    <div style={verdict ? s.bannerSkeleton : s.skeleton} aria-label={t("summary.loading")}>
      <Skeleton height={16} width="90%" />
      <Skeleton height={16} width="75%" />
      <Skeleton height={14} width="40%" />
    </div>
  );

  if (verdict) {
    return (
      <VerdictBanner
        verdict={verdict.verdict}
        summary={pending ? null : brief.summary}
        score={verdict.score}
        findingsCount={verdict.findingsCount}
        blockers={verdict.blockers}
        showZeroBlockers
        actions={actions}
      >
        {pending ? skeleton : <BriefDetails brief={brief} />}
      </VerdictBanner>
    );
  }

  return (
    <Card pad>
      <SectionLabel icon="Sparkles" right={actions}>
        {t("title")}
      </SectionLabel>

      {pending ? (
        skeleton
      ) : (
        <>
          <p style={s.summary}>{brief.summary}</p>
          <BriefDetails brief={brief} />
        </>
      )}
    </Card>
  );
}
