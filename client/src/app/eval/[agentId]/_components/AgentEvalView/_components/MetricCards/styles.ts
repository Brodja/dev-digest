import type { CSSProperties } from "react";

export const s = {
  grid: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 },
  card: { border: "1px solid var(--border)", borderRadius: 10, padding: "12px 14px", background: "var(--bg-surface)" },
  label: { fontSize: 11.5, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.05em" },
  line: { display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 8, marginTop: 6 },
  value: (color: string): CSSProperties => ({ fontSize: 26, fontWeight: 700, color }),
  delta: (color: string): CSSProperties => ({ fontSize: 12, fontWeight: 600, marginTop: 4, color }),
  sub: { fontSize: 12, color: "var(--text-muted)", marginTop: 2 },
} satisfies Record<string, CSSProperties | ((c: string) => CSSProperties)>;
