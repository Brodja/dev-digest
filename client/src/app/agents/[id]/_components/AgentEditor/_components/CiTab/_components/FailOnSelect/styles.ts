import type { CSSProperties } from "react";

export const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 6, maxWidth: 360 },
  label: { fontSize: 13, fontWeight: 600, color: "var(--text-primary)" },
  note: { fontSize: 12.5, color: "var(--text-muted)", lineHeight: 1.5 },
  error: { fontSize: 12.5, color: "var(--crit)", lineHeight: 1.5, overflowWrap: "anywhere" },
} satisfies Record<string, CSSProperties>;
