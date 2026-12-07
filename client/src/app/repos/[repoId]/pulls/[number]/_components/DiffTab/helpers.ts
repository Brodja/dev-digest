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

/** A Files changed deep link that names a changed file; `line` null = the whole file. */
export interface FocusTarget {
  path: string;
  line: number | null;
}

/** What the `file` / `line` URL parameters resolve to: a target, a file the PR does not change, or nothing. */
export type ParsedFocus = FocusTarget | { unknown: string } | null;

/**
 * Reads the `file` and `line` URL parameters (untrusted). `file` counts only on an exact match
 * with a changed file, otherwise it is returned as `unknown` for a plain-text notice. `line`
 * counts only as a whole number of 0 or more (digits only); anything else acts as if absent.
 */
export function parseFocus(
  file: string | null | undefined,
  line: string | null | undefined,
  files: readonly PrFile[],
): ParsedFocus {
  if (!file) return null;
  if (!files.some((f) => f.path === file)) return { unknown: file };
  const n = line != null && /^\d+$/.test(line) ? Number(line) : NaN;
  return { path: file, line: Number.isSafeInteger(n) ? n : null };
}

/** Comments and findings share one toggle: unset means open once findings exist. */
export function commentsVisible(override: boolean | null, countedFindings: number): boolean {
  return override ?? countedFindings > 0;
}
