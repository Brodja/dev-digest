import type { CSSProperties } from "react";

export const s = {
  skeleton: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  row: { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" } satisfies CSSProperties,
  stack: { display: "flex", flexDirection: "column", gap: 4 } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)", margin: 0 } satisfies CSSProperties,
  error: { fontSize: 13, color: "var(--crit)", margin: 0 } satisfies CSSProperties,
  detail: { fontSize: 12, color: "var(--text-muted)", margin: 0, overflowWrap: "anywhere" } satisfies CSSProperties,
  link: { fontSize: 13, color: "var(--accent-text)" } satisfies CSSProperties,
} as const;
