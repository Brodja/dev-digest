import type { CSSProperties } from "react";

export const s = {
  page: { padding: "28px 32px 44px", width: "100%" },
  head: { display: "flex", alignItems: "flex-start", gap: 16, marginBottom: 20 },
  titles: { flex: 1 },
  h1: { fontSize: 24, fontWeight: 700, letterSpacing: "-0.02em" },
  subtitle: { fontSize: 14, color: "var(--text-secondary)", marginTop: 4 },
  skeletons: { display: "flex", flexDirection: "column", gap: 8 },
} satisfies Record<string, CSSProperties>;
