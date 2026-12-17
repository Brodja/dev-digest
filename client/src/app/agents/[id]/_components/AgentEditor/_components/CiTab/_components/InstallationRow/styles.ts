import type { CSSProperties } from "react";

export const s = {
  row: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12,
    padding: "12px 14px",
    borderRadius: 10,
    border: "1px solid var(--border)",
    background: "var(--bg-surface)",
  },
  icon: { color: "var(--text-muted)", display: "grid", placeItems: "center" },
  repoBox: { flex: 1, minWidth: 160 },
  repo: { fontSize: 13.5, color: "var(--text-primary)", overflowWrap: "anywhere" },
  outdated: { marginTop: 2, fontSize: 12, color: "var(--warn)" },
  right: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, fontSize: 12.5, color: "var(--text-secondary)" },
  time: { whiteSpace: "nowrap", color: "var(--text-muted)" },
} satisfies Record<string, CSSProperties>;
