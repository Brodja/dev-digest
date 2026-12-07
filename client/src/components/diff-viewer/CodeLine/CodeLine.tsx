/* CodeLine — one rendered diff line: gutter number, +/- sign, text, plus the
   hover "+" affordance, any anchored comment threads, and an inline composer. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { FindingRecord } from "@devdigest/shared";
import { commentTargetFor, type CommentThread, type DiffCommentApi, cs } from "../comments";
import { type Line } from "../helpers";
import type { DiffFindingsApi } from "../findings";
import { s, lineRowFor, lineSignFor, findingRowFor, findingLabelFor, findingCards, highlightRowFor } from "../styles";
import { highestSeverity } from "@/lib/counted-findings";
import { SEV, type Severity } from "@devdigest/ui";
import { CommentThreadView } from "../CommentThreadView";
import { InlineComposer } from "../InlineComposer";

export function CodeLine({
  ln,
  path,
  threads,
  commenting,
  findings,
  lineFindings = [],
  highlight = false,
}: {
  ln: Line;
  path: string;
  threads: CommentThread[];
  commenting?: DiffCommentApi;
  findings?: DiffFindingsApi;
  /** Counted findings anchored to this line. */
  lineFindings?: FindingRecord[];
  /** The focused line of a deep link: tinted, and scrolled to when it turns on. */
  highlight?: boolean;
}) {
  const t = useTranslations("shell");
  const [hover, setHover] = React.useState(false);
  const [composing, setComposing] = React.useState(false);
  const rowRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    // `?.` — jsdom and old engines have no scrollIntoView.
    if (highlight) rowRef.current?.scrollIntoView?.({ block: "center" });
  }, [highlight]);

  if (ln.kind === "hunk") {
    return (
      <div className="mono" style={s.hunk}>
        {ln.text}
      </div>
    );
  }

  const sign = ln.kind === "add" ? "+" : ln.kind === "del" ? "−" : "";
  const target = commenting?.canComment ? commentTargetFor(ln) : null;
  const showFindings = !!findings && findings.show && lineFindings.length > 0;
  const topSeverity = showFindings ? highestSeverity(lineFindings) : null;
  const showAdd = hover && !!target && !composing;
  const rowStyle = topSeverity
    ? findingRowFor(ln.kind, SEV[topSeverity as Severity]?.c ?? "var(--text-muted)")
    : lineRowFor(ln.kind);

  return (
    <div
      ref={rowRef}
      style={cs.rowWrap}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div style={highlight ? highlightRowFor(rowStyle) : rowStyle}>
        <span className="mono tnum" style={{ ...s.lineNo, position: "relative" }}>
          {showAdd && target && (
            <button
              type="button"
              title="Add a comment on this line"
              aria-label="Add a comment on this line"
              onClick={() => setComposing(true)}
              style={cs.addBtn}
            >
              +
            </button>
          )}
          {ln.newNo ?? ln.oldNo ?? ""}
        </span>
        <span className="mono" style={lineSignFor(ln.kind)}>
          {sign}
        </span>
        <span className="mono" style={s.lineText}>
          {ln.text || " "}
        </span>
        {topSeverity && (
          <span style={findingLabelFor(topSeverity)}>{t(`diffViewer.findingLabel.${topSeverity}`)}</span>
        )}
      </div>

      {findings && showFindings && (
        <div style={findingCards}>
          {lineFindings.map((f) => (
            <findings.Card
              key={f.id}
              finding={f}
              pending={findings.pendingId === f.id}
              onAction={(a) => findings.onAction(f, a)}
            />
          ))}
        </div>
      )}

      {commenting &&
        commenting.showComments &&
        threads.map((th) => (
          <CommentThreadView key={th.rootId} thread={th} commenting={commenting} path={path} />
        ))}

      {commenting && composing && target && (
        <InlineComposer
          commenting={commenting}
          path={path}
          line={target.line}
          side={target.side}
          onClose={() => setComposing(false)}
        />
      )}
    </div>
  );
}
