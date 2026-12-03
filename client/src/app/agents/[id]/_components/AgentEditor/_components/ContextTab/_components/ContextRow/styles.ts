import type { CSSProperties } from "react";

export const s = {
  row: (attached: boolean, dragging: boolean, over: boolean, draggable: boolean): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 11,
    padding: "9px 12px",
    borderRadius: 7,
    border: "1px solid " + (over ? "var(--accent)" : "var(--border)"),
    background: attached ? "var(--bg-hover)" : "var(--bg-elevated)",
    opacity: dragging ? 0.4 : attached ? 1 : 0.8,
    cursor: draggable ? "grab" : "default",
  }),
  grip: (active: boolean): CSSProperties => ({
    display: "inline-flex",
    padding: 0,
    border: "none",
    background: "transparent",
    color: "var(--text-muted)",
    cursor: active ? "grab" : "default",
    opacity: active ? 1 : 0.5,
    flexShrink: 0,
  }),
  names: { display: "flex", flexDirection: "column", minWidth: 0, flex: 1 } satisfies CSSProperties,
  name: {
    fontSize: 12.5,
    fontWeight: 600,
    color: "var(--text-primary)",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  } satisfies CSSProperties,
  folder: { fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } satisfies CSSProperties,
  tokens: { fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" } satisfies CSSProperties,
  missing: { fontSize: 11, color: "var(--warn)", whiteSpace: "nowrap", cursor: "help" } satisfies CSSProperties,
  moves: { display: "inline-flex", gap: 2 } satisfies CSSProperties,
} as const;
