"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Card, SectionLabel, Skeleton } from "@devdigest/ui";
import { useBlastRadius } from "@/lib/hooks/blast";
import { useResyncRepoIntel } from "@/lib/hooks/repo-intel";
import { notify } from "@/lib/toast";
import { VIEWS, type BlastView } from "./constants";
import { incompleteReason } from "./helpers";
import { BlastSummary } from "./_components/BlastSummary";
import { BlastTree } from "./_components/BlastTree";
import { BlastGraph } from "./_components/BlastGraph";
import { s } from "./styles";

interface BlastRadiusCardProps {
  prId: string | null;
  repoId: string;
  repoFullName: string | null;
}

export function BlastRadiusCard({ prId, repoId, repoFullName }: BlastRadiusCardProps) {
  const t = useTranslations("blast");
  const { data, isLoading, error, refetch } = useBlastRadius(prId);
  const resync = useResyncRepoIntel(repoId);
  const [view, setView] = React.useState<BlastView>("tree");

  const onResync = () =>
    resync.mutate(undefined, {
      onSuccess: () => {
        notify.success(t("resyncQueued"));
        refetch();
      },
    });

  const toggle = (
    <div style={s.toggle} role="group" aria-label={t("view.aria")}>
      {VIEWS.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => setView(v)}
          style={{
            ...s.toggleBtn,
            background: view === v ? "var(--bg-elevated)" : "transparent",
            color: view === v ? "var(--text-primary)" : "var(--text-muted)",
          }}
        >
          {t(`view.${v}`)}
        </button>
      ))}
    </div>
  );

  const reason = data ? incompleteReason(data) : null;
  const hasDownstream = !!data && data.downstream.length > 0;

  return (
    <Card pad>
      <SectionLabel icon="Workflow" right={hasDownstream ? toggle : undefined}>
        {t("title")}
      </SectionLabel>

      {isLoading && (
        <div style={s.skeleton} aria-label={t("loading")}>
          <Skeleton height={16} width="70%" />
          <Skeleton height={14} width="85%" />
          <Skeleton height={14} width="60%" />
        </div>
      )}

      {error && (
        <div style={s.stateRow}>
          <p style={s.muted}>{t("error")}</p>
          <Button size="sm" onClick={() => refetch()}>
            {t("retry")}
          </Button>
        </div>
      )}

      {data && (
        <>
          <div style={s.top}>
            <BlastSummary counts={data.counts} />
          </div>

          {reason && (
            <div style={s.incomplete} data-testid="blast-incomplete">
              <Badge color="var(--warn)" bg="var(--warn-bg)" icon="AlertTriangle">
                {t("incomplete")}
              </Badge>
              <span>{t(`reason.${reason}`)}</span>
              <Button
                kind="ghost"
                size="sm"
                icon="RefreshCw"
                loading={resync.isPending}
                aria-label={t("resyncAria")}
                onClick={onResync}
              >
                {t("resync")}
              </Button>
            </div>
          )}

          {!hasDownstream && (
            <p style={s.muted}>
              {data.degraded ? t("emptyDegraded") : t("noDownstream", { count: data.counts.symbols })}
            </p>
          )}

          {hasDownstream && view === "tree" && (
            <BlastTree downstream={data.downstream} repoFullName={repoFullName} blobRef={data.blob_ref} />
          )}
          {hasDownstream && view === "graph" && <BlastGraph downstream={data.downstream} />}

          {data.callers_truncated && <p style={s.note}>{t("truncated", { count: data.max_callers })}</p>}
        </>
      )}
    </Card>
  );
}
