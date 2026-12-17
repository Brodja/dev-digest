/* ExportWizard — "Export to CI": Target, Preview, Configure, Install. Rendered in a portal on <body>
   as EvalCaseModal; the state lives in useExportWizard while the wizard is open. */
"use client";

import React from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { Button, ExportWizardSteps, Modal } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { ConfigureStep } from "./_components/ConfigureStep";
import { InstallStep } from "./_components/InstallStep";
import { PreviewStep } from "./_components/PreviewStep";
import { TargetStep } from "./_components/TargetStep";
import { LAST_STEP, STEP_KEYS, WIDTH } from "./constants";
import { useExportWizard, type WizardStart } from "./hooks/useExportWizard";
import { useInstall } from "./hooks/useInstall";
import { s } from "./styles";

export interface ExportWizardProps {
  agent: Agent;
  start: WizardStart;
  onClose: () => void;
}

export function ExportWizard({ agent, start, onClose }: ExportWizardProps) {
  const t = useTranslations("ci");
  const wizard = useExportWizard(agent, start);
  const install = useInstall(agent, wizard);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => wrapRef.current?.focus(), []);

  const { step } = wizard;
  // While Install runs the wizard cannot be closed or left.
  const busy = install.busy;
  const prDone = install.outcome?.kind === "pr";
  const labels = STEP_KEYS.map((k) => t(`exportWizard.steps.${k}`));

  return createPortal(
    <div
      ref={wrapRef}
      tabIndex={-1}
      style={s.focusWrap}
      onKeyDown={(e) => {
        // Nothing behind the modal may see a key.
        e.stopPropagation();
        if (e.key === "Escape" && !busy) onClose();
      }}
    >
      <Modal
        width={WIDTH}
        title={t("exportWizard.title")}
        subtitle={t("exportWizard.subtitle", { agentName: agent.name })}
        onClose={busy ? undefined : onClose}
        footer={
          <div style={s.footer}>
            {step > 0 && !prDone && (
              <Button kind="secondary" icon="ChevronLeft" disabled={busy} onClick={wizard.back}>
                {t("exportWizard.back")}
              </Button>
            )}
            <span style={s.spacer} />
            {prDone ? (
              <Button kind="primary" onClick={onClose}>
                {t("exportWizard.close")}
              </Button>
            ) : step === LAST_STEP ? (
              <Button kind="primary" icon="Check" loading={busy} disabled={busy} onClick={install.install}>
                {busy ? t("exportWizard.installing") : t("exportWizard.install")}
              </Button>
            ) : (
              <Button kind="primary" iconRight="ArrowRight" disabled={!wizard.canContinue} onClick={wizard.next}>
                {t("exportWizard.continue")}
              </Button>
            )}
          </div>
        }
      >
        <div style={s.steps}>
          <ExportWizardSteps step={step} labels={labels} />
        </div>
        {step === 0 && <TargetStep agent={agent} wizard={wizard} />}
        {step === 1 && <PreviewStep wizard={wizard} />}
        {step === 2 && <ConfigureStep wizard={wizard} />}
        {step === 3 && <InstallStep wizard={wizard} install={install} />}
      </Modal>
    </div>,
    document.body,
  );
}
