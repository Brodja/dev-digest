import type { CSSProperties } from "react";

export const s = {
  page: { padding: "20px 28px 40px", maxWidth: 980, margin: "0 auto" },
  h1: { fontSize: 24, fontWeight: 700, letterSpacing: "-0.02em" },
  subtitle: { fontSize: 14, color: "var(--text-secondary)", marginTop: 4, marginBottom: 24 },
  section: { marginBottom: 28 },
  list: { display: "flex", flexDirection: "column", gap: 8 },
  empty: { fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.5 },
  skeletons: { display: "flex", flexDirection: "column", gap: 8 },
} satisfies Record<string, CSSProperties>;
