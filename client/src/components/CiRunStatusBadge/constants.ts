import type { CiRunStatus } from "@devdigest/shared";

export const STATUS_COLORS: Record<CiRunStatus, { color: string; bg: string }> = {
  running: { color: "var(--accent-text)", bg: "var(--accent-bg)" },
  succeeded: { color: "var(--ok)", bg: "var(--ok-bg)" },
  failed: { color: "var(--crit)", bg: "var(--crit-bg)" },
  skipped: { color: "var(--text-secondary)", bg: "var(--bg-hover)" },
};
