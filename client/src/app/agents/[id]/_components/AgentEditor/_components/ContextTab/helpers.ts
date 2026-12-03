import type { ContextDocType, ContextDocument, ContextDocumentContent } from "@devdigest/shared";
import { docTypeOf, groupDocuments } from "@/lib/context-docs";

/** One row of the Context tab: an attached path (found in the repo or missing) or another document. */
export interface ContextRowData {
  path: string;
  attached: boolean;
  /** `false` → "not in <repo>"; `true` when the listing or a C-4 check has it. */
  found: boolean;
  type: ContextDocType;
  /** `null` while unknown (missing, or a truncated-listing check still loading). */
  tokens: number | null;
}

/**
 * The tab's one list (AC-19): the attached paths first in list order, found or missing, then the
 * other documents grouped by type and sorted by path. `checks` holds C-4 results for attached
 * paths absent from a truncated listing (document → found, `null` → missing, absent → loading).
 */
export function buildRows(
  attached: readonly string[],
  documents: readonly ContextDocument[],
  checks: ReadonlyMap<string, ContextDocumentContent | null | undefined> = new Map(),
): ContextRowData[] {
  const byPath = new Map(documents.map((d) => [d.path, d]));
  const attachedRows = attached.map((path): ContextRowData => {
    const doc = byPath.get(path);
    if (doc) return { path, attached: true, found: true, type: doc.type, tokens: doc.tokens };
    const check = checks.get(path);
    if (check) return { path, attached: true, found: true, type: check.type, tokens: check.tokens };
    // `undefined` = the check is still running: not reported as missing yet. The type comes from
    // the path by the discovery rule, so a missing `client/INSIGHTS.md` still reads as insights.
    return {
      path,
      attached: true,
      found: check === undefined && checks.has(path),
      type: docTypeOf(path),
      tokens: null,
    };
  });
  const own = new Set(attached);
  const others = groupDocuments(documents.filter((d) => !own.has(d.path))).flatMap((g) =>
    g.documents.map((d): ContextRowData => ({
      path: d.path,
      attached: false,
      found: true,
      type: d.type,
      tokens: d.tokens,
    })),
  );
  return [...attachedRows, ...others];
}

/** The list after ticking `path`: appended at the end. */
export function appendPath(paths: readonly string[], path: string): string[] {
  return paths.includes(path) ? [...paths] : [...paths, path];
}

/** The list after unticking `path`. */
export function removePath(paths: readonly string[], path: string): string[] {
  return paths.filter((p) => p !== path);
}

/** Move one entry from `from` to `to` (out-of-range → unchanged copy). */
export function movePath(paths: readonly string[], from: number, to: number): string[] {
  const next = [...paths];
  if (from === to || from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as string);
  return next;
}

/** Rows whose path contains `query`, ignoring letter case; a blank query keeps every row. */
export function filterRows(rows: readonly ContextRowData[], query: string): ContextRowData[] {
  const q = query.trim().toLowerCase();
  return q === "" ? [...rows] : rows.filter((r) => r.path.toLowerCase().includes(q));
}

/**
 * Footer T (AC-29): the tokens of the agent's own attached paths plus the inherited ones, each
 * path once, counting only paths found in the repo.
 */
export function footerTokens(
  attached: readonly string[],
  inherited: readonly { path: string }[],
  rows: readonly ContextRowData[],
  documents: readonly ContextDocument[],
): number {
  const tokensOf = new Map<string, number>();
  for (const d of documents) tokensOf.set(d.path, d.tokens);
  for (const r of rows) if (r.found && r.tokens !== null) tokensOf.set(r.path, r.tokens);
  const unique = new Set([...attached, ...inherited.map((i) => i.path)]);
  let total = 0;
  for (const p of unique) total += tokensOf.get(p) ?? 0;
  return total;
}
