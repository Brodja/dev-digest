import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { BlastCounts } from "@devdigest/shared";
import { s } from "./styles";

const STATS = [
  { key: "symbols", icon: "Code" },
  { key: "callers", icon: "CornerDownRight" },
  { key: "endpoints", icon: "Globe" },
  { key: "crons", icon: "Clock" },
] as const;

export function BlastSummary({ counts }: { counts: BlastCounts }) {
  const t = useTranslations("blast");
  return (
    <div style={s.row}>
      {STATS.map(({ key, icon }) => {
        const I = Icon[icon];
        return (
          <span key={key} style={s.stat} data-testid={`blast-stat-${key}`}>
            <I size={13} style={s.icon} />
            <b className="tnum" style={s.num}>
              {counts[key]}
            </b>
            {t(`stat.${key}`, { count: counts[key] })}
          </span>
        );
      })}
    </div>
  );
}
