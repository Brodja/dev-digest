/* FileCard — one collapsible file in the diff: header (path, +/- stat, comment
   count) and, when open, its parsed lines plus any outdated comments. With
   `focusLine` (a deep link) it opens, scrolls into view and highlights the line. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { FindingRecord } from "@devdigest/shared";
import type { PrFile } from "@/lib/types";
import { AUTO_EXPAND_MAX_LINES } from "../constants";
import { parsePatch, type Line } from "../helpers";
import {
  buildThreads,
  lineKey,
  keysForLine,
  partitionThreads,
  type CommentThread,
  type DiffCommentApi,
} from "../comments";
import { partitionFindings, type DiffFindingsApi } from "../findings";
import { highestSeverity } from "@/lib/counted-findings";
import { s, chevronFor, findingDotFor } from "../styles";
import { CodeLine } from "../CodeLine";
import { OutdatedComments } from "../OutdatedComments";
import { OutOfPatchFindings } from "../OutOfPatchFindings";

/** How long the focused line stays highlighted. */
const FOCUS_HIGHLIGHT_MS = 2000;

/** A rendered new-side line: the only kind a `line` deep link can point at. */
function isNewSideLine(ln: Line, no: number): boolean {
  return (ln.kind === "add" || ln.kind === "ctx") && ln.newNo === no;
}

/** "Line n is outside the changed lines" — its own component so the `brief` messages load only when it shows. */
function LineOutsideNote({ line }: { line: number }) {
  const t = useTranslations("brief");
  return <div style={s.lineOutside}>{t("focus.lineOutside", { line: String(line) })}</div>;
}

/** Threads anchored to a given parsed line (RIGHT=new, LEFT=old). */
function threadsForLine(ln: Line, matched: Map<string, CommentThread[]>): CommentThread[] {
  if (matched.size === 0) return [];
  const out: CommentThread[] = [];
  for (const key of keysForLine(ln)) {
    const list = matched.get(key);
    if (list) out.push(...list);
  }
  return out;
}

/** Findings anchored to a parsed line (RIGHT side only: add / context). */
function findingsForLine(ln: Line, matched: Map<string, FindingRecord[]>): FindingRecord[] {
  if (matched.size === 0 || (ln.kind !== "add" && ln.kind !== "ctx")) return [];
  const key = lineKey("RIGHT", ln.newNo);
  return (key && matched.get(key)) || [];
}

export function FileCard({
  file,
  commenting,
  findings,
  focusLine,
}: {
  file: PrFile;
  commenting?: DiffCommentApi;
  findings?: DiffFindingsApi;
  /** Deep link: undefined = not the target card; null or 0 = the whole file; n = new-side line n. */
  focusLine?: number | null;
}) {
  const t = useTranslations("shell");
  const focused = focusLine !== undefined;
  const [open, setOpen] = React.useState(
    focused || (file.additions ?? 0) + (file.deletions ?? 0) <= AUTO_EXPAND_MAX_LINES
  );
  const [highlighted, setHighlighted] = React.useState(false);
  const cardRef = React.useRef<HTMLDivElement>(null);
  const lines = React.useMemo(() => parsePatch(file.patch), [file.patch]);

  const focusNo = focusLine ?? 0;
  const lineShown = focusNo > 0 && lines.some((ln) => isNewSideLine(ln, focusNo));
  const lineOutside = focused && focusNo > 0 && !lineShown;

  React.useEffect(() => {
    if (!focused) return;
    setOpen(true);
    if (lineShown) {
      // The row scrolls itself once `highlight` turns on; the highlight clears after 2 s.
      setHighlighted(true);
      const timer = setTimeout(() => setHighlighted(false), FOCUS_HIGHLIGHT_MS);
      return () => {
        clearTimeout(timer);
        setHighlighted(false);
      };
    }
    // `?.` — jsdom and old engines have no scrollIntoView.
    cardRef.current?.scrollIntoView?.({ block: "start" });
  }, [focused, focusNo, lineShown]);

  // Keys of the rendered lines: comment threads and findings anchor to them.
  const renderedKeys = React.useMemo(() => {
    const keys = new Set<string>();
    for (const ln of lines) for (const k of keysForLine(ln)) keys.add(k);
    return keys;
  }, [lines]);

  // Group this file's comments into threads, then split into ones we can anchor
  // to a rendered line vs. "outdated" (GitHub dropped the line / it's not here).
  const comments = commenting?.comments;
  const { matched, outdated } = React.useMemo(() => {
    if (!comments) return { matched: new Map<string, CommentThread[]>(), outdated: [] };
    const fileThreads = buildThreads(comments.filter((c) => c.path === file.path));
    return partitionThreads(fileThreads, renderedKeys);
  }, [comments, file.path, renderedKeys]);

  // Counted findings of this file: anchored to a RIGHT line, or out of the patch.
  const fileFindings = findings?.byPath.get(file.path);
  const { matched: matchedFindings, outOfPatch } = React.useMemo(
    () => partitionFindings(fileFindings ?? [], renderedKeys),
    [fileFindings, renderedKeys],
  );
  const topSeverity = fileFindings ? highestSeverity(fileFindings) : null;

  const commentCount = commenting
    ? commenting.comments.filter((c) => c.path === file.path).length
    : 0;

  return (
    <div ref={cardRef} style={s.fileCard}>
      <div onClick={() => setOpen((o) => !o)} style={s.fileHeader}>
        <Icon.ChevronRight size={13} style={chevronFor(open)} />
        <Icon.FileText size={14} style={s.fileIcon} />
        <span className="mono" style={s.filePath}>
          {file.path}
        </span>
        <span className="mono tnum" style={s.fileStat}>
          <span style={s.addText}>+{file.additions}</span>{" "}
          <span style={s.delText}>−{file.deletions}</span>
        </span>
        {topSeverity && (
          <span
            role="img"
            aria-label={t("diffViewer.hasFindings")}
            title={t("diffViewer.hasFindings")}
            style={findingDotFor(topSeverity)}
          />
        )}
        {commentCount > 0 && (
          <span
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-muted)" }}
          >
            <Icon.MessageSquare size={12} />
            {commentCount}
          </span>
        )}
      </div>
      {lineOutside && <LineOutsideNote line={focusNo} />}
      {open && (
        <div style={s.fileBody}>
          {lines.length === 0 ? (
            <div style={s.noDiff}>{t("diffViewer.noDiffText")}</div>
          ) : (
            lines.map((ln, i) => (
              <CodeLine
                key={i}
                ln={ln}
                path={file.path}
                threads={threadsForLine(ln, matched)}
                commenting={commenting}
                findings={findings}
                lineFindings={findingsForLine(ln, matchedFindings)}
                highlight={highlighted && lineShown && isNewSideLine(ln, focusNo)}
              />
            ))
          )}
          {commenting && commenting.showComments && <OutdatedComments threads={outdated} />}
          {findings && findings.show && <OutOfPatchFindings findings={outOfPatch} api={findings} />}
        </div>
      )}
    </div>
  );
}
