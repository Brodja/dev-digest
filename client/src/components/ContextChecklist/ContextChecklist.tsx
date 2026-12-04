/* ContextChecklist — the body shared by the agent and the skill Context tabs
   (specs/2026-12-03-project-context.md): header with filter, hint, notices, the attached paths
   first in list order, then the repo's other documents, and the document preview. Every tick,
   untick or move hands the whole next list to `onSave`; the tab owns loading, saving and errors. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Drawer, Icon } from "@devdigest/ui";
import { DocumentPreview } from "@/components/DocumentPreview";
import { useRefreshContext } from "@/lib/hooks/context";
import { useDragReorder } from "@/lib/drag-reorder";
import { ContextRow } from "./_components/ContextRow";
import type { ContextRowsState } from "./hooks";
import { appendPath, filterRows, movePath, removePath } from "./helpers";
import { s } from "./styles";

export interface ContextChecklistProps {
  /** `useContextRows(paths, …)` of the tab (the tab also reads it for its footer). */
  state: ContextRowsState;
  /** The attached paths, in list order. */
  paths: readonly string[];
  /** Called with the whole next list after a tick, untick or move. */
  onSave: (next: string[]) => void;
  title: string;
  /** Text of the badge beside the title. */
  badge: string;
  hint: string;
  /** Rendered right under the list (the agent tab's inherited summary). */
  children?: React.ReactNode;
}

export function ContextChecklist({ state, paths, onSave, title, badge, hint, children }: ContextChecklistProps) {
  const t = useTranslations("context");
  const { repoId, repoName, cloneReady, rows } = state;
  const refresh = useRefreshContext(repoId);
  const [filter, setFilter] = React.useState("");
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);

  const move = (from: number, to: number) => onSave(movePath(paths, from, to));
  const { dragIndex, overIndex, rowProps } = useDragReorder(move);

  const shown = filterRows(rows, filter);
  const filtering = filter.trim() !== "";

  return (
    <>
      <div style={s.header}>
        <h2 style={s.h2}>{title}</h2>
        <Badge color="var(--accent-text)" bg="var(--accent-bg)">
          {badge}
        </Badge>
        <div style={s.filter}>
          <Icon.Search size={13} style={s.filterIcon} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("checklist.filterPlaceholder")}
            aria-label={t("checklist.filterPlaceholder")}
            style={s.filterInput}
          />
        </div>
      </div>
      <p style={s.hint}>{hint}</p>
      {!cloneReady && (
        <p role="status" style={s.notice}>
          {t("checklist.noRepo")}
        </p>
      )}

      <ol style={s.list} aria-label={title}>
        {shown.map((row) => (
          <ContextRow
            key={row.path}
            row={row}
            repoName={repoName}
            index={paths.indexOf(row.path)}
            attachedCount={paths.length}
            filtering={filtering}
            dragging={row.attached && dragIndex === paths.indexOf(row.path)}
            dragOver={row.attached && overIndex === paths.indexOf(row.path) && dragIndex !== overIndex}
            dragProps={rowProps(paths.indexOf(row.path))}
            canPreview={cloneReady}
            onToggle={() => onSave(row.attached ? removePath(paths, row.path) : appendPath(paths, row.path))}
            onMove={move}
            onPreview={() => setPreviewPath(row.path)}
          />
        ))}
      </ol>
      {shown.length === 0 && (
        <p style={s.none}>{filtering ? t("checklist.noMatch", { q: filter }) : t("checklist.noDocuments")}</p>
      )}
      {children}

      {previewPath && (
        <Drawer title={t("checklist.previewTitle")} subtitle={previewPath} onClose={() => setPreviewPath(null)}>
          <DocumentPreview repoId={repoId} path={previewPath} onRefresh={() => void refresh()} />
        </Drawer>
      )}
    </>
  );
}
