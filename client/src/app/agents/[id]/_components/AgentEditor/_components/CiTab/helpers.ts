import type { CiInstallation, CiRunList } from "@devdigest/shared";
import type { WizardStart } from "@/app/agents/[id]/_components/ExportWizard";

/** "Add to CI" and "Add repository": every imported repository, the active one picked. */
export function addStart(): WizardStart {
  return { repos: null, initialRepoId: null };
}

/** "Update CI config": only the exported repositories, the first outdated one picked, else the first. */
export function updateStart(installations: readonly CiInstallation[]): WizardStart {
  const picked = installations.find((i) => i.outdated) ?? installations[0];
  return {
    repos: installations.map((i) => ({ id: i.repo_id, name: i.repo })),
    initialRepoId: picked?.repo_id ?? null,
  };
}

/** The refresh names every repository of the workspace; the tab shows the ones this agent is exported to. */
export function errorsOfInstallations(
  errors: CiRunList["errors"],
  installations: readonly CiInstallation[] | undefined,
): CiRunList["errors"] {
  const repos = new Set((installations ?? []).map((i) => i.repo));
  return errors.filter((e) => repos.has(e.repo));
}
