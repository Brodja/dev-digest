import type { CSSProperties } from "react";

export const s = {
  row: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1.4fr) 130px 40px repeat(3, minmax(90px, 1fr)) 50px 120px",
    alignItems: "center",
    gap: 12,
    padding: "10px 16px",
    border: "1px solid var(--border)",
    borderRadius: 10,
    background: "var(--bg-surface)",
    color: "var(--text-primary)",
    textDecoration: "none",
    fontSize: 13,
  },
  name: { fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  ranAt: { fontSize: 12, color: "var(--text-secondary)" },
} satisfies Record<string, CSSProperties>;
