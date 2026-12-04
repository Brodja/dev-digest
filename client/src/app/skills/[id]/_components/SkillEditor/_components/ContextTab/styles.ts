import type { CSSProperties } from "react";

/** Co-located styles for the skill's Context tab (the list itself is styled by ContextChecklist). */
export const s = {
  wrap: { maxWidth: 760 } satisfies CSSProperties,
  serial: { marginTop: 18 } satisfies CSSProperties,
  serialLabel: { fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", margin: "0 0 6px" } satisfies CSSProperties,
  pre: {
    margin: 0,
    padding: "10px 12px",
    borderRadius: 7,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
    color: "var(--text-primary)",
    fontSize: 12,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  } satisfies CSSProperties,
} as const;
