/* useExportWizard — the state of the wizard while it is open: the step, the repository, one draft
   (settings, workflow text) per repository, and the preview of the current request. Nothing is stored elsewhere. */
"use client";

import React from "react";
import type { Agent } from "@devdigest/shared";
import { useActiveRepo } from "@/lib/repo-context";
import { useRepos } from "@/lib/hooks/core";
import { useCiPreview } from "@/lib/hooks/ci";
import { EXPORT_PROVIDER, LAST_STEP } from "../constants";
import {
  EMPTY_DRAFT,
  chosenFile,
  isEdited,
  previewRequest,
  workflowFile,
  workflowProblem,
  type RepoDraft,
  type Settings,
} from "../helpers";

export interface WizardStart {
  /** The repositories of the select; null = every imported one. */
  repos: { id: string; name: string }[] | null;
  initialRepoId: string | null;
}

export function useExportWizard(agent: Agent, start: WizardStart) {
  const [step, setStep] = React.useState(0);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [drafts, setDrafts] = React.useState<Record<string, RepoDraft>>({});
  const [chosenPath, setChosenPath] = React.useState<string | null>(null);

  const reposQuery = useRepos();
  const { repoId: activeRepoId } = useActiveRepo();

  const repos = React.useMemo(
    () => start.repos ?? (reposQuery.data ?? []).map((r) => ({ id: r.id, name: r.full_name })),
    [start.repos, reposQuery.data],
  );
  const reposState = {
    loading: start.repos === null && reposQuery.isPending,
    failed: start.repos === null && !reposQuery.data && reposQuery.isError,
    error: reposQuery.error,
    retry: () => void reposQuery.refetch(),
  };

  const repoId =
    [picked, start.initialRepoId, activeRepoId].find((id) => id !== null && repos.some((r) => r.id === id)) ??
    repos[0]?.id ??
    null;

  const providerBlocked = agent.provider !== EXPORT_PROVIDER;
  const draft = (repoId && drafts[repoId]) || EMPTY_DRAFT;
  const request = repoId ? previewRequest(repoId, draft) : null;
  const preview = useCiPreview(agent.id, request ?? { repo_id: "" }, step >= 1 && request !== null && !providerBlocked);

  const files = preview.data?.files ?? [];
  const generated = workflowFile(files)?.contents ?? null;
  const shownSettings: Settings | null =
    draft.settings ?? (preview.data ? { reopened: preview.data.reopened, post_as: preview.data.post_as } : null);
  const workflowText = draft.workflow ?? generated;
  const edited = isEdited(preview.data?.workflow_edited ?? false, draft.workflow, generated);

  const patchDraft = (next: RepoDraft) => {
    if (repoId) setDrafts((d) => ({ ...d, [repoId]: next }));
  };

  /** A changed setting writes both settings and drops the text: a new generated workflow. */
  const setSettings = (patch: Partial<Settings>) => {
    if (!shownSettings) return;
    patchDraft({ settings: { ...shownSettings, ...patch }, workflow: null });
  };
  const setWorkflowText = (text: string) => patchDraft({ settings: draft.settings, workflow: text });
  /** "Reset to generated": the API generates the text again, also for an edit of an earlier export. */
  const reset = () => {
    if (shownSettings) patchDraft({ settings: shownSettings, workflow: null });
  };

  const problem = workflowProblem(workflowText);

  const canContinue =
    step === 0
      ? repoId !== null && !providerBlocked
      : step < LAST_STEP && preview.isSuccess && problem === null;

  return {
    step,
    back: () => setStep((s) => Math.max(0, s - 1)),
    next: () => canContinue && setStep((s) => Math.min(LAST_STEP, s + 1)),
    canContinue,
    repos,
    reposState,
    repoId,
    pickRepo: setPicked,
    providerBlocked,
    preview,
    files,
    file: chosenFile(files, chosenPath),
    chooseFile: setChosenPath,
    shownSettings,
    workflowText,
    workflowProblem: problem,
    edited,
    setSettings,
    setWorkflowText,
    reset,
  };
}

export type ExportWizardState = ReturnType<typeof useExportWizard>;
