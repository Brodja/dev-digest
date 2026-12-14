import type { CSSProperties } from "react";

export const s = {
  pane: { display: "flex", flexDirection: "column", gap: 10, minWidth: 0 },
  head: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  label: { fontSize: 12, fontWeight: 700, color: "var(--text-muted)", flex: 1 },
  problem: { fontSize: 12, color: "var(--crit)", overflowWrap: "anywhere" },
  last: {
    fontSize: 13,
    padding: "8px 12px",
    borderRadius: 8,
    background: "var(--bg-hover)",
    color: "var(--text-primary)",
    overflowWrap: "anywhere",
  },
  already: { fontSize: 13, color: "var(--warn)" },
} satisfies Record<string, CSSProperties>;
