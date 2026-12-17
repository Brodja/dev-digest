/** Verdicts and reasons that `ci.json` has a text for; any other value is printed as it came. */
export const KNOWN_VERDICTS = ["request_changes", "approve", "comment"] as const;
export const KNOWN_REASONS = ["agent_failed", "no_result", "invalid_result", "cancelled"] as const;

export const VERDICT_COLORS: Record<(typeof KNOWN_VERDICTS)[number], string> = {
  request_changes: "var(--crit)",
  approve: "var(--ok)",
  comment: "var(--warn)",
};

/** Column widths in px at 1440 px (plan §6); `null` = the rest, shared equally. */
export const WIDTHS = {
  page: { time: 132, pr: 72, verdict: 140, findings: 72, cost: 78, duration: 72, status: 140, job: 76, min: 1000 },
  tab: { time: 88, pr: 72, verdict: 140, findings: 72, cost: 78, duration: 72, status: 116, job: 76, min: 814 },
} as const;

export const SHORT_SHA = 7;
