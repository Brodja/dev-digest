"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Card, SectionLabel } from "@devdigest/ui";
import { useGenerateBrief, usePrBrief } from "@/lib/hooks/brief";
import { usePrReviews } from "@/lib/hooks/reviews";
import { VerdictBanner } from "@/app/repos/[repoId]/pulls/[number]/_components/VerdictBanner";
import { IntentCard } from "./_components/IntentCard";
import { BlastRadiusCard } from "./_components/BlastRadiusCard";
import { BriefSummary } from "./_components/BriefSummary";
import { BriefStatus } from "./_components/BriefStatus";
import { RiskAreas } from "./_components/RiskAreas";
import { ReviewFocus } from "./_components/ReviewFocus";
import { briefFailure, latestVerdict } from "./helpers";
import { s } from "./styles";

interface OverviewTabProps {
  prId: string | null;
  prBody: string | null | undefined;
  repoId: string;
  repoFullName: string | null;
}

export function OverviewTab({ prId, prBody, repoId, repoFullName }: OverviewTabProps) {
  const t = useTranslations("brief");
  const brief = usePrBrief(prId);
  const generate = useGenerateBrief(prId);
  const reviews = usePrReviews(prId);

  const record = brief.data;
  const pending = generate.isPending;
  const failure = briefFailure(generate.error, brief.error);
  // The verdict of the latest review; a failed reviews read counts as "no review" (no text for it).
  const verdict = latestVerdict(reviews.data);
  // Risk areas and Review focus belong to a brief; while one is being generated they show skeletons.
  const showBriefBlocks = !!record || pending;
  const onGenerate = () => generate.mutate();
  const onReload = () => {
    void brief.refetch();
  };

  // The top of the section waits for both reads, so the verdict banner never pops in over a summary card.
  const loading = !prId || brief.isLoading || reviews.isLoading;
  let top: React.ReactNode;
  if (!loading && record) {
    top = (
      <>
        <BriefSummary brief={record} pending={pending} onRegenerate={onGenerate} verdict={verdict} />
        {failure?.source === "generate" && (
          <BriefStatus loading={false} pending={false} failure={failure} onGenerate={onGenerate} onReload={onReload} />
        )}
      </>
    );
  } else if (!loading && verdict) {
    top = (
      <VerdictBanner {...verdict} summary={null} showZeroBlockers>
        <BriefStatus loading={false} pending={pending} failure={failure} onGenerate={onGenerate} onReload={onReload} />
      </VerdictBanner>
    );
  } else {
    top = (
      <Card pad>
        <SectionLabel icon="Sparkles">{t("title")}</SectionLabel>
        <BriefStatus loading={loading} pending={pending} failure={failure} onGenerate={onGenerate} onReload={onReload} />
      </Card>
    );
  }

  return (
    <>
      <section style={s.briefSection}>{top}</section>

      <div style={s.cards}>
        <div style={s.column}>
          <IntentCard prId={prId} />
          {showBriefBlocks && <RiskAreas risks={record?.risks.risks ?? []} pending={pending} />}
        </div>
        <BlastRadiusCard prId={prId} repoId={repoId} repoFullName={repoFullName} />
      </div>

      {showBriefBlocks && <ReviewFocus items={record?.review_focus ?? []} pending={pending} />}

      {prBody && (
        <section>
          <SectionLabel icon="MessageSquare">Description</SectionLabel>
          <div style={s.descriptionBox}>{prBody}</div>
        </section>
      )}
    </>
  );
}
