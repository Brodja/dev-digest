/* Step Target: GitHub Actions (the only target), the repository to export to, and the OpenRouter-only notice. */
"use client";

import { useTranslations } from "next-intl";
import { Badge, ErrorState, Icon, SelectInput, Skeleton } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import type { ExportWizardState } from "../../hooks/useExportWizard";
import { s } from "./styles";

export function TargetStep({ agent, wizard }: { agent: Agent; wizard: ExportWizardState }) {
  const t = useTranslations("ci");
  const { reposState, repos, repoId } = wizard;
  const label = t("exportWizard.repoLabel");

  let repoField;
  if (reposState.loading) {
    repoField = <Skeleton height={42} />;
  } else if (reposState.failed) {
    repoField = (
      <ErrorState
        title={t("exportWizard.reposError")}
        body={reposState.error?.message}
        onRetry={reposState.retry}
      />
    );
  } else if (repos.length === 0) {
    repoField = <div style={s.note}>{t("exportWizard.noRepo")}</div>;
  } else {
    repoField = (
      <SelectInput
        ariaLabel={label}
        value={repoId ?? ""}
        onChange={wizard.pickRepo}
        options={repos.map((r) => ({ value: r.id, label: r.name }))}
      />
    );
  }

  return (
    <div style={s.wrap}>
      <div style={s.cardRow}>
        <div style={s.card}>
          <span style={s.cardIcon}>
            <Icon.Workflow size={20} />
          </span>
          <div style={s.cardText}>
            <div style={s.cardTitle}>{t("exportWizard.targets.gha")}</div>
            <div style={s.cardDesc}>{t("exportWizard.targets.ghaDesc")}</div>
          </div>
          <Badge color="var(--accent-text)" bg="var(--accent-bg)">
            {t("exportWizard.recommended")}
          </Badge>
        </div>
      </div>
      <div style={s.field}>
        <div style={s.label}>{label}</div>
        {repoField}
      </div>
      {wizard.providerBlocked && (
        <div style={s.blocked}>{t("exportWizard.providerBlocked", { provider: agent.provider })}</div>
      )}
    </div>
  );
}
