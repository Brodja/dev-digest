/* Step Install: a PR with the files, or a zip. A failure keeps the step, the inputs and both cards. */
"use client";

import type React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import { GithubLink } from "@/components/GithubLink";
import type { InstallMode, InstallState } from "../../hooks/useInstall";
import type { ExportWizardState } from "../../hooks/useExportWizard";
import { s } from "./styles";

export function InstallStep({ wizard, install }: { wizard: ExportWizardState; install: InstallState }) {
  const t = useTranslations("ci");
  const repo = wizard.repos.find((r) => r.id === wizard.repoId)?.name ?? "";
  const { outcome, error, mode } = install;

  if (outcome?.kind === "pr") {
    const { result, pr_url } = outcome.result;
    return (
      <div style={s.wrap}>
        <div style={s.done}>
          <div style={s.doneTitle}>{t(`exportWizard.${result}`, { repo })}</div>
          {pr_url && <GithubLink href={pr_url}>{t("exportWizard.viewPr")}</GithubLink>}
          <div style={s.note}>{t("exportWizard.reminder")}</div>
        </div>
      </div>
    );
  }

  const card = (value: InstallMode, icon: "GitPullRequest" | "Copy", title: string, aside: React.ReactNode, body?: string) => {
    const I = Icon[icon];
    return (
      <button
        type="button"
        aria-pressed={mode === value}
        disabled={install.busy}
        style={{ ...s.card, ...(mode === value ? s.cardOn : null) }}
        onClick={() => install.setMode(value)}
      >
        <span style={s.cardHead}>
          <span style={{ ...s.cardIcon, ...(mode === value ? s.cardIconOn : null) }}>
            <I size={18} />
          </span>
          <span style={s.cardTitle}>{title}</span>
          {aside}
        </span>
        {body && <span style={s.cardBody}>{body}</span>}
      </button>
    );
  };

  return (
    <div style={s.wrap}>
      <div style={s.cards}>
        {card(
          "pr",
          "GitPullRequest",
          t("exportWizard.installCardTitle"),
          <Badge color="var(--accent-text)" bg="var(--accent-bg)">
            {t("exportWizard.recommended")}
          </Badge>,
          t("exportWizard.installCardBody", { repo, count: wizard.files.length }),
        )}
        {card("zip", "Copy", t("exportWizard.zipTitle"), <span style={s.cardHint}>{t("exportWizard.zipHint")}</span>)}
      </div>
      {outcome?.kind === "zip" && <div style={s.zipDone}>{t("exportWizard.zipDone", { name: outcome.name })}</div>}
      {error !== null && (
        <div role="alert" style={s.error}>
          {error}
        </div>
      )}
    </div>
  );
}
