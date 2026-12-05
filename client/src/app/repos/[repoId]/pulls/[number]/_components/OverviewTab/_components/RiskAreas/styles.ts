import type { CSSProperties } from "react";

export const s = {
  skeleton: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)", margin: 0 } satisfies CSSProperties,
  list: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: 14,
  } satisfies CSSProperties,
  item: { display: "flex", alignItems: "flex-start", gap: 10 } satisfies CSSProperties,
  icon: { flexShrink: 0, marginTop: 2 } satisfies CSSProperties,
  body: { minWidth: 0 } satisfies CSSProperties,
  title: { fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)", overflowWrap: "anywhere" } satisfies CSSProperties,
  explanation: {
    fontSize: 12.5,
    lineHeight: 1.45,
    color: "var(--text-secondary)",
    margin: "3px 0 0",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  } satisfies CSSProperties,
  refs: { display: "flex", flexWrap: "wrap", gap: "2px 10px", marginTop: 5 } satisfies CSSProperties,
  ref: { fontSize: 12, color: "var(--text-muted)", overflowWrap: "anywhere" } satisfies CSSProperties,
} as const;
