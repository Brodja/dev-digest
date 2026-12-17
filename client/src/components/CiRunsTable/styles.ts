import type { CSSProperties } from "react";

const cell = {
  padding: 8,
  borderBottom: "1px solid var(--border)",
  color: "var(--text-primary)",
  verticalAlign: "top",
  fontSize: 13,
} satisfies CSSProperties;

export const s = {
  scroll: { overflowX: "auto", border: "1px solid var(--border)", borderRadius: 10 },
  table: { width: "100%", tableLayout: "fixed", borderCollapse: "collapse", fontSize: 13 },
  th: {
    textAlign: "left",
    padding: 8,
    fontSize: 12,
    fontWeight: 700,
    color: "var(--text-muted)",
    borderBottom: "1px solid var(--border)",
    whiteSpace: "nowrap",
  },
  td: cell,
  tdNoWrap: { ...cell, whiteSpace: "nowrap" },
  tdWrap: { ...cell, overflowWrap: "anywhere" },
  part: { display: "inline-block", whiteSpace: "nowrap", marginRight: 6 },
  sub: { marginTop: 2, fontSize: 12, color: "var(--text-muted)" },
  reason: { marginTop: 4, fontSize: 12, color: "var(--text-secondary)", overflowWrap: "break-word" },
  verdict: { whiteSpace: "nowrap", fontWeight: 600 },
} satisfies Record<string, CSSProperties>;
