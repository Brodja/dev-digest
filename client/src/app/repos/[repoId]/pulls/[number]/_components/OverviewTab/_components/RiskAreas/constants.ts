import type { RiskSeverity } from "@devdigest/shared";

/** Icon colour per severity: high and medium use the finding colours, low stays neutral. */
export const SEVERITY_COLOR: Record<RiskSeverity, string> = {
  high: "var(--crit)",
  medium: "var(--warn)",
  low: "var(--text-muted)",
};
