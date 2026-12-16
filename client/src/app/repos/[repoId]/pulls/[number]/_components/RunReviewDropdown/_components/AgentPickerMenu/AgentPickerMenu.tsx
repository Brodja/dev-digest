/* AgentPickerMenu — the open menu of RunReviewDropdown. Mounted only while open, so
   each opening starts with the enabled agents ticked; after a failed launch, with the
   agents of that launch. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, Checkbox, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { useAgentPicker } from "@/lib/hooks/multi-agent";
import { formatSeconds } from "@/lib/run-format";
import { s } from "./styles";

export function AgentPickerMenu({
  warnMerged,
  busy,
  error,
  initialIds,
  onLaunch,
  onConfigure,
}: {
  warnMerged: boolean;
  busy: boolean;
  error: Error | null;
  /** The agents ticked at opening; null = the enabled ones. */
  initialIds: readonly string[] | null;
  onLaunch: (agentIds: string[]) => void;
  onConfigure: () => void;
}) {
  const t = useTranslations("runs");
  const tp = useTranslations("prReview");
  const { agents, rows, tickedIds, toggle, selectAll, clear } = useAgentPicker(initialIds);
  const none = tickedIds.length === 0;

  let listBody: React.ReactNode;
  if (agents.isLoading) {
    listBody = (
      <div style={s.list}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} height={26} />
        ))}
      </div>
    );
  } else if (agents.isError && !agents.data) {
    listBody = <ErrorState title={t("picker.agentsError")} onRetry={() => agents.refetch()} />;
  } else {
    listBody = (
      <div style={s.list}>
        {rows.map((r) => (
          <Checkbox
            key={r.id}
            checked={r.ticked}
            onChange={() => toggle(r.id)}
            ariaLabel={r.name}
            label={
              <span style={s.row}>
                <Icon.Cpu size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />
                <span style={s.name}>{r.name}</span>
                {!r.enabled && <span style={s.tag}>{t("picker.disabled")}</span>}
                <span style={s.time}>{formatSeconds(r.avgDurationMs)}</span>
              </span>
            }
          />
        ))}
      </div>
    );
  }

  return (
    <div style={s.menu}>
      {warnMerged && (
        <div style={s.warning}>
          <Icon.AlertTriangle size={13} style={{ color: "var(--warn)", flexShrink: 0 }} />
          {tp("runReview.mergedWarning")}
        </div>
      )}
      <div style={s.headingRow}>
        <span style={s.heading}>{t("picker.heading")}</span>
        <button type="button" style={s.link} onClick={none ? selectAll : clear}>
          {none ? t("picker.selectAll") : t("picker.clear")}
        </button>
      </div>

      {listBody}

      <div style={s.divider} />
      <Button
        kind="primary"
        size="md"
        icon="Users"
        full
        disabled={none || busy}
        onClick={() => onLaunch(tickedIds)}
      >
        {t("picker.run", { count: tickedIds.length })}
      </Button>
      {error && (
        <div role="alert" style={s.error}>
          {error.message}
        </div>
      )}
      <div style={s.divider} />
      <Link href="/agents" style={s.configure} onClick={onConfigure}>
        <Icon.Settings size={13} />
        {tp("runReview.configureAgents")}
      </Link>
    </div>
  );
}
