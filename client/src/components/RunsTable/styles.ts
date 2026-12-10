import type { CSSProperties } from "react";

export const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 10 },
  head: { display: "flex", alignItems: "center", gap: 12 },
  title: { fontSize: 14, fontWeight: 700, color: "var(--text-primary)" },
  hint: { fontSize: 13, color: "var(--text-secondary)", flex: 1 },
  scroll: { overflowX: "auto", border: "1px solid var(--border)", borderRadius: 10 },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13 },
  th: {
    textAlign: "left",
    padding: "8px 8px",
    fontSize: 12,
    fontWeight: 700,
    color: "var(--text-muted)",
    borderBottom: "1px solid var(--border)",
    whiteSpace: "nowrap",
  },
  td: { padding: "8px 8px", borderBottom: "1px solid var(--border)", color: "var(--text-primary)", whiteSpace: "nowrap" },
  tdRan: { padding: "8px 8px", borderBottom: "1px solid var(--border)", color: "var(--text-primary)", whiteSpace: "nowrap", fontSize: 12 },
  tdModel: {
    padding: "8px 8px",
    borderBottom: "1px solid var(--border)",
    color: "var(--text-primary)",
    whiteSpace: "nowrap",
    maxWidth: 140,
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  // Compact mode (barWidth set, the Evals tab at 1440 px): a narrower Model cell and a Status
  // cell that wraps, so "Partial · 1 errored" takes two lines instead of widening the table.
  tdModelCompact: {
    padding: "8px 8px",
    borderBottom: "1px solid var(--border)",
    color: "var(--text-primary)",
    whiteSpace: "nowrap",
    maxWidth: 100,
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  tdStatusCompact: {
    padding: "8px 8px",
    borderBottom: "1px solid var(--border)",
    color: "var(--text-primary)",
    whiteSpace: "normal",
    maxWidth: 84,
  },
} satisfies Record<string, CSSProperties>;
