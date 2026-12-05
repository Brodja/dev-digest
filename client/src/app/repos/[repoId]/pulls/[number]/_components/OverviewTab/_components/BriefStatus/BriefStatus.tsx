"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@devdigest/ui";
import { MODELS_SETTINGS_HREF } from "../../constants";
import type { BriefFailure } from "../../helpers";
import { s } from "./styles";

interface BriefStatusProps {
  /** The first read is running. */
  loading: boolean;
  /** A generation is running. */
  pending: boolean;
  failure: BriefFailure | null;
  /** Starts the generation (the "Generate brief" button, and Retry after a failed generation). */
  onGenerate: () => void;
  /** Repeats the read (Retry after a failed read). */
  onReload: () => void;
}

/** What the PR Brief section shows instead of a summary: loading, no brief yet, a missing key, or an error. */
export function BriefStatus({ loading, pending, failure, onGenerate, onReload }: BriefStatusProps) {
  const t = useTranslations("brief");

  if (loading) {
    return (
      <div style={s.skeleton} aria-label={t("status.loading")}>
        <Skeleton height={16} width="80%" />
        <Skeleton height={14} width="50%" />
      </div>
    );
  }

  if (pending) {
    return (
      <>
        <div style={s.row}>
          <Button kind="primary" size="sm" icon="Sparkles" loading onClick={onGenerate}>
            {t("status.generate")}
          </Button>
        </div>
        <div style={s.skeleton} aria-label={t("summary.loading")}>
          <Skeleton height={16} width="90%" />
          <Skeleton height={16} width="75%" />
          <Skeleton height={14} width="40%" />
        </div>
      </>
    );
  }

  if (failure?.kind === "unconfigured") {
    return (
      <div style={s.row} role="alert">
        <p style={s.error}>{t("status.unconfigured")}</p>
        <Link href={MODELS_SETTINGS_HREF} style={s.link}>
          {t("status.openModelSettings")}
        </Link>
      </div>
    );
  }

  if (failure) {
    return (
      <div style={s.row} role="alert">
        <div style={s.stack}>
          <p style={s.error}>{failure.source === "load" ? t("status.loadFailed") : t("status.generateFailed")}</p>
          {failure.message && <p style={s.detail}>{failure.message}</p>}
        </div>
        <Button size="sm" onClick={failure.source === "load" ? onReload : onGenerate}>
          {t("status.retry")}
        </Button>
      </div>
    );
  }

  return (
    <div style={s.row}>
      <p style={s.muted}>{t("status.none")}</p>
      <Button kind="primary" size="sm" icon="Sparkles" onClick={onGenerate}>
        {t("status.generate")}
      </Button>
    </div>
  );
}
