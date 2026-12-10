import type { CSSProperties } from "react";

export const s = {
  pane: { display: "flex", flexDirection: "column", gap: 14, minWidth: 0 },
  banner: {
    fontSize: 13,
    lineHeight: 1.45,
    padding: "10px 12px",
    borderRadius: 8,
    background: "var(--bg-hover)",
    color: "var(--text-primary)",
    overflowWrap: "anywhere",
  },
  label: { fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 6 },
  diff: {
    margin: 0,
    maxHeight: 260,
    overflow: "auto",
    border: "1px solid var(--border)",
    borderRadius: 8,
    fontSize: 12,
    lineHeight: "18px",
    background: "var(--bg-surface)",
    padding: "8px 0",
  },
  line: { display: "block", padding: "0 12px", whiteSpace: "pre" },
  meta: { fontSize: 13, color: "var(--text-primary)", display: "flex", flexDirection: "column", gap: 10 },
  metaLabel: { fontSize: 12, fontWeight: 700, color: "var(--text-muted)" },
  metaBody: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
} satisfies Record<string, CSSProperties>;
