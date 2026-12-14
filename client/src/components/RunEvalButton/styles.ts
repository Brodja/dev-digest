import type { CSSProperties } from "react";

export const s = {
  wrap: { display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 },
  row: { display: "flex", alignItems: "center", gap: 10 },
  runStatus: { fontSize: 13, color: "var(--text-secondary)" },
  inlineError: { fontSize: 13, color: "var(--crit)", overflowWrap: "anywhere", textAlign: "right" },
  link: { fontSize: 13, color: "var(--accent-text)" },
} satisfies Record<string, CSSProperties>;
