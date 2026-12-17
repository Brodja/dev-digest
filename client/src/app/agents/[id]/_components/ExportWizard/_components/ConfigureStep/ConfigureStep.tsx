/* Step Configure: triggers, the expected secrets, how results are posted. The controls are
   read-only while the workflow text is edited by hand. No statement whether a key is set (AC-23). */
"use client";

import { useTranslations } from "next-intl";
import { Badge, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { CiPostAs } from "@devdigest/shared";
import { GithubLink } from "@/components/GithubLink";
import { githubSecretsUrl } from "@/lib/github-urls";
import { POST_AS_VALUES } from "../../constants";
import type { ExportWizardState } from "../../hooks/useExportWizard";
import { FIXED_TRIGGERS, POST_AS_KEYS, REOPENED_TRIGGER, SECRETS } from "./constants";
import { s } from "./styles";

export function ConfigureStep({ wizard }: { wizard: ExportWizardState }) {
  const t = useTranslations("ci");
  const { shownSettings: settings, edited, preview } = wizard;
  const repo = wizard.repos.find((r) => r.id === wizard.repoId)?.name ?? "";

  if (!settings) {
    return (
      <div style={s.wrap}>
        {preview.isError ? (
          <ErrorState title={t("exportWizard.previewError")} body={preview.error.message} onRetry={() => void preview.refetch()} />
        ) : (
          <Skeleton height={200} />
        )}
      </div>
    );
  }

  const secretText = { OPENROUTER_API_KEY: t("exportWizard.openrouterSecret"), GITHUB_TOKEN: t("exportWizard.githubSecret") };

  return (
    <div style={s.wrap}>
      <div style={s.group}>
        <div style={s.label}>{t("exportWizard.triggerLabel")}</div>
        <div style={s.chips}>
          {FIXED_TRIGGERS.map((trigger) => (
            <span key={trigger} className="mono" style={{ ...s.chip, ...s.chipOn }}>
              <Icon.Check size={12} />
              {trigger}
            </span>
          ))}
          <button
            type="button"
            className="mono"
            aria-pressed={settings.reopened}
            disabled={edited}
            style={{ ...s.chip, ...(settings.reopened ? s.chipOn : null), ...(edited ? s.chipOff : s.chipBtn) }}
            onClick={() => wizard.setSettings({ reopened: !settings.reopened })}
          >
            {settings.reopened && <Icon.Check size={12} />}
            {REOPENED_TRIGGER}
          </button>
        </div>
      </div>

      <div style={s.group}>
        <div style={s.label}>{t("exportWizard.secretsLabel")}</div>
        <div style={s.box}>
          {SECRETS.map((name, i) => (
            <div key={name} style={{ ...s.secretRow, ...(i === SECRETS.length - 1 ? { borderBottom: "none" } : null) }}>
              <span className="mono" style={s.secretName}>
                {name}
              </span>
              <span style={s.secretText}>{secretText[name]}</span>
            </div>
          ))}
        </div>
        <div style={s.note}>
          {t("exportWizard.secretsNote")}{" "}
          <GithubLink href={githubSecretsUrl(repo)}>{t("exportWizard.secretsLink")}</GithubLink>
        </div>
      </div>

      <fieldset style={s.group}>
        <legend style={s.legend}>{t("exportWizard.postResultsLabel")}</legend>
        {POST_AS_VALUES.map((value: CiPostAs) => (
          <label key={value} style={{ ...s.radio, ...(edited && settings.post_as !== value ? s.radioDim : null) }}>
            <input
              type="radio"
              name="ci-post-as"
              value={value}
              checked={settings.post_as === value}
              disabled={edited}
              style={{ ...s.radioInput, ...(settings.post_as === value ? s.radioOn : null), ...(edited ? s.radioLocked : null) }}
              onChange={() => wizard.setSettings({ post_as: value })}
            />
            {t(`exportWizard.postAs.${POST_AS_KEYS[value]}`)}
            {value === "github_review" && (
              <Badge color="var(--accent-text)" bg="var(--accent-bg)">
                {t("exportWizard.recommended")}
              </Badge>
            )}
          </label>
        ))}
      </fieldset>

      {edited && (
        <div style={s.locked}>
          <span>{t("exportWizard.lockedNote")}</span>
          <button type="button" style={s.reset} onClick={wizard.reset}>
            {t("exportWizard.reset")}
          </button>
        </div>
      )}

      <div style={s.note}>{t("exportWizard.sharedNote")}</div>
      <div style={s.info}>
        <Icon.Info size={15} style={s.infoIcon} />
        <span>{t.rich("exportWizard.blockNote", { b: (chunks) => <strong>{chunks}</strong> })}</span>
      </div>

      {preview.isError && (
        <ErrorState title={t("exportWizard.previewError")} body={preview.error.message} onRetry={() => void preview.refetch()} />
      )}
    </div>
  );
}
