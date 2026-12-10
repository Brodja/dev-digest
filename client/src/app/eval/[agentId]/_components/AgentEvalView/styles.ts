import type { CSSProperties } from "react";

export const s = {
  page: { padding: "20px 28px 40px", maxWidth: 980, margin: "0 auto", display: "flex", flexDirection: "column", gap: 20 },
  back: { display: "inline-flex", alignItems: "center", gap: 4, fontSize: 13, color: "var(--text-secondary)" },
  head: { display: "flex", alignItems: "flex-start", gap: 14, flexWrap: "wrap" },
  headText: { flex: 1, minWidth: 240 },
  titleLine: { display: "flex", alignItems: "center", gap: 10, marginTop: 8, flexWrap: "wrap" },
  h1: { fontSize: 24, fontWeight: 700, letterSpacing: "-0.02em" },
  subtitle: { fontSize: 14, color: "var(--text-secondary)", marginTop: 4 },
  actions: { display: "flex", alignItems: "flex-start", gap: 10 },
  skeletons: { display: "flex", flexDirection: "column", gap: 12 },
  notFound: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 12 },
  notFoundTitle: { fontSize: 20, fontWeight: 700 },
  link: { fontSize: 14, color: "var(--accent-text)" },
  empty: { fontSize: 14, color: "var(--text-secondary)" },
} satisfies Record<string, CSSProperties>;
