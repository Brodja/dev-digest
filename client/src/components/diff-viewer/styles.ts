import type { CSSProperties } from "react";
import { SEV, type Severity } from "@devdigest/ui";
import type { Line } from "./helpers";

/** Co-located styles for the DiffViewer (extracted from inline styles). */
export const s = {
  list: { display: "flex", flexDirection: "column", gap: 10 } satisfies CSSProperties,
  empty: { padding: "24px", fontSize: 14, color: "var(--text-muted)", textAlign: "center" } satisfies CSSProperties,
  fileCard: {
    border: "1px solid var(--border)",
    borderRadius: 7,
    overflow: "hidden",
    background: "var(--bg-elevated)",
    scrollMarginTop: 56, // keeps a focused card clear of the sticky group header
  } satisfies CSSProperties,
  lineOutside: {
    padding: "6px 12px",
    fontSize: 12.5,
    color: "var(--text-secondary)",
    borderTop: "1px solid var(--border)",
    background: "var(--accent-bg)",
  } satisfies CSSProperties,
  fileHeader: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "10px 12px",
    cursor: "pointer",
  } satisfies CSSProperties,
  fileIcon: { color: "var(--text-muted)" } satisfies CSSProperties,
  filePath: {
    fontSize: 13,
    fontWeight: 500,
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  fileStat: { fontSize: 12 } satisfies CSSProperties,
  addText: { color: "var(--code-add-text)" } satisfies CSSProperties,
  delText: { color: "var(--code-del-text)" } satisfies CSSProperties,
  fileBody: {
    borderTop: "1px solid var(--border)",
    padding: "8px 0",
    background: "var(--bg-surface)",
  } satisfies CSSProperties,
  noDiff: {
    padding: "14px 18px",
    fontSize: 13,
    color: "var(--text-muted)",
    textAlign: "center",
  } satisfies CSSProperties,
  hunk: {
    fontSize: 12,
    lineHeight: "20px",
    color: "var(--accent-text)",
    background: "var(--accent-bg)",
    padding: "0 14px",
  } satisfies CSSProperties,
  lineNo: {
    width: 44,
    textAlign: "right",
    padding: "0 10px 0 0",
    color: "var(--text-muted)",
    userSelect: "none",
    flexShrink: 0,
  } satisfies CSSProperties,
  lineText: {
    flex: 1,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    color: "var(--text-primary)",
    paddingRight: 12,
  } satisfies CSSProperties,
} as const;

/** Chevron rotates 90deg when the file card is open. */
export function chevronFor(open: boolean): CSSProperties {
  return {
    color: "var(--text-muted)",
    transform: open ? "rotate(90deg)" : "none",
    transition: "transform .12s",
  };
}

/** Row background per line kind (add/del tinted, others transparent). */
export function lineRowFor(kind: Line["kind"]): CSSProperties {
  const background = kind === "add" ? "var(--code-add)" : kind === "del" ? "var(--code-del)" : "transparent";
  return { display: "flex", alignItems: "stretch", fontSize: 13, lineHeight: "20px", background };
}

/** Row of the focused line (deep link): accent tint and outline over the kind tint; no layout shift. */
export function highlightRowFor(base: CSSProperties): CSSProperties {
  return { ...base, background: "var(--accent-bg)", outline: "1px solid var(--accent)", outlineOffset: -1 };
}

/** Gutter sign colour per line kind. */
export function lineSignFor(kind: Line["kind"]): CSSProperties {
  return {
    width: 14,
    textAlign: "center",
    color: kind === "add" ? "var(--code-add-text)" : kind === "del" ? "var(--code-del-text)" : "var(--text-muted)",
    flexShrink: 0,
  };
}

/** Row tint per line kind plus a left severity stripe (inset, no layout shift). */
export function findingRowFor(kind: Line["kind"], sevColor: string): CSSProperties {
  return { ...lineRowFor(kind), boxShadow: `inset 3px 0 0 ${sevColor}`, position: "relative" };
}

/** Right-aligned severity label on a line that has findings. */
export function findingLabelFor(severity: string): CSSProperties {
  const c = SEV[severity as Severity]?.c ?? "var(--text-muted)";
  return {
    alignSelf: "center",
    flexShrink: 0,
    margin: "0 12px 0 8px",
    fontSize: 11,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    color: c,
  };
}

/** Severity dot beside a file's comment counter. */
export function findingDotFor(severity: string): CSSProperties {
  return {
    width: 8,
    height: 8,
    borderRadius: "50%",
    flexShrink: 0,
    background: SEV[severity as Severity]?.c ?? "var(--text-muted)",
  };
}

/** Rail for finding cards under a line (aligned like comment threads). */
export const findingCards = {
  margin: "6px 14px 8px 58px",
  display: "flex",
  flexDirection: "column",
  gap: 8,
} satisfies CSSProperties;
