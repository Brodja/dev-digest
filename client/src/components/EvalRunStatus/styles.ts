import type { CSSProperties } from "react";

export const s = {
  failed: { color: "var(--crit)", fontWeight: 600 },
  partial: { color: "var(--warn)", fontWeight: 600 },
} satisfies Record<string, CSSProperties>;
