import type { CSSProperties } from "react";

export const s = {
  metric: { display: "flex", alignItems: "center", gap: 8 },
  bar: (barWidth?: number): CSSProperties =>
    barWidth === undefined ? { flex: 1, minWidth: 40 } : { flex: "none", width: barWidth },
} satisfies Record<string, CSSProperties | ((w?: number) => CSSProperties)>;
