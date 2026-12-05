"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { Risk } from "@devdigest/shared";
import { SEVERITY_COLOR } from "../../constants";
import { s } from "./styles";

interface RiskItemProps {
  risk: Risk;
  /** A file reference was activated. */
  onOpenFile: (path: string) => void;
}

/** One risk: its title is a toggle for the explanation, each file reference opens that file. All text is model output: plain text only. */
export function RiskItem({ risk, onOpenFile }: RiskItemProps) {
  const t = useTranslations("brief");
  const [open, setOpen] = React.useState(false);
  const explanationId = React.useId();
  const Chevron = open ? Icon.ChevronDown : Icon.ChevronRight;

  return (
    <li style={s.item}>
      <Icon.AlertTriangle
        size={15}
        role="img"
        aria-label={t(`risks.severity.${risk.severity}`)}
        data-severity={risk.severity}
        style={{ ...s.icon, color: SEVERITY_COLOR[risk.severity] }}
      />
      <div style={s.body}>
        <button
          type="button"
          style={s.toggle}
          aria-expanded={open}
          aria-controls={explanationId}
          onClick={() => setOpen((v) => !v)}
        >
          <Chevron size={14} aria-hidden style={s.chevron} />
          <span>{risk.title}</span>
        </button>
        {open && (
          <p id={explanationId} style={s.explanation}>
            {risk.explanation}
          </p>
        )}
        <div style={s.refs}>
          {risk.file_refs.map((ref, j) => (
            <button key={`${ref}:${j}`} type="button" className="mono" style={s.ref} onClick={() => onOpenFile(ref)}>
              {ref}
            </button>
          ))}
        </div>
      </div>
    </li>
  );
}
