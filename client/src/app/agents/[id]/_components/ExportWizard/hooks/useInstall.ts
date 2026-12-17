/* useInstall — the last step: one request for the chosen card (PR or zip), a lock against a double click,
   the outcome of the last request. A new request clears the outcome of the one before. */
"use client";

import React from "react";
import type { Agent, CiExport } from "@devdigest/shared";
import { useCiExport, useCiZip } from "@/lib/hooks/ci";
import { exportBody, saveBlob, zipName } from "../helpers";
import type { ExportWizardState } from "./useExportWizard";

export type InstallMode = "pr" | "zip";
export type InstallOutcome = { kind: "pr"; result: CiExport } | { kind: "zip"; name: string };

export function useInstall(agent: Agent, wizard: ExportWizardState) {
  const [mode, setMode] = React.useState<InstallMode>("pr");
  const [outcome, setOutcome] = React.useState<InstallOutcome | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const lock = React.useRef(false);
  const exportPr = useCiExport(agent.id);
  const zip = useCiZip(agent.id);

  const install = () => {
    const { repoId, shownSettings, workflowText, files } = wizard;
    if (lock.current || !repoId || !shownSettings || workflowText === null) return;
    lock.current = true;
    setBusy(true);
    setOutcome(null);
    setError(null);
    const body = exportBody(repoId, shownSettings, workflowText);
    const done = {
      onError: (e: Error) => setError(e.message),
      onSettled: () => {
        lock.current = false;
        setBusy(false);
      },
    };
    if (mode === "pr") {
      exportPr.mutate(body, { ...done, onSuccess: (result) => setOutcome({ kind: "pr", result }) });
    } else {
      zip.mutate(body, {
        ...done,
        onSuccess: (blob) => {
          const name = zipName(files);
          saveBlob(blob, name);
          setOutcome({ kind: "zip", name });
        },
      });
    }
  };

  return { mode, setMode, outcome, error, busy, install };
}

export type InstallState = ReturnType<typeof useInstall>;
