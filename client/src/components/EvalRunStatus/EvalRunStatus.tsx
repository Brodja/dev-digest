/* EvalRunStatus — the AC-81 label of an eval run: Queued, Running n/m, Partial · n errored,
   Failed (the run's error as its tooltip); nothing for a done run. Plain text only. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { EvalRunRecord } from "@devdigest/shared";
import { statusLabel } from "./helpers";
import { s } from "./styles";

export function EvalRunStatus({ run }: { run: EvalRunRecord }) {
  const t = useTranslations("eval");
  const label = statusLabel(run);
  if (!label) return null;
  switch (label.key) {
    case "queued":
      return <span>{t("runsTable.queued")}</span>;
    case "running":
      return <span>{t("runsTable.running", { done: label.done, total: label.total })}</span>;
    case "partial":
      return <span style={s.partial}>{t("runsTable.partial", { count: label.count })}</span>;
    case "failed":
      return (
        <span style={s.failed} title={run.error ?? undefined}>
          {t("runsTable.failed")}
        </span>
      );
  }
}
