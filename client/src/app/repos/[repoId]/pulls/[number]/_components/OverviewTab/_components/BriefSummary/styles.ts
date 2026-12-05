import type { CSSProperties } from "react";

export const s = {
  actions: { display: "flex", alignItems: "center", gap: 8 } satisfies CSSProperties,
  summary: {
    fontSize: 14,
    lineHeight: 1.55,
    color: "var(--text-primary)",
    margin: 0,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  } satisfies CSSProperties,
  skeleton: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  /** The skeleton under a verdict banner's title row (no section label above it). */
  bannerSkeleton: { display: "flex", flexDirection: "column", gap: 8, marginTop: 10 } satisfies CSSProperties,
} as const;
