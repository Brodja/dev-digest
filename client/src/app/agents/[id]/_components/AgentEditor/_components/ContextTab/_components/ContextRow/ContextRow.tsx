/* ContextRow — one document of the agent's Context tab: checkbox, name, folder, type badge,
   tokens (or "not in <repo>"), Preview; attached rows add a grip (drag, ArrowUp / ArrowDown)
   and Move up / Move down buttons named with the path. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Checkbox, Icon, SEV } from "@devdigest/ui";
import { badgeTone, formatTokens, splitPath } from "@/lib/context-docs";
import type { ContextRowData } from "../../helpers";
import { s } from "./styles";

export interface ContextRowProps {
  row: ContextRowData;
  repoName: string;
  /** Position among the attached rows, and how many there are (attached rows only). */
  index: number;
  attachedCount: number;
  /** Reordering is off while the filter hides rows. */
  filtering: boolean;
  dragging: boolean;
  dragOver: boolean;
  dragProps: React.HTMLAttributes<HTMLLIElement>;
  canPreview: boolean;
  onToggle: () => void;
  onMove: (from: number, to: number) => void;
  onPreview: () => void;
}

export function ContextRow({
  row,
  repoName,
  index,
  attachedCount,
  filtering,
  dragging,
  dragOver,
  dragProps,
  canPreview,
  onToggle,
  onMove,
  onPreview,
}: ContextRowProps) {
  const t = useTranslations("agents");
  const types = useTranslations("context");
  const { name, folder } = splitPath(row.path);
  const reorderable = row.attached && !filtering;

  return (
    <li
      data-testid={`context-row-${row.path}`}
      {...(reorderable ? dragProps : {})}
      style={s.row(row.attached, dragging, dragOver, reorderable)}
    >
      {row.attached ? (
        <button
          type="button"
          aria-label={t("context.reorder", { path: row.path })}
          title={t("context.drag")}
          disabled={filtering}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" && index > 0) {
              e.preventDefault();
              onMove(index, index - 1);
            } else if (e.key === "ArrowDown" && index < attachedCount - 1) {
              e.preventDefault();
              onMove(index, index + 1);
            }
          }}
          style={s.grip(!filtering)}
        >
          <Icon.Menu size={14} />
        </button>
      ) : (
        <span aria-hidden="true" style={s.grip(false)}>
          <Icon.Menu size={14} />
        </span>
      )}
      <Checkbox checked={row.attached} onChange={onToggle} ariaLabel={row.path} />
      <span style={s.names}>
        <span className="mono" style={s.name}>
          {name}
        </span>
        {folder && <span style={s.folder}>{folder}</span>}
      </span>
      <Badge {...badgeTone(row.type, SEV)}>{types(`types.${row.type}`)}</Badge>
      {!row.found ? (
        <span style={s.missing} title={t("context.notInRepoHint")}>
          {t("context.notInRepo", { repo: repoName })}
        </span>
      ) : (
        row.tokens !== null && (
          <span className="tnum" style={s.tokens}>
            {t("context.tokens", { count: formatTokens(row.tokens) })}
          </span>
        )
      )}
      {row.attached && (
        <span style={s.moves}>
          <Button
            kind="ghost"
            size="sm"
            icon="ArrowUp"
            aria-label={t("context.moveUp", { path: row.path })}
            disabled={filtering || index === 0}
            onClick={() => onMove(index, index - 1)}
          />
          <Button
            kind="ghost"
            size="sm"
            icon="ArrowDown"
            aria-label={t("context.moveDown", { path: row.path })}
            disabled={filtering || index === attachedCount - 1}
            onClick={() => onMove(index, index + 1)}
          />
        </span>
      )}
      <Button
        kind="secondary"
        size="sm"
        aria-label={t("context.previewOf", { path: row.path })}
        disabled={!canPreview || !row.found}
        onClick={onPreview}
      >
        {t("context.preview")}
      </Button>
    </li>
  );
}
