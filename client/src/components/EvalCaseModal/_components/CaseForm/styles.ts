import type { CSSProperties } from "react";

export const s = {
  body: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, padding: 24 },
  footer: { display: "flex", alignItems: "center", gap: 10 },
  grow: { flex: 1 },
  error: { fontSize: 13, color: "var(--crit)", padding: "0 24px 16px", overflowWrap: "anywhere" },
} satisfies Record<string, CSSProperties>;
