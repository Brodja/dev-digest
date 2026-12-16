import type { CSSProperties } from "react";

export const s = {
  root: { display: "flex", flexDirection: "column", gap: 8 },
  row: { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" },
  h1: { fontSize: 20, fontWeight: 700, letterSpacing: "-0.02em" },
  selected: { fontSize: 12.5, color: "var(--text-muted)" },
  end: { marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 },
  selectWrap: { minWidth: 240 },
  toggle: {
    display: "inline-flex",
    padding: 2,
    borderRadius: 7,
    border: "1px solid var(--border)",
    background: "var(--bg-hover)",
  },
  toggleBtn: {
    border: "none",
    padding: "4px 10px",
    borderRadius: 5,
    fontSize: 12.5,
    cursor: "pointer",
  },
  prNumber: { fontSize: 13, color: "var(--accent-text)" },
  prTitle: { fontSize: 14, color: "var(--text-primary)", overflowWrap: "anywhere", minWidth: 0 },
  meta: { display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "var(--text-muted)" },
} satisfies Record<string, CSSProperties>;
