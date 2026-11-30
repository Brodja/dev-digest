import type { CSSProperties } from "react";

export const s = {
  wrap: { width: "100%" } satisfies CSSProperties,
  toggle: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: 0,
    border: "none",
    background: "none",
    cursor: "pointer",
    fontSize: 12,
    color: "var(--text-muted)",
  } satisfies CSSProperties,
  panel: { display: "flex", flexDirection: "column", gap: 8, marginTop: 8 } satisfies CSSProperties,
  chips: { display: "flex", flexWrap: "wrap", gap: 8 } satisfies CSSProperties,
  missing: { margin: "6px 0 0", paddingLeft: 16, fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
} as const;
