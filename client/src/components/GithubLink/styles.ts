import type { CSSProperties } from "react";

export const s = {
  link: { color: "var(--accent-text)", textDecoration: "underline", whiteSpace: "nowrap" },
} satisfies Record<string, CSSProperties>;
