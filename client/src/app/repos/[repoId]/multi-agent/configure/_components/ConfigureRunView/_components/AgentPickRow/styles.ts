import type { CSSProperties } from "react";

const base = {
  tile: {
    width: 30,
    height: 30,
    borderRadius: 7,
    display: "grid",
    placeItems: "center",
    background: "var(--accent-bg)",
    color: "var(--accent)",
    flexShrink: 0,
  },
  text: { display: "flex", flexDirection: "column", gap: 2, flex: 1, minWidth: 0 },
  nameRow: { display: "flex", alignItems: "center", gap: 8 },
  name: { fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" },
  tag: {
    fontSize: 10.5,
    padding: "1px 6px",
    borderRadius: 4,
    border: "1px solid var(--border)",
    color: "var(--text-muted)",
  },
  description: { fontSize: 12, color: "var(--text-secondary)", overflowWrap: "anywhere" },
  mean: { fontSize: 12, color: "var(--text-muted)", flexShrink: 0, whiteSpace: "nowrap" },
} satisfies Record<string, CSSProperties>;

export const s = {
  ...base,
  card: (ticked: boolean): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "12px 14px",
    borderRadius: 9,
    border: "1px solid " + (ticked ? "var(--accent)" : "var(--border)"),
    background: ticked ? "var(--accent-bg)" : "var(--bg-elevated)",
    cursor: "pointer",
  }),
};
