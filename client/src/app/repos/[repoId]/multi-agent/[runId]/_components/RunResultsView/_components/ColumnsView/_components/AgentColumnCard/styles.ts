import type { CSSProperties } from "react";

const base = {
  card: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    border: "1px solid var(--border)",
    borderTop: "2px solid var(--accent)",
    borderRadius: 10,
    background: "var(--bg-elevated)",
  },
  head: { display: "flex", alignItems: "flex-start", gap: 8, padding: 12, borderBottom: "1px solid var(--border)" },
  tile: {
    width: 26,
    height: 26,
    borderRadius: 6,
    display: "grid",
    placeItems: "center",
    background: "var(--accent-bg)",
    color: "var(--accent)",
    flexShrink: 0,
  },
  headText: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 },
  name: { fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)", overflowWrap: "anywhere" },
  meta: { fontSize: 11.5, color: "var(--text-muted)" },
  noScore: { fontSize: 13, color: "var(--text-muted)", flexShrink: 0 },
  body: { flex: 1, padding: 12, display: "flex", flexDirection: "column", gap: 8, minWidth: 0 },
  empty: { fontSize: 12.5, color: "var(--text-muted)" },
  errorText: { fontSize: 12.5, color: "var(--crit)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  findingIcon: { flexShrink: 0, marginTop: 1 },
  findingText: { display: "flex", flexDirection: "column", gap: 2, minWidth: 0 },
  findingTitle: { fontSize: 12.5, color: "var(--text-primary)", overflowWrap: "break-word" },
  findingLoc: { fontSize: 11, color: "var(--text-muted)", overflowWrap: "anywhere" },
  foot: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "8px 12px",
    borderTop: "1px solid var(--border)",
  },
  footEnd: { marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-muted)" },
} satisfies Record<string, CSSProperties>;

export const s = {
  ...base,
  finding: (color: string): CSSProperties => ({
    display: "flex",
    gap: 7,
    padding: "6px 8px",
    borderLeft: `3px solid ${color}`,
    borderRadius: 4,
    background: "var(--bg-hover)",
  }),
};
