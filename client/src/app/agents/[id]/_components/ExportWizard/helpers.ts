/* Pure parts of the wizard state (plan §6, "Wizard state"). */
import type { CiExportInput, CiPostAs, CiPreviewFile, CiPreviewInput } from "@devdigest/shared";
import { MANIFEST_DIR, WORKFLOW_MAX_LENGTH } from "./constants";

export interface Settings {
  reopened: boolean;
  post_as: CiPostAs;
}

/** What the user changed for one repository; null = not touched. */
export interface RepoDraft {
  settings: Settings | null;
  workflow: string | null;
}

export const EMPTY_DRAFT: RepoDraft = { settings: null, workflow: null };

/** The preview request: both settings go along only once the user has chosen them. */
export function previewRequest(repoId: string, draft: RepoDraft): CiPreviewInput {
  return draft.settings ? { repo_id: repoId, ...draft.settings } : { repo_id: repoId };
}

/** The only editable file of an export. */
export function workflowFile(files: readonly CiPreviewFile[]): CiPreviewFile | undefined {
  return files.find((f) => f.editable);
}

/** The file the user looks at: the chosen path, else the workflow, else the first. */
export function chosenFile(files: readonly CiPreviewFile[], path: string | null): CiPreviewFile | undefined {
  return files.find((f) => f.path === path) ?? workflowFile(files) ?? files[0];
}

/** The workflow was edited by hand: an earlier edit that the API reports, or a text that differs from the generated one. */
export function isEdited(workflowEdited: boolean, draftWorkflow: string | null, generated: string | null): boolean {
  return workflowEdited || (draftWorkflow !== null && draftWorkflow !== generated);
}

/** The body of export and zip (C-5): the settings and the text as shown. */
export function exportBody(repoId: string, settings: Settings, workflow: string): CiExportInput {
  return { repo_id: repoId, reopened: settings.reopened, post_as: settings.post_as, workflow };
}

/** `devdigest-ci-<slug>.zip`, the slug from the path of the manifest (the API's header is not readable by the browser). */
export function zipName(files: readonly CiPreviewFile[]): string {
  const manifest = files.find((f) => f.path.startsWith(MANIFEST_DIR) && f.path.endsWith(".yaml"));
  const slug = manifest ? manifest.path.slice(MANIFEST_DIR.length, -".yaml".length) : "agent";
  return `devdigest-ci-${slug}.zip`;
}

/** Save a Blob through an object URL and an <a download>, then revoke the URL. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export type WorkflowProblem = "empty" | "tooLong";

/** Why the workflow text cannot be exported; null when it can, or while there is no text yet. */
export function workflowProblem(text: string | null): WorkflowProblem | null {
  if (text === null) return null;
  if (text.trim() === "") return "empty";
  return text.length > WORKFLOW_MAX_LENGTH ? "tooLong" : null;
}
