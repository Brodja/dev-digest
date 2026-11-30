import { describe, it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import type { LookupAddress } from 'node:dns';
import { PublicWebFetchClient, htmlToText } from '../src/adapters/web/public-fetch.js';

/**
 * Plan 002 H14 + H15: the SSRF-guarded fetcher with NO network.
 * `lookup` and `request` are the F2 test seam: DNS answers and the https transport are simulated.
 */

const OPTS = { maxBytes: 262144, timeoutMs: 2000 };

type LookupFn = ConstructorParameters<typeof PublicWebFetchClient>[0] extends infer D
  ? NonNullable<D> extends { lookup?: infer L }
    ? NonNullable<L>
    : never
  : never;

/** DNS stub: hostname -> addresses (default: a public one). Records every hostname asked. */
function fakeLookup(answers: Record<string, string[]> = {}, asked: string[] = []): LookupFn {
  const fn = (hostname: string, options: unknown, cb: unknown) => {
    asked.push(hostname);
    const addrs = (answers[hostname] ?? ['93.184.216.34']).map(
      (address): LookupAddress => ({ address, family: address.includes(':') ? 6 : 4 }),
    );
    (cb as (e: null, a: LookupAddress[]) => void)(null, addrs);
    void options;
  };
  return fn as unknown as LookupFn;
}

interface FakeResponse {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}

/**
 * `request` stub. Like node:https it resolves the host through `options.lookup` before
 * "connecting" (the real transport does the same), then answers from `responses[url]`.
 */
function fakeRequest(responses: Record<string, FakeResponse>, hits: string[] = []) {
  const fn = (url: URL, options: { lookup: LookupFn }, cb: (res: unknown) => void) => {
    const req = new PassThrough() as PassThrough & { end: () => unknown };
    const origEnd = req.end.bind(req);
    (req as unknown as { end: () => unknown }).end = () => {
      options.lookup(url.hostname, { all: true } as never, ((err: Error | null) => {
        if (err) {
          req.emit('error', err);
          return;
        }
        hits.push(url.href);
        const r = responses[url.href];
        if (!r) {
          req.emit('error', new Error('no fake response'));
          return;
        }
        const res = new PassThrough() as PassThrough & { statusCode: number; headers: Record<string, string> };
        res.statusCode = r.status;
        res.headers = r.headers ?? {};
        res.end(r.body ?? '');
        cb(res);
      }) as never);
      return origEnd();
    };
    return req;
  };
  return fn as unknown as NonNullable<ConstructorParameters<typeof PublicWebFetchClient>[0]>['request'];
}

describe('H14 PublicWebFetchClient without network', () => {
  it('http: is refused as insecure_scheme before any DNS or connect', async () => {
    const asked: string[] = [];
    const hits: string[] = [];
    const c = new PublicWebFetchClient({ lookup: fakeLookup({}, asked), request: fakeRequest({}, hits) });
    expect(await c.fetchText('http://example.com/a', OPTS)).toEqual({ ok: false, reason: 'insecure_scheme' });
    expect(asked).toEqual([]);
    expect(hits).toEqual([]);
  });

  it.each([
    'https://127.0.0.1/x',
    'https://10.0.0.5/x',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/x',
    'https://[::ffff:127.0.0.1]/x',
    'https://localhost/x',
    'https://user:pw@example.com/x',
    'https://example.com:8443/x',
  ])('refuses %s as blocked_host without connecting or resolving', async (url) => {
    const asked: string[] = [];
    const hits: string[] = [];
    const c = new PublicWebFetchClient({ lookup: fakeLookup({}, asked), request: fakeRequest({}, hits) });
    expect(await c.fetchText(url, OPTS)).toEqual({ ok: false, reason: 'blocked_host' });
    expect(hits).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('a hostname that RESOLVES to a private address is blocked at connect time (DNS rebinding)', async () => {
    const hits: string[] = [];
    const lookup = fakeLookup({ 'rebind.example.com': ['93.184.216.34', '10.0.0.7'] });
    const c = new PublicWebFetchClient({
      lookup,
      request: fakeRequest({ 'https://rebind.example.com/x': { status: 200, headers: { 'content-type': 'text/plain' }, body: 'secret' } }, hits),
    });
    expect(await c.fetchText('https://rebind.example.com/x', OPTS)).toEqual({ ok: false, reason: 'blocked_host' });
    expect(hits).toEqual([]);
  });

  it('a redirect to a private IP literal is re-validated and blocked', async () => {
    const hits: string[] = [];
    const c = new PublicWebFetchClient({
      lookup: fakeLookup(),
      request: fakeRequest(
        { 'https://example.com/a': { status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data' } } },
        hits,
      ),
    });
    expect(await c.fetchText('https://example.com/a', OPTS)).toEqual({ ok: false, reason: 'blocked_host' });
    expect(hits).toEqual(['https://example.com/a']); // the second hop was never requested
  });

  it('a redirect to a hostname whose DNS answer is private is blocked (substituted lookup)', async () => {
    const hits: string[] = [];
    const c = new PublicWebFetchClient({
      lookup: fakeLookup({ 'internal.example.com': ['192.168.1.10'] }),
      request: fakeRequest(
        {
          'https://example.com/a': { status: 301, headers: { location: 'https://internal.example.com/admin' } },
          'https://internal.example.com/admin': { status: 200, headers: { 'content-type': 'text/plain' }, body: 'INTERNAL' },
        },
        hits,
      ),
    });
    const res = await c.fetchText('https://example.com/a', OPTS);
    expect(res).toEqual({ ok: false, reason: 'blocked_host' });
    expect(hits).toEqual(['https://example.com/a']);
  });

  it('a redirect from https to http is refused as insecure_scheme', async () => {
    const c = new PublicWebFetchClient({
      lookup: fakeLookup(),
      request: fakeRequest({ 'https://example.com/a': { status: 302, headers: { location: 'http://example.com/b' } } }),
    });
    expect(await c.fetchText('https://example.com/a', OPTS)).toEqual({ ok: false, reason: 'insecure_scheme' });
  });

  it('follows a safe redirect, returns the text, strips HTML, and reports the final URL', async () => {
    const c = new PublicWebFetchClient({
      lookup: fakeLookup(),
      request: fakeRequest({
        'https://example.com/a': { status: 302, headers: { location: '/b' } },
        'https://example.com/b': {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
          body: '<html><script>evil()</script><body><h1>Goal</h1><p>Ship &amp; test</p></body></html>',
        },
      }),
    });
    const res = await c.fetchText('https://example.com/a', OPTS);
    expect(res).toMatchObject({ ok: true, finalUrl: 'https://example.com/b', contentType: 'text/html', truncated: false });
    if (res.ok) {
      expect(res.text).toContain('Goal');
      expect(res.text).toContain('Ship & test');
      expect(res.text).not.toContain('evil');
    }
  });

  it('stops after 3 redirects, rejects unsupported content types, and cuts the body at maxBytes', async () => {
    const loop: Record<string, FakeResponse> = {};
    for (let i = 0; i < 6; i++) loop[`https://example.com/${i}`] = { status: 302, headers: { location: `/${i + 1}` } };
    const looped = new PublicWebFetchClient({ lookup: fakeLookup(), request: fakeRequest(loop) });
    expect(await looped.fetchText('https://example.com/0', OPTS)).toEqual({ ok: false, reason: 'too_many_redirects' });

    const bin = new PublicWebFetchClient({
      lookup: fakeLookup(),
      request: fakeRequest({ 'https://example.com/p': { status: 200, headers: { 'content-type': 'application/pdf' }, body: 'x' } }),
    });
    expect(await bin.fetchText('https://example.com/p', OPTS)).toMatchObject({ ok: false, reason: 'unsupported_type' });

    const big = new PublicWebFetchClient({
      lookup: fakeLookup(),
      request: fakeRequest({ 'https://example.com/big': { status: 200, headers: { 'content-type': 'text/plain' }, body: 'a'.repeat(5000) } }),
    });
    const res = await big.fetchText('https://example.com/big', { maxBytes: 1000, timeoutMs: 2000 });
    expect(res).toMatchObject({ ok: true, truncated: true });
    if (res.ok) expect(res.text).toHaveLength(1000);
  });
});

describe('H15 A1 regression: htmlToText stays linear on malformed input (256 KiB each < 200 ms)', () => {
  const KiB = 1024;
  const cases: [string, string][] = [
    ["unclosed '<' x 256 KiB", '<'.repeat(256 * KiB)],
    ["'<script' without close x 256 KiB", '<script'.repeat(Math.floor((256 * KiB) / 7))],
    ["'<!--' without close x 256 KiB", '<!--'.repeat(64 * KiB)],
  ];

  it.each(cases)('%s', (_name, html) => {
    const t = performance.now();
    const out = htmlToText(html);
    const ms = performance.now() - t;
    expect(typeof out).toBe('string');
    expect(ms).toBeLessThan(200);
  });

  it('still honours the output contract on well-formed input', () => {
    const out = htmlToText(
      '<style>.a{}</style><!-- note --><p>Hello&nbsp;<b>world</b> &lt;ok&gt;</p><noscript>x</noscript><script>bad()</script>tail',
    );
    expect(out).toBe('Hello world <ok> tail');
  });
});
