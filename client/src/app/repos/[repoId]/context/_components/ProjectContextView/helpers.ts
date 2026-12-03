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
