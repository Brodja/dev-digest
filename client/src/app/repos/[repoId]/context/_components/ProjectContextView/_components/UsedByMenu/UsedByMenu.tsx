/* UsedByMenu — "Used by N agents" in the preview header (AC-50): a button that opens a list
   of the agents whose own list holds the document, each linking to its Context tab. Plain
   links, no router hook. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ContextUsedBy } from "@devdigest/shared";
import { s } from "./styles";

export function UsedByMenu({ usedBy }: { usedBy: readonly ContextUsedBy[] }) {
  const t = useTranslations("context");
  const [open, setOpen] = React.useState(false);
  return (
    <span style={s.wrap}>
      <button
        type="button"
        aria-expanded={open}
        disabled={usedBy.length === 0}
        onClick={() => setOpen((o) => !o)}
        style={s.button}
      >
        {t("usedBy.button", { count: usedBy.length })}
      </button>
      {open && usedBy.length > 0 && (
        <ul aria-label={t("usedBy.menuLabel")} style={s.menu}>
          {usedBy.map((u) => (
            <li key={u.agent_id}>
              <Link href={`/agents/${u.agent_id}?tab=context`} style={s.link}>
                {u.agent_name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
