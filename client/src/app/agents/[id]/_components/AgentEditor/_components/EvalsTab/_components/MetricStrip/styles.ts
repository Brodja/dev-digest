import type { CSSProperties } from "react";

export const s = {
  strip: { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 },
  card: { border: "1px solid var(--border)", borderRadius: 10, padding: "12px 14px", background: "var(--bg-surface)" },
  label: { fontSize: 12, fontWeight: 700, letterSpacing: "0.07em", color: "var(--text-muted)", marginBottom: 6 },
  value: (color: string): CSSProperties => ({ fontSize: 24, fontWeight: 700, color }),
  delta: (color: string): CSSProperties => ({ fontSize: 12, fontWeight: 600, marginTop: 4, color }),
  sub: { fontSize: 12, color: "var(--text-muted)", marginTop: 4 },
} satisfies Record<string, CSSProperties | ((c: string) => CSSProperties)>;
