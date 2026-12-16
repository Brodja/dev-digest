/* RunStatusBadge — the status of one agent run: running accent, done ok, failed crit, cancelled muted. */
"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { AgentColumn } from "@devdigest/shared";

const LOOK: Record<AgentColumn["status"], { color: string; bg: string }> = {
  running: { color: "var(--accent)", bg: "var(--accent-bg)" },
  done: { color: "var(--ok)", bg: "var(--ok-bg)" },
  failed: { color: "var(--crit)", bg: "var(--crit-bg)" },
  cancelled: { color: "var(--text-muted)", bg: "var(--bg-hover)" },
};

export function RunStatusBadge({ status }: { status: AgentColumn["status"] }) {
  const t = useTranslations("runs");
  return (
    <Badge dot color={LOOK[status].color} bg={LOOK[status].bg}>
      {t(`status.${status}`)}
    </Badge>
  );
}
