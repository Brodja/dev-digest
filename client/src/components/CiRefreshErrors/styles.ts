import type { CSSProperties } from "react";

export const s = {
  box: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    padding: "10px 14px",
    marginBottom: 14,
    fontSize: 13,
    color: "var(--crit)",
    background: "var(--crit-bg)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    overflowWrap: "anywhere",
  },
} satisfies Record<string, CSSProperties>;
