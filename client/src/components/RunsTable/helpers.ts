/* RunsTable/helpers.ts — pure: the two-run selection. */

/** Untick a ticked id; else add it, dropping the one ticked first when two are ticked. */
export function toggleSelected(sel: readonly string[], id: string): string[] {
  if (sel.includes(id)) return sel.filter((x) => x !== id);
  if (sel.length < 2) return [...sel, id];
  return [sel[1] as string, id];
}
