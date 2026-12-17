import type { CSSProperties } from "react";

export const s = {
  focusWrap: { outline: "none" },
  steps: { padding: "16px 24px", borderBottom: "1px solid var(--border)" },
  footer: { display: "flex", alignItems: "center", gap: 12 },
  spacer: { flex: 1 },
} satisfies Record<string, CSSProperties>;
