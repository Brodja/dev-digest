/* AgentPickRow — one agent card of Configure run; a click anywhere toggles it. */
"use client";

import { useTranslations } from "next-intl";
import { Checkbox, Icon } from "@devdigest/ui";
import { formatCost } from "@/components/RunCostBadge";
import type { PickerRow } from "@/lib/hooks/multi-agent";
import { formatSeconds } from "@/lib/run-format";
import { s } from "./styles";

export function AgentPickRow({ row, onToggle }: { row: PickerRow; onToggle: () => void }) {
  const t = useTranslations("runs");
  return (
    <div style={s.card(row.ticked)} onClick={onToggle}>
      {/* The wrapper stops the click, so one click on the box is one toggle. */}
      <span onClick={(e) => e.stopPropagation()}>
        <Checkbox checked={row.ticked} onChange={onToggle} ariaLabel={row.name} />
      </span>
      <span style={s.tile}>
        <Icon.Cpu size={15} />
      </span>
      <span style={s.text}>
        <span style={s.nameRow}>
          <span style={s.name}>{row.name}</span>
          {!row.enabled && <span style={s.tag}>{t("picker.disabled")}</span>}
        </span>
        {row.description && <span style={s.description}>{row.description}</span>}
      </span>
      <span style={s.mean}>
        {t("configure.mean", { time: formatSeconds(row.avgDurationMs), cost: formatCost(row.avgCostUsd) })}
      </span>
    </div>
  );
}
