import type { CSSProperties } from "react";

export const s = {
  row: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "10px 14px",
    border: "1px solid var(--border)",
    borderRadius: 10,
    background: "var(--bg-surface)",
    cursor: "pointer",
  },
  icon: (color: string): CSSProperties => ({ display: "inline-flex", color, flexShrink: 0 }),
  main: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 },
  nameRow: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  name: { fontSize: 14, fontWeight: 600, color: "var(--text-primary)", overflowWrap: "anywhere" },
  tag: { fontSize: 11.5, fontWeight: 600, color: "var(--text-muted)", border: "1px solid var(--border)", borderRadius: 5, padding: "0 6px" },
  line: { fontSize: 12.5, color: "var(--text-secondary)", overflowWrap: "anywhere" },
  actions: { display: "inline-flex", gap: 2, flexShrink: 0 },
} satisfies Record<string, CSSProperties | ((c: string) => CSSProperties)>;
