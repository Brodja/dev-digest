import type { CSSProperties } from "react";

/** Co-located styles for the agent's Context tab (the list itself is styled by ContextChecklist). */
export const s = {
  wrap: { maxWidth: 760 } satisfies CSSProperties,
  inherited: { fontSize: 12.5, color: "var(--text-secondary)", margin: "10px 0 0" } satisfies CSSProperties,
  footer: { marginTop: 16, display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 } satisfies CSSProperties,
  total: { fontSize: 13, fontWeight: 600, color: "var(--text-primary)" } satisfies CSSProperties,
  note: { color: "var(--text-muted)" } satisfies CSSProperties,
  warn: {
    color: "var(--warn)",
    background: "var(--warn-bg)",
    borderRadius: 7,
    padding: "8px 10px",
    fontSize: 12.5,
  } satisfies CSSProperties,
} as const;
