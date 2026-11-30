import type { IntentSource } from '@devdigest/shared';
import {
  MAX_FILE_REFS,
  MAX_GITHUB_REFS,
  MAX_HUNK_HEADER_CHARS,
  MAX_REF_LABEL_CHARS,
  MAX_URL_REFS,
  REPO_DOC_EXTS,
} from './constants.js';

/**
 * Pure reference extraction from a PR body (plan 002 §6.1). Nothing here
 * touches the network or the disk: the service resolves the returned refs.
 */

export type ParsedRef =
  | { kind: 'repo_file'; path: string }
  | { kind: 'github_ref'; number: number }
  | { kind: 'url'; url: string };

export interface ParsedReferences {
  refs: ParsedRef[];
  /** Refs we refuse to read (other repo, http, over a cap, …) — recorded, never fetched. */
  skipped: IntentSource[];
}

export interface RepoCoords {
  owner: string;
  name: string;
}

const MAX_PATH_CHARS = 300;

/**
 * A repo-relative doc path, or null. Rejects traversal (`..`), absolute paths,
 * backslashes, drive letters, NUL and anything that is not a documentation file.
 */
export function normalizeRepoPath(raw: string): string | null {
  const s = raw.trim();
  if (s === '' || s.length > MAX_PATH_CHARS) return null;
  if (s.includes('\0') || s.includes('\\') || s.includes('%')) return null;
  if (s.startsWith('/') || s.startsWith('~') || /^[a-zA-Z]:/.test(s)) return null;
  const parts: string[] = [];
  for (const seg of s.split('/')) {
    if (seg === '..') return null;
    if (seg === '' || seg === '.') continue;
    parts.push(seg);
  }
  if (parts.length === 0) return null;
  const out = parts.join('/');
  const lower = out.toLowerCase();
  if (!REPO_DOC_EXTS.some((ext) => lower.endsWith(ext))) return null;
  return out;
}

/** Only the `@@ … @@` lines of a unified diff, cut to the header length. Never a body line. */
export function hunkHeaders(patch: string | null | undefined, max: number): string[] {
  if (!patch || max <= 0) return [];
  const out: string[] = [];
  for (const line of patch.split('\n')) {
    if (!line.startsWith('@@')) continue;
    out.push(line.replace(/\r$/, '').slice(0, MAX_HUNK_HEADER_CHARS));
    if (out.length >= max) break;
  }
  return out;
}

