import type { ContextDocType } from '@devdigest/shared';
import { DEFAULT_ROOTS, SKIP_DIRS, TYPE_FOLDERS } from './constants.js';

/** The globs in use: the configured ones, else the defaults (AC-2). */
export function resolveRoots(configured: readonly string[]): string[] {
  return configured.length > 0 ? [...configured] : [...DEFAULT_ROOTS];
}

/**
 * Compile a glob to a RegExp over `/`-separated repo-relative paths.
 * Supports `**` (any depth; `**\/` may match nothing), `*`, `?` and `{a,b}`;
 * every other character, dots included, is literal.
 */
export function compileGlob(glob: string): RegExp {
  let re = '';
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '{') {
      braces++;
      re += '(?:';
    } else if (c === '}' && braces > 0) {
      braces--;
      re += ')';
    } else if (c === ',' && braces > 0) {
      re += '|';
    } else {
      re += c.replace(/[.+^$()|[\]\\{}]/g, '\\$&');
    }
  }
  while (braces-- > 0) re += ')';
  return new RegExp(`^${re}$`);
}

/** True when a path has a skipped folder segment (AC-3). Last segment is the file. */
export function hasSkippedSegment(path: string): boolean {
  return path.split('/').slice(0, -1).some((seg) => SKIP_DIRS.includes(seg));
}

/** True when some root glob matches the path. */
export function isDocumentPath(path: string, matchers: readonly RegExp[]): boolean {
  return !hasSkippedSegment(path) && matchers.some((m) => m.test(path));
}

/** Document type (AC-6): nearest specs/docs/insights folder, else INSIGHTS.md, else other. */
export function docTypeOf(path: string): ContextDocType {
  const segs = path.split('/');
  for (let i = segs.length - 2; i >= 0; i--) {
    const seg = segs[i]!;
    if ((TYPE_FOLDERS as readonly string[]).includes(seg)) return seg as ContextDocType;
  }
  return segs[segs.length - 1] === 'INSIGHTS.md' ? 'insights' : 'other';
}

/** Ascending code-unit order, so the cut at 500 is deterministic. */
export function byPath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Budget gate (AC-40). Takes the documents in order and keeps each one only if
 * the tokens kept so far plus its own stay at or below `budget`; one that would
 * pass it is dropped whole and the next one is still tried (EC-5, EC-6). No
 * special case for an empty document: its tokens are those of its wrapper
 * block, counted like any other (EC-15). Returns the kept and the dropped
 * items, each in input order.
 */
export function fitBudget<T extends { tokens: number }>(
  items: readonly T[],
  budget: number,
): { kept: T[]; overBudget: T[] } {
  const kept: T[] = [];
  const overBudget: T[] = [];
  let sum = 0;
  for (const item of items) {
    if (sum + item.tokens <= budget) {
      kept.push(item);
      sum += item.tokens;
    } else {
      overBudget.push(item);
    }
  }
  return { kept, overBudget };
}

/** Map with at most `limit` calls in flight; keeps input order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
