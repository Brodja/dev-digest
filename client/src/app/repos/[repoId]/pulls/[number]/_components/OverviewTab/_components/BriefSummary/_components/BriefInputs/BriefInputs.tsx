"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { MissingInput, SpecSkipped, SpecUsed } from "@devdigest/shared";
import { s } from "./styles";

interface BriefInputsProps {
  missing: MissingInput[];
  used: SpecUsed[];
  skipped: SpecSkipped[];
}

function InputList({ label, items }: { label: string; items: { key: string; text: string }[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <div style={s.label}>{label}</div>
      <ul style={s.list}>
        {items.map((item) => (
          <li key={item.key} style={s.item}>
            {item.text}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What the generation had to do without, and which spec documents went in or were left out. */
export function BriefInputs({ missing, used, skipped }: BriefInputsProps) {
  const t = useTranslations("brief");
  if (missing.length === 0 && used.length === 0 && skipped.length === 0) return null;

  return (
    <div style={s.wrap}>
      <InputList
        label={t("inputs.missing")}
        items={missing.map((m) => ({
          key: `${m.input}:${m.reason}`,
          text: t("inputs.missingInput", { input: m.input, reason: m.reason }),
        }))}
      />
      <InputList
        label={t("inputs.specsUsed")}
        items={used.map((u) => ({
          key: u.path,
          text: t("inputs.specUsed", { path: u.path, tokens: u.tokens.toLocaleString("en-US") }),
        }))}
      />
      <InputList
        label={t("inputs.specsSkipped")}
        items={skipped.map((k) => ({
          key: k.path,
          text: t("inputs.specSkipped", { path: k.path, reason: k.reason }),
        }))}
      />
    </div>
  );
}
