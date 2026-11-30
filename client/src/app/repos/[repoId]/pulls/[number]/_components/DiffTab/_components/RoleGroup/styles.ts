import type { CSSProperties } from "react";

/** Co-located styles for RoleGroup. */
export const s = {
  header: (expandable: boolean): CSSProperties => ({
    position: "sticky",
    top: 0,
    zIndex: 2,
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "8px 4px",
    background: "var(--bg-primary)",
    borderBottom: "1px solid var(--border)",
    cursor: expandable ? "pointer" : "default",
  }),
  chevron: (open: boolean): CSSProperties => ({
    color: "var(--text-muted)",
    transform: open ? "rotate(90deg)" : "none",
    transition: "transform .12s",
  }),
  chevronSlot: { width: 13, flexShrink: 0 } satisfies CSSProperties,
  square: (color: string): CSSProperties => ({
    width: 10,
    height: 10,
    borderRadius: 2,
    background: color,
    flexShrink: 0,
  }),
  label: { fontSize: 14, fontWeight: 700, color: "var(--text-primary)" } satisfies CSSProperties,
  desc: { fontSize: 12, color: "var(--text-muted)", flex: 1, minWidth: 0 } satisfies CSSProperties,
  findings: { fontSize: 12, fontWeight: 600, color: "var(--crit)" } satisfies CSSProperties,
  count: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  body: { paddingTop: 10 } satisfies CSSProperties,
} as const;