const GH_URL = /https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(issues|pull|blob)\/([^\s)>\]"'`]+)/gi;
const OTHER_URL = /(https?):\/\/[^\s)>\]"'`<]+/gi;
const CROSS_REPO = /(?<![\w/.-])([\w.-]+)\/([\w.-]+)#(\d+)\b/g;
const SHORT_REF = /(?<![\w/&#])#(\d+)\b/g;
const DOC_PATH = new RegExp(
  `(?<![\\w./\\\\:~-])((?:[\\w.-]+/)*[\\w.-]+(?:${REPO_DOC_EXTS.map((e) => e.replace('.', '\\.')).join('|')}))(?![\\w/-])`,
  'gi',
);

function label(s: string): string {
  return s.slice(0, MAX_REF_LABEL_CHARS);
}

function skippedSource(kind: IntentSource['kind'], ref: string, reason: string): IntentSource {
  return { kind, ref: label(ref), status: 'skipped', reason, chars: 0, tokens: 0 };
}

function sameRepo(owner: string, name: string, repo: RepoCoords): boolean {
  return owner.toLowerCase() === repo.owner.toLowerCase() && name.toLowerCase() === repo.name.toLowerCase();
}

function cleanUrlTail(url: string): string {
  return url.replace(/[.,;:!?]+$/, '');
}

/** Blob path after `<ref>/`: refs may hold slashes, so take the segments from the first doc-looking one. */
function blobPath(rest: string): string | null {
  const noQuery = rest.split(/[?#]/)[0] ?? '';
  const segs = noQuery.split('/');
  // `<ref>/<path...>`: the ref is the first segment (branch names with `/` are not supported).
  return normalizeRepoPath(segs.slice(1).join('/'));
}

export function parseReferences(body: string | null | undefined, repo: RepoCoords): ParsedReferences {
  const refs: ParsedRef[] = [];
  const skipped: IntentSource[] = [];
  if (!body) return { refs, skipped };

  const seen = new Set<string>();
  const counts = { repo_file: 0, github_ref: 0, url: 0 };
  const caps = { repo_file: MAX_FILE_REFS, github_ref: MAX_GITHUB_REFS, url: MAX_URL_REFS };

  const add = (key: string, ref: ParsedRef, display: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    if (counts[ref.kind] >= caps[ref.kind]) {
      skipped.push(skippedSource(ref.kind, display, 'limit_reached'));
      return;
    }
    counts[ref.kind] += 1;
    refs.push(ref);
  };
  const skip = (key: string, kind: IntentSource['kind'], display: string, reason: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    skipped.push(skippedSource(kind, display, reason));
  };

  let text = body;

  // 1. github.com URLs (issues / pulls / blobs) — removed from the text once handled.
  text = text.replace(GH_URL, (_m, owner: string, name: string, type: string, rest: string) => {
    const display = `${owner}/${name}/${type}/${cleanUrlTail(rest.split(/[?#]/)[0] ?? '')}`;
    if (!sameRepo(owner, name, repo)) {
      skip(`gh:${display.toLowerCase()}`, type === 'blob' ? 'repo_file' : 'github_ref', display, 'other_repo');
      return ' ';
    }
    if (type === 'blob') {
      const path = blobPath(rest);
      if (path) add(`file:${path}`, { kind: 'repo_file', path }, path);
      else skip(`gh:${display}`, 'repo_file', display, 'unsupported_type');
    } else {
      const num = Number.parseInt(rest, 10);
      if (Number.isInteger(num) && num > 0) add(`gh#${num}`, { kind: 'github_ref', number: num }, `#${num}`);
    }
    return ' ';
  });

  // 2. Other absolute URLs.
  text = text.replace(OTHER_URL, (m: string, scheme: string) => {
    const url = cleanUrlTail(m);
    let shown: string;
    try {
      const u = new URL(url);
      shown = `${u.origin}${u.pathname}`;
    } catch {
      return ' ';
    }
    if (/^github\.com$/i.test(new URL(url).hostname)) {
      skip(`gh:${shown.toLowerCase()}`, 'github_ref', shown, 'unsupported_type');
    } else if (scheme.toLowerCase() !== 'https') {
      skip(`url:${shown}`, 'url', shown, 'insecure_scheme');
    } else {
      add(`url:${shown}`, { kind: 'url', url }, shown);
    }
    return ' ';
  });

  // 3. `owner/repo#N`.
  text = text.replace(CROSS_REPO, (_m, owner: string, name: string, n: string) => {
    const num = Number.parseInt(n, 10);
    if (sameRepo(owner, name, repo)) add(`gh#${num}`, { kind: 'github_ref', number: num }, `#${num}`);
    else skip(`x:${owner}/${name}#${num}`.toLowerCase(), 'github_ref', `${owner}/${name}#${num}`, 'other_repo');
    return ' ';
  });

  // 4. `#N` and `closes #N`.
  for (const m of text.matchAll(SHORT_REF)) {
    const num = Number.parseInt(m[1] ?? '', 10);
    if (Number.isInteger(num) && num > 0) add(`gh#${num}`, { kind: 'github_ref', number: num }, `#${num}`);
  }

  // 5. Bare doc paths.
  for (const m of text.matchAll(DOC_PATH)) {
    const raw = m[1] ?? '';
    const path = normalizeRepoPath(raw);
    if (path) add(`file:${path}`, { kind: 'repo_file', path }, path);
    else skip(`bad:${raw}`, 'repo_file', raw, 'unsupported_type');
  }

  return { refs, skipped };
}
