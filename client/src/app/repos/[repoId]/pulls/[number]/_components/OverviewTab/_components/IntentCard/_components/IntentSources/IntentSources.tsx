"use client";

import React, { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import type { IntentSource } from "@devdigest/shared";
import { s } from "./styles";

interface IntentSourcesProps {
  chips: IntentSource[];
  missingContext: string[];
}

/** Collapsed-by-default list of the sources the intent was built from, and what was missing. */
export function IntentSources({ chips, missingContext }: IntentSourcesProps) {
  const t = useTranslations("prReview");
  const [open, setOpen] = useState(false);
  const panelId = useId();

  if (chips.length === 0 && missingContext.length === 0) return null;

  return (
    <div style={s.wrap}>
      <button type="button" style={s.toggle} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}>
        {open ? <Icon.ChevronDown size={13} /> : <Icon.ChevronRight size={13} />}
        {t("intent.sources", { count: chips.length })}
      </button>
      <div id={panelId} hidden={!open} style={s.panel}>
        {open && (
          <>
            {chips.length > 0 && (
              <div style={s.chips}>
                {chips.map((src, i) => (
                  <Badge key={`${src.kind}:${src.ref}:${i}`} mono>
                    {t(`intent.source.${src.kind}`)} {src.ref} · {t(`intent.status.${src.status}`)}
                  </Badge>
                ))}
              </div>
            )}
            {missingContext.length > 0 && (
              <div>
                {t("intent.missingContext")}
                <ul style={s.missing}>
                  {missingContext.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
