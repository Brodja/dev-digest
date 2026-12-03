/* context-docs — pure helpers shared by the Project Context page and the Context tabs. */
import type { ContextDocType, ContextDocument } from "@devdigest/shared";

/** Group order on the page (AC-9). */
export const TYPE_ORDER: readonly ContextDocType[] = ["specs", "docs", "insights", "other"];

export interface DocGroup {
  type: ContextDocType;
  documents: ContextDocument[];
}

/** Non-empty groups in `TYPE_ORDER`, each sorted by path. */
export function groupDocuments(documents: readonly ContextDocument[]): DocGroup[] {
  return TYPE_ORDER.map((type) => ({
    type,
    documents: documents
      .filter((d) => d.type === type)
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  })).filter((g) => g.documents.length > 0);
}

/** Folder names that give a document its type (AC-6); mirrors the server's `TYPE_FOLDERS`. */
const TYPE_FOLDERS = ["specs", "docs", "insights"] as const satisfies readonly ContextDocType[];

/**
 * Document type by path, the discovery rule (AC-6): the nearest `specs`/`docs`/`insights` folder,
 * else a file named `INSIGHTS.md` → `insights`, else `other`. Mirrors `docTypeOf` in
 * server/src/modules/context/helpers.ts — change both together. Used for rows the listing lacks.
 */
export function docTypeOf(path: string): ContextDocType {
  const segs = path.split("/");
  for (let i = segs.length - 2; i >= 0; i--) {
    const seg = segs[i];
    const folder = TYPE_FOLDERS.find((t) => t === seg);
    if (folder) return folder;
  }
  return segs[segs.length - 1] === "INSIGHTS.md" ? "insights" : "other";
}

/** `docs/guide/b.md` → file name `b.md`, folder `docs/guide` ("" at the root). */
export function splitPath(path: string): { name: string; folder: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { name: path, folder: "" } : { name: path.slice(i + 1), folder: path.slice(0, i) };
}

/** Token counts with thousands separators, as on the design: 100328 → "100,328". */
export function formatTokens(n: number): string {
  return n.toLocaleString("en-US");
}

/** Badge colours per type, from the design-system tones; `other` stays neutral. */
export function badgeTone(type: ContextDocType, sev: Record<string, { c: string; bg: string }>) {
  const key = type === "specs" ? "INFO" : type === "docs" ? "SUGGESTION" : type === "insights" ? "WARNING" : null;
  const tone = key ? sev[key] : undefined;
  return tone ? { color: tone.c, bg: tone.bg } : {};
}
