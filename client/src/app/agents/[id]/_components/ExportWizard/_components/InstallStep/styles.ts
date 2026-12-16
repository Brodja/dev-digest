import type { CSSProperties } from "react";
import { STEP_MAX_WIDTH, STEP_PADDING } from "../../constants";

export const s = {
  wrap: { padding: STEP_PADDING, display: "flex", flexDirection: "column", gap: 16, maxWidth: STEP_MAX_WIDTH },
  cards: { display: "flex", flexDirection: "column", gap: 12 },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    padding: "18px 20px",
    borderRadius: 10,
    border: "1px solid var(--border-strong)",
    background: "var(--bg-elevated)",
    color: "var(--text-primary)",
    textAlign: "left",
    cursor: "pointer",
    width: "100%",
  },
  cardOn: { border: "1px solid var(--accent)", background: "var(--accent-bg)" },
  cardHead: { display: "flex", alignItems: "center", gap: 12 },
  cardIcon: { color: "var(--text-secondary)", flexShrink: 0, display: "grid", placeItems: "center" },
  cardIconOn: { color: "var(--accent-text)" },
  // Takes the free width, so the badge or the hint stands at the right edge of the card.
  cardTitle: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600 },
  cardHint: { fontSize: 12.5, color: "var(--text-secondary)", whiteSpace: "nowrap" },
  cardBody: { fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.5, overflowWrap: "anywhere" },
  done: { display: "flex", flexDirection: "column", gap: 10 },
  doneTitle: { fontSize: 15, fontWeight: 600, color: "var(--ok)", overflowWrap: "anywhere" },
  note: { fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 },
  error: { fontSize: 13, color: "var(--crit)", lineHeight: 1.5, overflowWrap: "anywhere" },
  zipDone: { fontSize: 13, color: "var(--ok)", overflowWrap: "anywhere" },
} satisfies Record<string, CSSProperties>;
