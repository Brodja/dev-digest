/* Step Install: a PR with the files, or a zip. A failure keeps the step, the inputs and both cards. */
"use client";

import type React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import { GithubLink } from "@/components/GithubLink";
import type { InstallMode, InstallState } from "../../hooks/useInstall";
import type { ExportWizardState } from "../../hooks/useExportWizard";
import { s } from "./styles";

interface ModeCardProps {
  mode: InstallMode;
  install: InstallState;
  icon: "GitPullRequest" | "Copy";
  title: string;
  /** At the right edge of the head: the badge or the hint. */
  aside: React.ReactNode;
  /** The text under the head. */
  children?: React.ReactNode;
}

/** One of the two ways to install; the chosen one is pressed. */
function ModeCard({ mode, install, icon, title, aside, children }: ModeCardProps) {
  const CardIcon = Icon[icon];
  const on = install.mode === mode;
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={install.busy}
      style={{ ...s.card, ...(on ? s.cardOn : null) }}
      onClick={() => install.setMode(mode)}
    >
      <span style={s.cardHead}>
        <span style={{ ...s.cardIcon, ...(on ? s.cardIconOn : null) }}>
          <CardIcon size={18} />
        </span>
        <span style={s.cardTitle}>{title}</span>
        {aside}
      </span>
      {children && <span style={s.cardBody}>{children}</span>}
    </button>
  );
}

export function InstallStep({ wizard, install }: { wizard: ExportWizardState; install: InstallState }) {
  const t = useTranslations("ci");
  const repo = wizard.repos.find((r) => r.id === wizard.repoId)?.name ?? "";
  const { outcome, error } = install;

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

  return (
    <div style={s.wrap}>
      <div style={s.cards}>
        <ModeCard
          mode="pr"
          install={install}
          icon="GitPullRequest"
          title={t("exportWizard.installCardTitle")}
          aside={
            <Badge color="var(--accent-text)" bg="var(--accent-bg)">
              {t("exportWizard.recommended")}
            </Badge>
          }
        >
          {t("exportWizard.installCardBody", { repo, count: wizard.files.length })}
        </ModeCard>
        <ModeCard
          mode="zip"
          install={install}
          icon="Copy"
          title={t("exportWizard.zipTitle")}
          aside={<span style={s.cardHint}>{t("exportWizard.zipHint")}</span>}
        />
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
