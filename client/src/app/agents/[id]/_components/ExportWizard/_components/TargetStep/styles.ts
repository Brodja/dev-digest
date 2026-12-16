import type { CSSProperties } from "react";

export const s = {
  wrap: { padding: 24, display: "flex", flexDirection: "column", gap: 20 },
  cardRow: { width: "50%", minWidth: 260 },
  card: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 10,
    border: "1px solid var(--accent)",
    background: "var(--accent-bg)",
  },
  cardIcon: { color: "var(--accent-text)", display: "grid", placeItems: "center" },
  cardText: { flex: 1, minWidth: 0 },
  cardTitle: { fontSize: 14, fontWeight: 600, color: "var(--text-primary)" },
  cardDesc: { fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 },
  field: { display: "flex", flexDirection: "column", gap: 6 },
  label: { fontSize: 13, fontWeight: 600, color: "var(--text-primary)" },
  note: { fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 },
  blocked: { fontSize: 13, color: "var(--warn)", lineHeight: 1.5 },
  skeletons: { display: "flex", flexDirection: "column", gap: 8 },
} satisfies Record<string, CSSProperties>;
