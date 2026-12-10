/* CaseRow — one eval case: status icon, name, kind tag, last result line, chip, Edit / Delete.
   All text comes from the case as plain text (NFR-4). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon, IconBtn } from "@devdigest/ui";
import type { EvalCaseRecord } from "@devdigest/shared";
import { chipParts } from "../../helpers";
import { s } from "./styles";

const STATUS = {
  pass: { icon: Icon.CheckCircle, color: "var(--ok)" },
  fail: { icon: Icon.XCircle, color: "var(--crit)" },
  error: { icon: Icon.AlertTriangle, color: "var(--warn)" },
  never: { icon: Icon.Dot, color: "var(--text-muted)" },
} as const;

export function CaseRow({
  c,
  onEdit,
  onDelete,
}: {
  c: EvalCaseRecord;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("eval");
  const last = c.last_result;
  const status = last?.status ?? "never";
  const I = STATUS[status].icon;
  const mustNotFlag = c.kind === "must_not_flag";
  const { severity, category } = chipParts(c);
  const chip = mustNotFlag
    ? t("evalsTab.assertEmpty")
    : severity && category
      ? t("evalsTab.chip", { severity, category })
      : (severity ?? category);

  const line = !last
    ? t("evalsTab.neverRun")
    : last.status === "error"
      ? t("evalsTab.error", { message: last.error ?? "" })
      : t("evalsTab.expectedGot", { expected: last.expected_count, got: last.got_count });

  return (
    <div style={s.row} onClick={onEdit}>
      <span data-status={status} style={s.icon(STATUS[status].color)}>
        <I size={18} />
      </span>
      <div style={s.main}>
        <div style={s.nameRow}>
          <span style={s.name}>{c.name}</span>
          <span style={s.tag}>{mustNotFlag ? t("evalsTab.mustNotFlag") : t("evalsTab.mustFind")}</span>
        </div>
        <div style={s.line}>{line}</div>
      </div>
      {chip && <Badge mono>{chip}</Badge>}
      <span style={s.actions} onClick={(e) => e.stopPropagation()}>
        <IconBtn icon="Edit" label={t("evalsTab.edit")} onClick={onEdit} />
        <IconBtn icon="Trash" label={t("evalsTab.delete")} danger onClick={onDelete} />
      </span>
    </div>
  );
}
