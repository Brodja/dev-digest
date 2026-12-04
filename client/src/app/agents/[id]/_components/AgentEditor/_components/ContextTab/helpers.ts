import type { ContextDocument, ContextDocumentContent } from "@devdigest/shared";

/** A path's tokens when it is found in the repo: the listing first, else a C-4 check. */
function tokenMap(
  documents: readonly ContextDocument[],
  checks: ReadonlyMap<string, ContextDocumentContent | null | undefined>,
): Map<string, number> {
  const tokensOf = new Map<string, number>();
  for (const [path, check] of checks) if (check) tokensOf.set(path, check.tokens);
  for (const d of documents) tokensOf.set(d.path, d.tokens);
  return tokensOf;
}

/**
 * Footer T (AC-29): the tokens of the agent's own attached paths plus the inherited ones, each
 * path once, counting only paths found in the repo (listing or check).
 */
export function footerTokens(
  attached: readonly string[],
  inherited: readonly { path: string }[],
  documents: readonly ContextDocument[],
  checks: ReadonlyMap<string, ContextDocumentContent | null | undefined> = new Map(),
): number {
  const tokensOf = tokenMap(documents, checks);
  const unique = new Set([...attached, ...inherited.map((i) => i.path)]);
  let total = 0;
  for (const p of unique) total += tokensOf.get(p) ?? 0;
  return total;
}

/**
 * AC-56: the inherited documents that are not in the agent's own list and exist in the active
 * repo, each path once — how many and their tokens.
 */
export function inheritedSummary(
  attached: readonly string[],
  inherited: readonly { path: string }[],
  documents: readonly ContextDocument[],
  checks: ReadonlyMap<string, ContextDocumentContent | null | undefined> = new Map(),
): { count: number; tokens: number } {
  const tokensOf = tokenMap(documents, checks);
  const own = new Set(attached);
  const seen = new Set<string>();
  let count = 0;
  let tokens = 0;
  for (const { path } of inherited) {
    if (own.has(path) || seen.has(path)) continue;
    seen.add(path);
    const t = tokensOf.get(path);
    if (t === undefined) continue;
    count += 1;
    tokens += t;
  }
  return { count, tokens };
}
