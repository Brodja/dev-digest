import type { CSSProperties } from "react";

const listLabel = {
  display: "flex",
  alignItems: "center",
  gap: 5,
  fontSize: 11,
  fontWeight: 700,
  marginBottom: 7,
  letterSpacing: "0.04em",
  textTransform: "uppercase",
} satisfies CSSProperties;

export const s = {
  skeleton: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)", margin: 0 } satisfies CSSProperties,
  stateRow: { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" } satisfies CSSProperties,
  link: { fontSize: 13, color: "var(--accent-text)" } satisfies CSSProperties,
  quote: {
    fontSize: 14,
    lineHeight: 1.5,
    fontStyle: "italic",
    color: "var(--text-primary)",
    margin: "0 0 14px",
  } satisfies CSSProperties,
  grid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18 } satisfies CSSProperties,
  inLabel: { ...listLabel, color: "var(--ok)" } satisfies CSSProperties,
  outLabel: { ...listLabel, color: "var(--text-muted)" } satisfies CSSProperties,
  list: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: 5,
  } satisfies CSSProperties,
  inItem: { fontSize: 12.5, lineHeight: 1.45, color: "var(--text-secondary)" } satisfies CSSProperties,
  outItem: { fontSize: 12.5, lineHeight: 1.45, color: "var(--text-muted)" } satisfies CSSProperties,
  footer: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    marginTop: 14,
    paddingTop: 12,
    borderTop: "1px solid var(--border)",
    fontSize: 12,
    color: "var(--text-muted)",
  } satisfies CSSProperties,
} as const;
