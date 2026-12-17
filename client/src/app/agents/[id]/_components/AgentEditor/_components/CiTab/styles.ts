import type { CSSProperties } from "react";

export const s = {
  wrap: { maxWidth: 980, display: "flex", flexDirection: "column", gap: 20 },
  section: { display: "flex", flexDirection: "column", gap: 12 },
  head: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  h2: { fontSize: 16, fontWeight: 700, color: "var(--text-primary)" },
  spacer: { flex: 1 },
  rows: { display: "flex", flexDirection: "column", gap: 8 },
  addRepo: { height: 50, borderRadius: 10, border: "1px dashed var(--border)" },
  empty: { fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.5, padding: "8px 0" },
  skeletons: { display: "flex", flexDirection: "column", gap: 8 },
} satisfies Record<string, CSSProperties>;
