/* CiRunStatusBadge — the status of a CI run: running accent, succeeded ok, failed crit, skipped muted. */
"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { CiRunStatus } from "@devdigest/shared";
import { STATUS_COLORS } from "./constants";

export function CiRunStatusBadge({ status }: { status: CiRunStatus }) {
  const t = useTranslations("ci");
  const c = STATUS_COLORS[status];
  return (
    <Badge dot color={c.color} bg={c.bg}>
      {t(`runs.status.${status}`)}
    </Badge>
  );
}
