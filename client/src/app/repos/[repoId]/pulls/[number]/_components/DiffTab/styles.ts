import type { CSSProperties } from "react";

const notice = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  fontSize: 12.5,
  color: "var(--text-secondary)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: "10px 12px",
  marginBottom: 12,
} satisfies CSSProperties;

/** Co-located styles for the DiffTab. */
export const s = {
  groups: { display: "flex", flexDirection: "column", gap: 14 } satisfies CSSProperties,
  controls: { display: "flex", alignItems: "center", gap: 6 } satisfies CSSProperties,
  notReviewed: notice,
  /** The path comes from the URL: it may be long, so it wraps anywhere. */
  notInDiff: { ...notice, overflowWrap: "anywhere" } satisfies CSSProperties,
} as const;
