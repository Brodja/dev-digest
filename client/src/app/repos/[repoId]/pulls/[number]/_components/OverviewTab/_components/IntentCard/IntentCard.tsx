"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge, Button, Card, Icon, SectionLabel, Skeleton } from "@devdigest/ui";
import type { PrIntentRecord } from "@devdigest/shared";
import { usePrIntent, useRecomputeIntent } from "@/lib/hooks/intent";
import { MODELS_SETTINGS_HREF } from "../../constants";
import { CONFIDENCE_COLOR } from "./constants";
import { chipSources, intentErrorKind, modelLabel } from "./helpers";
import { IntentSources } from "./_components/IntentSources";
import { s } from "./styles";

interface IntentCardProps {
  prId: string | null;
}

function ScopeList({ items, variant }: { items: string[]; variant: "in" | "out" }) {
  const style = variant === "in" ? s.inItem : s.outItem;
  return (
    <ul style={s.list}>
      {items.length === 0 ? (
        <li style={style}>—</li>
      ) : (
        items.map((item, i) => (
          <li key={i} style={style}>
            {item}
          </li>
        ))
      )}
    </ul>
  );
}

function IntentFooter({ record }: { record: PrIntentRecord }) {
  const t = useTranslations("prReview");
  const label = modelLabel(record.provider, record.model);
  const chips = chipSources(record.sources);
  const lowered = record.confidence !== "high";
  return (
    <div style={s.footer}>
      {label && <Badge mono>{label}</Badge>}
      {lowered && (
        <Badge color={CONFIDENCE_COLOR[record.confidence]}>{t(`intent.confidence.${record.confidence}`)}</Badge>
      )}
      {record.stale && (
        <Badge color="var(--warn)" icon="AlertTriangle">
          {t("intent.stale")}
        </Badge>
      )}
      <IntentSources chips={chips} missingContext={lowered ? record.missing_context : []} />
    </div>
  );
}

export function IntentCard({ prId }: IntentCardProps) {
  const t = useTranslations("prReview");
  const { data, isLoading, error, refetch } = usePrIntent(prId);
  const recompute = useRecomputeIntent(prId);

  const recomputeButton = (
    <Button
      kind="ghost"
      size="sm"
      icon="RefreshCw"
      loading={recompute.isPending}
      aria-label={t("intent.recomputeAria")}
      onClick={() => recompute.mutate()}
    >
      {t("intent.recompute")}
    </Button>
  );

  const errorKind = error ? intentErrorKind(error) : null;

  return (
    <Card pad>
      <SectionLabel icon="Target" right={recomputeButton}>
        {t("intent.title")}
      </SectionLabel>

      {isLoading && (
        <div style={s.skeleton} aria-label={t("intent.loading")}>
          <Skeleton height={16} width="80%" />
          <Skeleton height={14} width="60%" />
          <Skeleton height={14} width="70%" />
        </div>
      )}

      {errorKind === "not_computed" && (
        <div style={s.stateRow}>
          <p style={s.muted}>{t("intent.notComputed")}</p>
          <Button size="sm" loading={recompute.isPending} onClick={() => recompute.mutate()}>
            {t("intent.compute")}
          </Button>
        </div>
      )}

      {errorKind === "unconfigured" && (
        <div style={s.stateRow}>
          <p style={s.muted}>{t("intent.unconfigured")}</p>
          <Link href={MODELS_SETTINGS_HREF} style={s.link}>
            {t("intent.openModelSettings")}
          </Link>
        </div>
      )}

      {errorKind === "error" && (
        <div style={s.stateRow}>
          <p style={s.muted}>{t("intent.error")}</p>
          <Button size="sm" onClick={() => refetch()}>
            {t("intent.retry")}
          </Button>
        </div>
      )}

      {data && (
        <>
          <p style={s.quote}>“{data.intent}”</p>
          <div style={s.grid}>
            <div>
              <div style={s.inLabel}>
                <Icon.Check size={13} />
                {t("intent.inScope")}
              </div>
              <ScopeList items={data.in_scope} variant="in" />
            </div>
            <div>
              <div style={s.outLabel}>
                <Icon.X size={13} />
                {t("intent.outOfScope")}
              </div>
              <ScopeList items={data.out_of_scope} variant="out" />
            </div>
          </div>
          <IntentFooter record={data} />
        </>
      )}
    </Card>
  );
}
