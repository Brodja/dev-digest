import type { IntentConfidence, IntentSource, PrIntentRecord } from '@devdigest/shared';
import { MAX_ITEM_CHARS, MAX_REF_LABEL_CHARS, MAX_SCOPE_ITEMS, MAX_SUMMARY_CHARS } from './constants.js';
import type { IntentClassification } from './prompt.js';

/**
 * Structural shape of a stored `pr_intent` row. Declared here (not imported
 * from db/rows) so the pure module stays free of db imports.
 */
export interface StoredIntent {
  prId: string;
  intent: string;
  inScope: string[];
  outOfScope: string[];
  confidence: IntentConfidence;
  missingContext: string[];
  sources: IntentSource[];
  headSha: string | null;
  provider: string | null;
  model: string | null;
  computedAt: Date;
}

export interface ConfidenceContext {
  bodyEmpty: boolean;
  filesEmpty: boolean;
}

const RANK: Record<IntentConfidence, number> = { low: 0, medium: 1, high: 2 };

function lower(a: IntentConfidence, b: IntentConfidence): IntentConfidence {
  return RANK[a] <= RANK[b] ? a : b;
}

const REF_KINDS: ReadonlySet<IntentSource['kind']> = new Set(['repo_file', 'github_ref', 'url']);

function isRef(s: IntentSource): boolean {
  return REF_KINDS.has(s.kind);
}

/** Code only ever lowers the model's confidence (plan 002 §6.1). */
export function capConfidence(
  model: IntentConfidence,
  sources: readonly IntentSource[],
  ctx: ConfidenceContext,
): IntentConfidence {
  const refs = sources.filter(isRef);
  const anyUsed = refs.some((s) => s.status === 'used' || s.status === 'truncated');
  if (ctx.bodyEmpty && !anyUsed) return 'low';
  const anyUnavailable = refs.some((s) => s.status === 'unavailable' || s.status === 'skipped');
  if (anyUnavailable || ctx.filesEmpty) return lower(model, 'medium');
  return model;
}

/** Code-derived missing-context lines, then the model's, deduped and capped. */
export function buildMissingContext(
  sources: readonly IntentSource[],
  ctx: ConfidenceContext,
  modelItems: readonly string[],
): string[] {
  const out: string[] = [];
  if (ctx.bodyEmpty) out.push('No PR description');
  if (ctx.filesEmpty) out.push('Changed-file list unavailable');
  for (const s of sources) {
    if (!isRef(s) || (s.status !== 'unavailable' && s.status !== 'skipped')) continue;
    out.push(`${s.kind} ${s.ref}: ${s.reason ?? 'unavailable'}`);
  }
  // A model line that retells a gap the code entries already name is noise.
  const known = sources.filter((s) => isRef(s) && (s.status === 'unavailable' || s.status === 'skipped')).map((s) => s.ref.toLowerCase()).filter((r) => r !== '');
  out.push(...modelItems.filter((m) => !known.some((r) => m.toLowerCase().includes(r))));
  return dedupe(out).slice(0, MAX_SCOPE_ITEMS);
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function cleanText(s: string, max: number): string {
  return s.replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function dedupe(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const it of items) {
    const key = it.toLowerCase();
    if (it === '' || seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

function cleanList(items: readonly string[], maxItems: number = MAX_SCOPE_ITEMS): string[] {
  return dedupe(items.map((i) => cleanText(i, MAX_ITEM_CHARS))).slice(0, maxItems);
}

/** Trim, strip control chars and apply the §6.8 caps. An empty `intent` means degenerate output. */
export function cleanClassification(raw: IntentClassification): IntentClassification {
  return {
    intent: cleanText(raw.intent, MAX_SUMMARY_CHARS),
    in_scope: cleanList(raw.in_scope),
    out_of_scope: cleanList(raw.out_of_scope),
    confidence: raw.confidence,
    missing_context: cleanList(raw.missing_context),
  };
}

/** Row → API record. `stale` only when both SHAs are known and differ. */
export function toIntentRecord(row: StoredIntent, currentHeadSha: string | null | undefined): PrIntentRecord {
  return {
    pr_id: row.prId,
    intent: row.intent,
    in_scope: row.inScope,
    out_of_scope: row.outOfScope,
    confidence: row.confidence,
    missing_context: row.missingContext,
    sources: row.sources,
    head_sha: row.headSha,
    provider: row.provider,
    model: row.model,
    computed_at: row.computedAt.toISOString(),
    stale: Boolean(row.headSha && currentHeadSha && row.headSha !== currentHeadSha),
  };
}

/** Origin + path only: query and fragment can hold tokens and are never stored or logged. */
export function displayUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`.slice(0, MAX_REF_LABEL_CHARS);
  } catch {
    return 'invalid url';
  }
}
