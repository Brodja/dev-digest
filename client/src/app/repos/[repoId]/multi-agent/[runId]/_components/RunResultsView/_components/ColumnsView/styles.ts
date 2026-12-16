import type { CSSProperties } from "react";

/** Only the strip scrolls sideways; the page never does (plan §6, widths). */
export const s = {
  strip: { overflowX: "auto", maxWidth: "100%", paddingBottom: 6 },
  grid: (n: number): CSSProperties => ({
    display: "grid",
    gridTemplateColumns: `repeat(${n}, minmax(190px, 1fr))`,
    gap: 14,
    alignItems: "stretch",
  }),
} satisfies Record<string, CSSProperties | ((n: number) => CSSProperties)>;
