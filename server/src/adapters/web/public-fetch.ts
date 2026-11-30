import { request as httpsRequest } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import { isIP } from 'node:net';
import type { WebFetchClient, WebFetchFailure, WebFetchResult } from '@devdigest/shared';
import { isBlockedAddress, stripBrackets } from './ip-guard.js';

/**
 * Fetch a USER-SUPPLIED URL (a link in a PR body) without letting it reach the
 * machine's own network. A hostname check on the URL string is not enough
 * (`localtest.me` resolves to 127.0.0.1, a public URL can 302 to the cloud
 * metadata address, DNS can answer differently at connect time), so:
 *   - https only, default port, no credentials in the URL;
 *   - IP-literal hosts are checked before connecting (Node skips `lookup` for them);
 *   - every resolved address is checked inside the socket's DNS lookup, i.e. at
 *     CONNECT time (defeats DNS rebinding);
 *   - redirects are followed by hand (max 3), each `Location` re-validated;
 *   - no cookies, no Authorization, no proxy (node:https ignores proxy env);
 *   - hard timeout and a byte cap on the streamed body.
 */

const USER_AGENT = 'DevDigest-IntentFetcher/1.0';
const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const TEXT_TYPES = new Set(['text/plain', 'text/markdown', 'text/html', 'application/json']);

class BlockedHostError extends Error {
  readonly code = 'EDD_BLOCKED_HOST';
  constructor(host: string) {
    super(`Refusing to connect to a non-public address for host '${host}'`);
    this.name = 'BlockedHostError';
  }
}

class FetchFailure extends Error {
  constructor(
    readonly reason: WebFetchFailure,
    readonly status?: number,
  ) {
    super(reason);
    this.name = 'FetchFailure';
  }
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** Resolves like the given lookup, then refuses if ANY returned address is non-public. */
function makeGuardedLookup(lookup: typeof dnsLookup) {
  return (hostname: string, options: LookupOptions, callback: LookupCallback): void => {
    lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, []);
      const list = addresses as LookupAddress[];
      if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
        return callback(new BlockedHostError(hostname) as unknown as NodeJS.ErrnoException, []);
      }
      if (options.all) return callback(null, list);
      const first = list[0]!;
      callback(null, first.address, first.family);
    });
  };
}

/** Scheme, credentials, port and host checks that need no DNS. Throws FetchFailure. */
function assertFetchable(url: URL): void {
  if (url.protocol !== 'https:') throw new FetchFailure('insecure_scheme');
  if (url.username || url.password) throw new FetchFailure('blocked_host');
  if (url.port !== '' && url.port !== '443') throw new FetchFailure('blocked_host');
  const host = stripBrackets(url.hostname.toLowerCase());
  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) {
    throw new FetchFailure('blocked_host');
  }
  if (isIP(host) !== 0 && isBlockedAddress(host)) throw new FetchFailure('blocked_host');
}

function isBlockedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; errors?: unknown; cause?: unknown };
  if (e.code === 'EDD_BLOCKED_HOST') return true;
  if (Array.isArray(e.errors) && e.errors.some(isBlockedError)) return true;
  return e.cause !== undefined && isBlockedError(e.cause);
}

function requestOnce(
  url: URL,
  signal: AbortSignal,
  request: typeof httpsRequest,
  guardedLookup: ReturnType<typeof makeGuardedLookup>,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'GET',
        agent: false,
        lookup: guardedLookup as never,
        signal,
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/markdown, text/plain, text/html;q=0.8, application/json;q=0.5',
        },
      },
      resolve,
    );
    req.on('error', reject);
    req.end();
  });
}

/** Read at most `maxBytes` of the body; the rest of the stream is dropped. */
async function readCapped(
  res: IncomingMessage,
  maxBytes: number,
): Promise<{ buf: Buffer; truncated: boolean }> {
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    const remaining = maxBytes - total;
    if (chunk.length > remaining) {
      if (remaining > 0) chunks.push(chunk.subarray(0, remaining));
      total = maxBytes;
      truncated = true;
      res.destroy();
      break;
    }
    chunks.push(chunk);
    total += chunk.length;
  }
  return { buf: Buffer.concat(chunks), truncated };
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

const RAW_TEXT_ELEMENTS = ['script', 'style', 'noscript', 'template'] as const;
const RAW_TEXT_CLOSE = new Map(
  RAW_TEXT_ELEMENTS.map((name) => [name, new RegExp(`<\\/${name}\\s*>`, 'gi')]),
);

