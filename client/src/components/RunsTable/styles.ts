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
    padding: "8px 10px",
    fontSize: 12,
    fontWeight: 700,
    color: "var(--text-muted)",
    borderBottom: "1px solid var(--border)",
    whiteSpace: "nowrap",
  },
  td: { padding: "8px 10px", borderBottom: "1px solid var(--border)", color: "var(--text-primary)", whiteSpace: "nowrap" },
  metric: { display: "flex", alignItems: "center", gap: 8, minWidth: 110 },
  metricBar: { flex: 1 },
  failed: { color: "var(--crit)", fontWeight: 600 },
  partial: { color: "var(--warn)", fontWeight: 600 },
} satisfies Record<string, CSSProperties>;
