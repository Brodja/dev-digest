/* RoleGroup — one Smart Diff group: sticky header (role colour, label,
   description, `● N` files with findings, `N files`) and, when open, its files.
   A deep-link `focus` on one of its files opens the group, now and on change. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { SmartDiffRole } from "@devdigest/shared";
import { DiffViewer, type DiffCommentApi, type DiffFindingsApi } from "@/components/diff-viewer";
import type { PrFile } from "@/lib/types";
import { COLLAPSED_ROLES, ROLE_COLOR, ROLE_DESC_KEY, ROLE_LABEL_KEY } from "../../constants";
import type { FocusTarget } from "../../helpers";
import { s } from "./styles";

export function RoleGroup({
  role,
  files,
  reviewRan,
  findingFiles,
  commenting,
  findings,
  focus,
}: {
  role: SmartDiffRole;
  files: PrFile[];
  /** `● N` is shown only once a review ran. */
  reviewRan: boolean;
  findingFiles: number;
  commenting: DiffCommentApi;
  findings: DiffFindingsApi;
  /** Deep-link target; the group holding its file opens. */
  focus?: FocusTarget;
}) {
  const t = useTranslations("prReview");
  const holdsFocus = !!focus && files.some((f) => f.path === focus.path);
  const [open, setOpen] = React.useState(holdsFocus || !COLLAPSED_ROLES.includes(role));
  const expandable = files.length > 0;
  const expanded = expandable && open;

  // A later focus change (new URL) reopens a group the user closed; closing it by hand stays closed.
  React.useEffect(() => {
    if (holdsFocus) setOpen(true);
  }, [holdsFocus, focus?.path, focus?.line]);

  return (
    <section>
      <div
        style={s.header(expandable)}
        onClick={expandable ? () => setOpen((o) => !o) : undefined}
        aria-expanded={expandable ? expanded : undefined}
      >
        <span style={s.chevronSlot}>
          {expandable && <Icon.ChevronRight size={13} style={s.chevron(expanded)} />}
        </span>
        <span style={s.square(ROLE_COLOR[role])} />
        <span style={s.label}>{t(ROLE_LABEL_KEY[role])}</span>
        <span style={s.desc}>{t(ROLE_DESC_KEY[role])}</span>
        {reviewRan && findingFiles > 0 && (
          <span style={s.findings} title={t("smartDiff.filesWithFindings", { count: findingFiles })}>
            ● {findingFiles}
          </span>
        )}
        <span className="tnum" style={s.count}>
          {t("smartDiff.filesCount", { count: files.length })}
        </span>
      </div>
      {expanded && (
        <div style={s.body}>
          <DiffViewer files={files} commenting={commenting} findings={findings} focus={focus} />
        </div>
      )}
    </section>
  );
}
