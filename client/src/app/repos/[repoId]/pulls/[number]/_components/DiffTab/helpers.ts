/** Pure helpers for the DiffTab (Smart Diff). */
import type { PrFile, SmartDiff, SmartDiffRole } from "@devdigest/shared";
import type { FindingsIndex } from "@/lib/counted-findings";
import { ROLE_ORDER } from "./constants";

export interface FileGroup {
  role: SmartDiffRole;
  files: PrFile[];
}

/** Always 5 groups in display order. Membership = the server's role; data and
    order = `files`; a path the server did not classify falls into core. */
export function groupFiles(files: readonly PrFile[], smart: SmartDiff | undefined): FileGroup[] {
  const roleOf = new Map<string, SmartDiffRole>();
  for (const g of smart?.groups ?? []) for (const f of g.files) roleOf.set(f.path, g.role);
  const groups: FileGroup[] = ROLE_ORDER.map((role) => ({ role, files: [] }));
  for (const f of files) {
    const role = roleOf.get(f.path) ?? "core";
    groups.find((g) => g.role === role)!.files.push(f);
  }
  return groups;
}

/** Number of files (not findings) that carry at least one counted finding. */
export function filesWithFindings(files: readonly PrFile[], index: FindingsIndex): number {
  return files.filter((f) => (index.get(f.path)?.length ?? 0) > 0).length;
}

/** Counted findings sitting on the PR's own files (others do not count). */
export function countFindings(files: readonly PrFile[], index: FindingsIndex): number {
  return files.reduce((n, f) => n + (index.get(f.path)?.length ?? 0), 0);
}

/** Comments and findings share one toggle: unset means open once findings exist. */
export function commentsVisible(override: boolean | null, countedFindings: number): boolean {
  return override ?? countedFindings > 0;
}
