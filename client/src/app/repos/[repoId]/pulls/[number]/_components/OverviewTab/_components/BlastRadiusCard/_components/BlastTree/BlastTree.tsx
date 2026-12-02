import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon, MonoLink } from "@devdigest/ui";
import type { DownstreamImpact } from "@devdigest/shared";
import { callerHref } from "../../helpers";
import { s } from "./styles";

interface BlastTreeProps {
  downstream: DownstreamImpact[];
  repoFullName: string | null;
  blobRef: string;
}

interface GroupBodyProps {
  group: DownstreamImpact;
  repoFullName: string | null;
  blobRef: string;
}

function GroupBody({ group, repoFullName, blobRef }: GroupBodyProps) {
  const t = useTranslations("blast");
  return (
    <div style={s.body}>
      <ul style={s.callers}>
        {group.callers.map((c, i) => {
          const href = callerHref(repoFullName, blobRef, c.file, c.line);
          const label = `${c.file}:${c.line}`;
          return (
            <li key={`${c.file}:${c.line}:${i}`} style={s.caller}>
              <Icon.CornerDownRight size={13} style={s.callerIcon} />
              {href ? <MonoLink href={href}>{label}</MonoLink> : <span className="mono">{label}</span>}
              <span className="mono" style={s.callerName}>
                {c.name}
              </span>
            </li>
          );
        })}
      </ul>
      {group.endpoints_affected.length > 0 && (
        <div style={s.chips} aria-label={t("endpoints")}>
          {group.endpoints_affected.map((e) => (
            <Badge key={e} mono icon="Globe" color="var(--accent-text)" bg="var(--accent-bg)">
              {e}
            </Badge>
          ))}
        </div>
      )}
      {group.crons_affected.length > 0 && (
        <div style={s.chips} aria-label={t("crons")}>
          {group.crons_affected.map((e) => (
            <Badge key={e} mono icon="Clock" color="var(--warn)" bg="var(--warn-bg)">
              {e}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}

export function BlastTree({ downstream, repoFullName, blobRef }: BlastTreeProps) {
  const t = useTranslations("blast");
  const [open, setOpen] = React.useState<ReadonlySet<string>>(
    () => new Set(downstream.slice(0, 1).map((d) => d.symbol)),
  );
  const toggle = (symbol: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(symbol)) next.add(symbol);
      return next;
    });

  return (
    <div style={s.list}>
      {downstream.map((group) => {
        const isOpen = open.has(group.symbol);
        return (
          <div key={group.symbol}>
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => toggle(group.symbol)}
              style={{ ...s.header, background: isOpen ? "var(--bg-hover)" : "transparent" }}
            >
              <Icon.ChevronRight size={13} style={{ ...s.chevron, transform: isOpen ? "rotate(90deg)" : "none" }} />
              <Icon.Code size={13} style={s.symbolIcon} />
              <span className="mono" style={s.symbol}>
                {group.symbol}
              </span>
              <span style={s.count}>{t("callerCount", { count: group.callers.length })}</span>
            </button>
            {isOpen && <GroupBody group={group} repoFullName={repoFullName} blobRef={blobRef} />}
          </div>
        );
      })}
    </div>
  );
}
