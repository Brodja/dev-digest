import type { CSSProperties } from "react";

export const s = {
  box: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "10px 12px",
    borderRadius: 8,
    border: "1px solid var(--border-strong)",
    background: "var(--bg-elevated)",
  },
  icon: { color: "var(--text-muted)", flexShrink: 0, pointerEvents: "none" },
  select: {
    flex: 1,
    minWidth: 0,
    appearance: "none",
    WebkitAppearance: "none",
    background: "transparent",
    border: "none",
    outline: "none",
    color: "var(--text-primary)",
    fontSize: 13.5,
    cursor: "pointer",
  },
} satisfies Record<string, CSSProperties>;
