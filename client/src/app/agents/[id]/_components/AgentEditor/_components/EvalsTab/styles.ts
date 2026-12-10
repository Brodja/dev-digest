import type { CSSProperties } from "react";

export const s = {
  wrap: { maxWidth: 980, display: "flex", flexDirection: "column", gap: 24 },
  section: { display: "flex", flexDirection: "column", gap: 12 },
  sectionHead: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  h2: { fontSize: 16, fontWeight: 700, color: "var(--text-primary)" },
  spacer: { flex: 1 },
  link: { fontSize: 13, color: "var(--accent-text)" },
  note: { fontSize: 12.5, color: "var(--text-muted)", lineHeight: 1.5 },
  runStatus: { fontSize: 13, color: "var(--text-secondary)" },
  inlineError: { fontSize: 13, color: "var(--crit)", overflowWrap: "anywhere" },
  empty: { fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.5, padding: "16px 0" },
  rows: { display: "flex", flexDirection: "column", gap: 8 },
} satisfies Record<string, CSSProperties>;
