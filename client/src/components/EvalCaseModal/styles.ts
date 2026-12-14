import type { CSSProperties } from "react";

export const s = {
  focusWrap: { outline: "none" },
  center: { padding: 24, display: "flex", flexDirection: "column", gap: 12 },
  closeRow: { display: "flex", justifyContent: "flex-end" },
  message: { fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.5, padding: 24 },
} satisfies Record<string, CSSProperties>;
