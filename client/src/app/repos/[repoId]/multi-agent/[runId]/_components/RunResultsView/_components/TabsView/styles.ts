import type { CSSProperties } from "react";

const base = {
  root: { display: "flex", flexDirection: "column", gap: 14, minWidth: 0 },
  // The baseline is a shadow, not a border: a tab that overlaps a border by a negative margin
  // makes the strip scroll vertically too (overflow-x: auto turns overflow-y into auto).
  tabs: { display: "flex", gap: 2, overflowX: "auto", boxShadow: "inset 0 -1px 0 var(--border)" },
  panel: { display: "flex", flexDirection: "column", gap: 12, maxWidth: 820, minWidth: 0 },
  card: {
    display: "flex",
    alignItems: "flex-start",
    gap: 14,
    padding: 14,
    border: "1px solid var(--border)",
    borderLeft: "3px solid var(--accent)",
    borderRadius: 10,
    background: "var(--bg-elevated)",
  },
  noScore: { fontSize: 18, color: "var(--text-muted)", width: 44, textAlign: "center", flexShrink: 0 },
  main: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 },
  name: { fontSize: 15, fontWeight: 600, overflowWrap: "anywhere" },
  text: { fontSize: 13, color: "var(--text-secondary)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  errorText: { fontSize: 13, color: "var(--crit)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  side: { display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, fontSize: 12, color: "var(--text-muted)" },
  empty: { fontSize: 13, color: "var(--text-muted)" },
  findings: { display: "flex", flexDirection: "column", gap: 10 },
} satisfies Record<string, CSSProperties>;

export const s = {
  ...base,
  tab: (on: boolean): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "10px 14px",
    border: "none",
    background: "transparent",
    borderBottom: "2px solid " + (on ? "var(--accent)" : "transparent"),
    cursor: "pointer",
    whiteSpace: "nowrap",
    fontSize: 13.5,
    fontWeight: on ? 600 : 500,
    color: on ? "var(--text-primary)" : "var(--text-secondary)",
  }),
  tabScore: (color: string): CSSProperties => ({ fontSize: 12, fontWeight: 700, color }),
};
