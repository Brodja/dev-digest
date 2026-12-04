/* SpecsRead — the "Specs read" row of Configuration: every project-context
   document a run sent (path + tokens, in prompt order) and every one it left out
   (path + a badge naming why). Traces stored before the feature have an empty
   `specs_read` and no `specs_skipped`: both read as "none". */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { TraceSpecRead, TraceSpecSkipped } from "@devdigest/shared";
import { s } from "../../styles";

export function SpecsRead({
  read,
  skipped,
}: {
  /** RunTrace.specs_read. */
  read: TraceSpecRead[];
  /** RunTrace.specs_skipped — absent in old traces. */
  skipped?: TraceSpecSkipped[] | null;
}) {
  const t = useTranslations("runs");
  const skippedDocs = skipped ?? [];
  if (read.length === 0 && skippedDocs.length === 0) {
    return <span style={s.specsNone}>{t("trace.config.none")}</span>;
  }
  return (
    <div style={s.specsList}>
      {read.map((doc) => (
        <div key={doc.path} style={s.specItem} data-testid="trace-spec-read">
          <span className="mono" style={s.spec}>
            {doc.path}
          </span>
          <span className="mono" style={s.specTokens}>
            {t("trace.config.specTokens", { count: doc.tokens })}
          </span>
        </div>
      ))}
      {skippedDocs.map((doc) => (
        <div key={doc.path} style={s.specItem} data-testid="trace-spec-skipped">
          <span className="mono" style={s.spec}>
            {doc.path}
          </span>
          <Badge color="var(--warn)" bg="var(--warn-bg)" mono>
            {t(`trace.config.skipReason.${doc.reason}`)}
          </Badge>
        </div>
      ))}
    </div>
  );
}
