/* PrSelect — a native <select> of the repository's pull requests, newest first. */
"use client";

import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { PrMeta } from "@devdigest/shared";
import { s } from "./styles";

export function PrSelect({
  pulls,
  value,
  onChange,
}: {
  pulls: PrMeta[];
  /** The picked PR number as text, "" when none. */
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("runs");
  return (
    <div style={s.box}>
      <Icon.GitPullRequest size={15} style={s.icon} />
      <select
        aria-label={t("configure.stepPr")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={s.select}
      >
        <option value="">{t("configure.selectPr")}</option>
        {pulls.map((p) => (
          <option key={p.number} value={String(p.number)}>
            {t("configure.prOption", { number: p.number, title: p.title })}
          </option>
        ))}
      </select>
      <Icon.ChevronDown size={14} style={s.icon} />
    </div>
  );
}
