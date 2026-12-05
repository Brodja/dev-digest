"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Card, Icon, SectionLabel, Skeleton } from "@devdigest/ui";
import type { Risk } from "@devdigest/shared";
import { SEVERITY_COLOR } from "./constants";
import { s } from "./styles";

interface RiskAreasProps {
  risks: Risk[];
  /** A generation is running: skeletons replace the list. */
  pending: boolean;
}

/** The risks the model flagged. Titles, explanations and paths are model output: plain text only. */
export function RiskAreas({ risks, pending }: RiskAreasProps) {
  const t = useTranslations("brief");

  return (
    <Card pad>
      <SectionLabel icon="AlertTriangle">{t("risks.title")}</SectionLabel>

      {pending ? (
        <div style={s.skeleton} aria-label={t("risks.loading")}>
          <Skeleton height={14} width="70%" />
          <Skeleton height={12} width="90%" />
          <Skeleton height={12} width="50%" />
        </div>
      ) : risks.length === 0 ? (
        <p style={s.muted}>{t("noRisks")}</p>
      ) : (
        <ul style={s.list}>
          {risks.map((risk, i) => (
            <li key={`${risk.title}:${i}`} style={s.item}>
              <Icon.AlertTriangle
                size={15}
                role="img"
                aria-label={t(`risks.severity.${risk.severity}`)}
                data-severity={risk.severity}
                style={{ ...s.icon, color: SEVERITY_COLOR[risk.severity] }}
              />
              <div style={s.body}>
                <div style={s.title}>{risk.title}</div>
                <p style={s.explanation}>{risk.explanation}</p>
                <div style={s.refs}>
                  {risk.file_refs.map((ref, j) => (
                    <span key={`${ref}:${j}`} className="mono" style={s.ref}>
                      {ref}
                    </span>
                  ))}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
