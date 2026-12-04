import type { CSSProperties } from "react";

export const s = {
  wrap: { position: "relative", display: "inline-block" } satisfies CSSProperties,
  button: {
    fontSize: 11,
    color: "var(--text-secondary)",
    background: "transparent",
    border: "1px solid var(--border-strong)",
    borderRadius: 6,
    padding: "2px 8px",
    cursor: "pointer",
  } satisfies CSSProperties,
  menu: {
    position: "absolute",
    right: 0,
    top: "calc(100% + 4px)",
    zIndex: 10,
    listStyle: "none",
    margin: 0,
    padding: 6,
    minWidth: 180,
    background: "var(--bg-surface)",
    border: "1px solid var(--border-strong)",
    borderRadius: 8,
    boxShadow: "var(--shadow-drawer)",
  } satisfies CSSProperties,
  link: { display: "block", padding: "4px 8px", fontSize: 13, color: "var(--accent)" } satisfies CSSProperties,
} as const;
