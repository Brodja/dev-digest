/* OutOfPatchFindings — counted findings of a file whose line is not in the
   rendered patch; shown as a block at the end of the file instead of dropped. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { FindingRecord } from "@devdigest/shared";
import { cs } from "../comments";
import type { DiffFindingsApi } from "../findings";

export function OutOfPatchFindings({
  findings,
  api,
}: {
  findings: FindingRecord[];
  api: DiffFindingsApi;
}) {
  const t = useTranslations("shell");
  if (findings.length === 0) return null;
  const { Card } = api;
  return (
    <div style={cs.outdatedWrap}>
      <div style={cs.outdatedTitle}>{t("diffViewer.findingsOutOfPatch", { count: findings.length })}</div>
      {findings.map((f) => (
        <Card
          key={f.id}
          finding={f}
          pending={api.pendingId === f.id}
          onAction={(a) => api.onAction(f, a)}
        />
      ))}
    </div>
  );
}
