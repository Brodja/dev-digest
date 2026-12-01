import type { CSSProperties } from "react";

export const s = {
  wrap: { overflowX: "auto" } satisfies CSSProperties,
  svg: { display: "block" } satisfies CSSProperties,
  legend: {
    display: "flex",
    flexWrap: "wrap",
    gap: 14,
    fontSize: 11,
    color: "var(--text-muted)",
    marginTop: 8,
    paddingLeft: 4,
  } satisfies CSSProperties,
} as const;
