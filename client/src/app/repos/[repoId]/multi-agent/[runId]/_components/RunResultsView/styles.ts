import type { CSSProperties } from "react";

export const s = {
  page: { padding: "24px 32px 44px", display: "flex", flexDirection: "column", gap: 20, minWidth: 0 },
  link: { fontSize: 14, color: "var(--accent-text)" },
} satisfies Record<string, CSSProperties>;
