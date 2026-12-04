/* DocumentList — documents grouped by type (specs, docs, insights, other), sorted by
   path; each row shows file name, folder, a type badge and tokens. aria-pressed marks the selection. */
"use client";

import { useTranslations } from "next-intl";
import { Badge, SEV } from "@devdigest/ui";
import type { ContextDocument } from "@devdigest/shared";
import { badgeTone, formatTokens, groupDocuments, splitPath } from "@/lib/context-docs";
import { s } from "./styles";

export function DocumentList({
  documents,
  selected,
  onSelect,
}: {
  documents: readonly ContextDocument[];
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  const t = useTranslations("context");
  return (
    <div style={s.list}>
      {groupDocuments(documents).map((group) => (
        <section key={group.type} aria-label={t(`groups.${group.type}`)}>
          <h2 style={s.heading}>{t(`groups.${group.type}`)}</h2>
          {group.documents.map((d) => {
            const { name, folder } = splitPath(d.path);
            return (
              <button
                key={d.path}
                type="button"
                aria-pressed={selected === d.path}
                onClick={() => onSelect(d.path)}
                style={{ ...s.row, ...(selected === d.path ? s.rowActive : null) }}
              >
                <span style={s.names}>
                  <span style={s.name}>{name}</span>
                  {folder && <span style={s.folder}>{folder}</span>}
                </span>
                <Badge {...badgeTone(d.type, SEV)}>{t(`types.${d.type}`)}</Badge>
                <span className="tnum" style={s.tokens}>
                  {t("tokens", { count: formatTokens(d.tokens) })}
                </span>
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}