/** The raw-text element opened at `i` (`<script`, `<STYLE>` …), if any. */
function rawTextElementAt(html: string, i: number): (typeof RAW_TEXT_ELEMENTS)[number] | undefined {
  const head = html.slice(i + 1, i + 12).toLowerCase();
  for (const name of RAW_TEXT_ELEMENTS) {
    if (head.startsWith(name) && !/\w/.test(head.charAt(name.length))) return name;
  }
  return undefined;
}

/**
 * Strip scripts, styles and tags from HTML; collapse whitespace. One forward
 * pass: every search that fails once is remembered, so no start position
 * rescans to the end of the input (untrusted, up to the fetch byte cap).
 */
export function htmlToText(html: string): string {
  const out: string[] = [];
  const noClose = new Set<string>();
  let noCommentEnd = false;
  let noTagEnd = false;
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      out.push(html.slice(i));
      break;
    }
    out.push(html.slice(i, lt));
    i = lt;

    if (!noCommentEnd && html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end !== -1) {
        out.push(' ');
        i = end + 3;
        continue;
      }
      noCommentEnd = true;
    }

    const raw = rawTextElementAt(html, lt);
    if (raw && !noClose.has(raw)) {
      const re = RAW_TEXT_CLOSE.get(raw)!;
      re.lastIndex = lt + 1 + raw.length;
      const m = re.exec(html);
      if (m) {
        out.push(' ');
        i = m.index + m[0].length;
        continue;
      }
      noClose.add(raw);
    }

    const gt = noTagEnd ? -1 : html.indexOf('>', lt + 1);
    if (gt === -1) {
      // No '>' left anywhere after this point: the rest is plain text.
      noTagEnd = true;
      out.push(html.slice(lt));
      break;
    }
    out.push(' ');
    i = gt + 1;
  }
  return out
    .join('')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/[ \t\f\v\r]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/** Test seam: substitute DNS answers and the HTTPS transport. Defaults are the node ones. */
export interface PublicWebFetchDeps {
  lookup?: typeof dnsLookup;
  request?: typeof httpsRequest;
}

export class PublicWebFetchClient implements WebFetchClient {
  private readonly request: typeof httpsRequest;
  private readonly guardedLookup: ReturnType<typeof makeGuardedLookup>;

  constructor(deps: PublicWebFetchDeps = {}) {
    this.request = deps.request ?? httpsRequest;
    this.guardedLookup = makeGuardedLookup(deps.lookup ?? dnsLookup);
  }

  async fetchText(
    rawUrl: string,
    opts: { maxBytes: number; timeoutMs: number },
  ): Promise<WebFetchResult> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
    try {
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        return { ok: false, reason: 'invalid_url' };
      }

      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        assertFetchable(url);
        const res = await requestOnce(url, ctrl.signal, this.request, this.guardedLookup);
        const status = res.statusCode ?? 0;

        if (REDIRECT_STATUSES.has(status)) {
          res.resume();
          const location = res.headers.location;
          if (!location) return { ok: false, reason: 'http_error', status };
          if (hop === MAX_REDIRECTS) return { ok: false, reason: 'too_many_redirects' };
          try {
            url = new URL(location, url);
          } catch {
            return { ok: false, reason: 'invalid_url' };
          }
          continue;
        }

        if (status < 200 || status >= 300) {
          res.resume();
          return { ok: false, reason: 'http_error', status };
        }

        const contentType = (res.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
        if (!TEXT_TYPES.has(contentType)) {
          res.destroy();
          return { ok: false, reason: 'unsupported_type', status };
        }

        const { buf, truncated } = await readCapped(res, opts.maxBytes);
        let text = new TextDecoder('utf-8').decode(buf);
        if (contentType === 'text/html') text = htmlToText(text);
        return { ok: true, text, finalUrl: url.href, contentType, truncated };
      }
      return { ok: false, reason: 'too_many_redirects' };
    } catch (err) {
      if (err instanceof FetchFailure) {
        return { ok: false, reason: err.reason, ...(err.status ? { status: err.status } : {}) };
      }
      if (isBlockedError(err)) return { ok: false, reason: 'blocked_host' };
      if (ctrl.signal.aborted) return { ok: false, reason: 'timeout' };
      return { ok: false, reason: 'network_error' };
    } finally {
      clearTimeout(timer);
    }
  }
}
