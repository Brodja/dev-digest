import type { CSSProperties } from "react";

export const s = {
  meta: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
    marginTop: 14,
    paddingTop: 12,
    borderTop: "1px solid var(--border)",
    fontSize: 12,
    color: "var(--text-muted)",
  } satisfies CSSProperties,
  note: { fontSize: 12, color: "var(--text-muted)", margin: "10px 0 0" } satisfies CSSProperties,
} as const;
