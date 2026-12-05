"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Card, SectionLabel } from "@devdigest/ui";
import { useGenerateBrief, usePrBrief } from "@/lib/hooks/brief";
import { IntentCard } from "./_components/IntentCard";
import { BlastRadiusCard } from "./_components/BlastRadiusCard";
import { BriefSummary } from "./_components/BriefSummary";
import { BriefStatus } from "./_components/BriefStatus";
import { RiskAreas } from "./_components/RiskAreas";
import { ReviewFocus } from "./_components/ReviewFocus";
import { briefFailure } from "./helpers";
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

  const record = brief.data;
  const pending = generate.isPending;
  const failure = briefFailure(generate.error, brief.error);
  // Risk areas and Review focus belong to a brief; while one is being generated they show skeletons.
  const showBriefBlocks = !!record || pending;
  const onGenerate = () => generate.mutate();
  const onReload = () => {
    void brief.refetch();
  };

  return (
    <>
      <section style={s.briefSection}>
        {record ? (
          <>
            <BriefSummary brief={record} pending={pending} onRegenerate={onGenerate} />
            {failure?.source === "generate" && (
              <BriefStatus loading={false} pending={false} failure={failure} onGenerate={onGenerate} onReload={onReload} />
            )}
          </>
        ) : (
          <Card pad>
            <SectionLabel icon="Sparkles">{t("title")}</SectionLabel>
            <BriefStatus
              loading={!prId || brief.isLoading}
              pending={pending}
              failure={failure}
              onGenerate={onGenerate}
              onReload={onReload}
            />
          </Card>
        )}
      </section>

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
