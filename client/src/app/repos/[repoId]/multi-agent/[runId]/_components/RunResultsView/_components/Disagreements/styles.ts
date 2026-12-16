import type { CSSProperties } from "react";

const base = {
  root: { display: "flex", flexDirection: "column", gap: 10, minWidth: 0 },
  switchRow: { display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--text-secondary)" },
  note: { fontSize: 13, color: "var(--text-muted)" },
  entry: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    padding: 12,
    border: "1px solid var(--border)",
    borderRadius: 9,
    background: "var(--bg-elevated)",
  },
  entryHead: { display: "flex", alignItems: "center", gap: 8, minWidth: 0 },
  loc: { fontSize: 12, color: "var(--text-muted)", overflowWrap: "anywhere" },
  title: { fontSize: 13, fontWeight: 600, color: "var(--text-primary)", overflowWrap: "anywhere" },
  cell: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    padding: 8,
    borderRadius: 7,
    background: "var(--bg-hover)",
    minWidth: 0,
  },
  agent: { fontSize: 12.5, fontWeight: 600, overflowWrap: "anywhere" },
  take: { display: "flex", flexDirection: "column", gap: 2, minWidth: 0 },
  sev: { display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" },
  takeTitle: { fontSize: 12, color: "var(--text-muted)", overflowWrap: "anywhere" },
  didNot: { fontSize: 12, color: "var(--text-muted)" },
} satisfies Record<string, CSSProperties>;

export const s = {
  ...base,
  cells: (k: number): CSSProperties => ({
    display: "grid",
    gridTemplateColumns: `repeat(${k}, minmax(180px, 1fr))`,
    gap: 8,
    overflowX: "auto",
  }),
  dot: (color: string): CSSProperties => ({
    width: 8,
    height: 8,
    borderRadius: "50%",
    background: color,
    flexShrink: 0,
  }),
};
