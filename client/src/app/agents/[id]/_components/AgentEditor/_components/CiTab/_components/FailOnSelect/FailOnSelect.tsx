/* "Fail CI on" — saved at once. The value is the level being saved, else the stored one:
   no local copy, so a failed save shows the stored level again. */
"use client";

import { useTranslations } from "next-intl";
import { SelectInput } from "@devdigest/ui";
import type { Agent, CiFailOn } from "@devdigest/shared";
import { useSetCiFailOn } from "@/lib/hooks/ci";
import { CI_FAIL_ON_VALUES } from "../../constants";
import { s } from "./styles";

export function FailOnSelect({ agent }: { agent: Agent }) {
  const t = useTranslations("ci");
  const save = useSetCiFailOn(agent.id);
  const value = save.isPending ? save.variables : agent.ci_fail_on;
  const label = t("ciTab.failOn.label");

  return (
    <div style={s.wrap}>
      <div style={s.label}>{label}</div>
      <SelectInput
        mono={false}
        ariaLabel={label}
        value={value}
        onChange={(v) => save.mutate(v as CiFailOn)}
        options={CI_FAIL_ON_VALUES.map((v) => ({ value: v, label: t(`ciTab.failOn.${v}`) }))}
      />
      <div style={s.note}>{t("ciTab.failOn.note")}</div>
      {save.isError && (
        <div role="alert" style={s.error}>
          {t("ciTab.failOn.error", { message: save.error.message })}
        </div>
      )}
    </div>
  );
}
