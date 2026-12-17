// Covers (hermetic: the REAL OctokitGitHubClient over a stubbed globalThis.fetch that records address, headers, redirect):
// - NFR-4: hasWorkflow = 1 HTTP request (a next page only when GitHub says there are more); listWorkflowRuns = 1 request;
//   findRunArtifact = 1 request; a download = 2 requests (API + storage)
// - NFR-4/S6: hasWorkflow finds a workflow on page 2 (paging by total_count) and answers false for an unknown one
// - AC-15/AC-16: listWorkflowRuns maps run_attempt (1 when absent), run_started_at (else created_at), `owner/repo/...@main`
//   paths to the plain path, head repository (null when absent), the PRs with their head commit, conclusion, status
// - AC-16: findRunArtifact compares the name exactly (the artifact of attempt 1 is not taken for attempt 2) and maps
//   id, size_in_bytes, expired
// - NFR-2/S3: the storage request is made with `redirect: 'manual'` on the API request, goes to the exact Location, holds
//   none of our headers (no token) and follows no redirect, the client logs nothing (console untouched)
// - S2: a body over the limit is cancelled and not read to its end; a larger Content-Length is not read at all;
//   exactly the limit is accepted; 410 -> `expired`
// - AC-20: a storage 403 and a failed storage request -> an error with a fixed text (no signed address, no token) that
//   maps to github_unavailable; an Actions 404/403 keeps GitHub's status; a rate limit is NOT waited for or repeated
//   (1 request, status 403/429); an abort timer ends a hanging storage request as a TimeoutError ("timeout")
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { OctokitGitHubClient } from '../src/adapters/github/octokit.js';
import { toExportError } from '../src/modules/ci/errors.js';

const TOKEN = 'ghp_FAKE_TOKEN_for_tests_0000';
const REPO = { owner: 'acme', name: 'widgets' };
const SIGNED = 'https://storage.example.invalid/artifact.zip?sig=SECRETSIGNATURE';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  redirect: string | undefined;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function headersOf(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => (out[k.toLowerCase()] = v));
  return out;
}

let calls: Call[];
const realFetch = globalThis.fetch;

/** Stubs fetch with a handler; every call is recorded (address, headers, redirect). */
function stubFetch(handler: (url: string, init: RequestInit | undefined, n: number) => Response | Promise<Response>) {
  calls = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    calls.push({ url, method: init?.method ?? 'GET', headers: headersOf(init), redirect: init?.redirect });
    return handler(url, init, calls.length);
  }) as typeof fetch;
}

/** A body that yields `chunks` chunks of `size` bytes and records pulls and the cancel. */
function streamOf(chunks: number, size: number) {
  const state = { pulls: 0, cancelled: false };
  let sent = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        state.pulls++;
        if (sent >= chunks) return c.close();
        sent++;
        c.enqueue(new Uint8Array(size).fill(7));
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { body, state };
}

let logSpies: Array<ReturnType<typeof vi.spyOn>>;
beforeEach(() => {
  logSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const loggedAnything = () => logSpies.some((s) => s.mock.calls.length > 0);

describe('OctokitGitHubClient Actions reads', () => {
  it('hasWorkflow: one request for a registered workflow; the path is compared exactly', async () => {
    stubFetch(() =>
      json({ total_count: 2, workflows: [{ path: '.github/workflows/ci.yml' }, { path: '.github/workflows/devdigest-review.yml' }] }),
    );
    const gh = new OctokitGitHubClient(TOKEN);
    expect(await gh.hasWorkflow(REPO, '.github/workflows/devdigest-review.yml')).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/repos/acme/widgets/actions/workflows');
  });

  it('hasWorkflow: false with 1 request when GitHub lists no more; a next page only when total_count says so', async () => {
    stubFetch(() => json({ total_count: 1, workflows: [{ path: '.github/workflows/ci.yml' }] }));
    const gh = new OctokitGitHubClient(TOKEN);
    expect(await gh.hasWorkflow(REPO, '.github/workflows/devdigest-review.yml')).toBe(false);
    expect(calls).toHaveLength(1);

    const page = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `.github/workflows/w${i}.yml` }));
    stubFetch((url) => {
      const p = new URL(url).searchParams.get('page');
      return p === '1'
        ? json({ total_count: 101, workflows: page(100) })
        : json({ total_count: 101, workflows: [{ path: '.github/workflows/devdigest-review.yml' }] });
    });
    expect(await gh.hasWorkflow(REPO, '.github/workflows/devdigest-review.yml')).toBe(true);
    expect(calls.map((c) => new URL(c.url).searchParams.get('page'))).toEqual(['1', '2']);
  });

  it('listWorkflowRuns: one request for the file, `per_page` = limit; fields mapped', async () => {
    const pr = { number: 7, head: { sha: 'a'.repeat(40) } };
    stubFetch(() =>
      json({
        total_count: 3,
        workflow_runs: [
          {
            id: 11,
            run_attempt: 2,
            status: 'completed',
            conclusion: 'failure',
            event: 'pull_request',
            path: 'acme/widgets/.github/workflows/devdigest-review.yml@refs/heads/main',
            repository: { full_name: 'acme/widgets' },
            head_repository: { full_name: 'acme/widgets' },
            head_sha: 'a'.repeat(40),
            run_started_at: '2026-12-02T10:00:00Z',
            created_at: '2026-12-01T10:00:00Z',
            html_url: 'https://github.com/acme/widgets/actions/runs/11',
            pull_requests: [pr],
          },
          {
            id: 12,
            status: 'in_progress',
            conclusion: null,
            event: 'pull_request',
            path: '.github/workflows/devdigest-review.yml',
            repository: { full_name: 'acme/widgets' },
            head_repository: null,
            head_sha: 'b'.repeat(40),
            created_at: '2026-12-03T10:00:00Z',
            html_url: 'https://github.com/acme/widgets/actions/runs/12',
            pull_requests: null,
          },
        ],
      }),
    );
    const runs = await new OctokitGitHubClient(TOKEN).listWorkflowRuns(REPO, 'devdigest-review.yml', 50);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/actions/workflows/devdigest-review.yml/runs');
    expect(new URL(calls[0]!.url).searchParams.get('per_page')).toBe('50');
    expect(runs).toEqual([
      {
        id: 11,
        attempt: 2,
        finished: true,
        conclusion: 'failure',
        event: 'pull_request',
        path: '.github/workflows/devdigest-review.yml',
        repo: 'acme/widgets',
        headRepo: 'acme/widgets',
        headSha: 'a'.repeat(40),
        startedAt: '2026-12-02T10:00:00Z',
        url: 'https://github.com/acme/widgets/actions/runs/11',
        pullRequests: [{ number: 7, headSha: 'a'.repeat(40) }],
      },
      {
        id: 12,
        attempt: 1,
        finished: false,
        conclusion: null,
        event: 'pull_request',
        path: '.github/workflows/devdigest-review.yml',
        repo: 'acme/widgets',
        headRepo: null,
        headSha: 'b'.repeat(40),
        startedAt: '2026-12-03T10:00:00Z',
        url: 'https://github.com/acme/widgets/actions/runs/12',
        pullRequests: [],
      },
    ]);
  });

  it('findRunArtifact: 1 request; the name is compared exactly (attempt 1 artifact is not attempt 2); fields mapped', async () => {
    stubFetch(() =>
      json({
        total_count: 2,
        artifacts: [
          { id: 1, name: 'devdigest-result-1', size_in_bytes: 161, expired: false },
          { id: 2, name: 'devdigest-result-2', size_in_bytes: 300, expired: true },
        ],
      }),
    );
    const gh = new OctokitGitHubClient(TOKEN);
    expect(await gh.findRunArtifact(REPO, 5, 'devdigest-result-2')).toEqual({ id: 2, sizeBytes: 300, expired: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/actions/runs/5/artifacts');
    expect(new URL(calls[0]!.url).searchParams.get('name')).toBe('devdigest-result-2');
    expect(await gh.findRunArtifact(REPO, 5, 'devdigest-result-3')).toBeNull();
  });

  it('a 404 / 403 of the runs keeps GitHub\'s status (-> github_permission_missing, Actions: read)', async () => {
    const gh = new OctokitGitHubClient(TOKEN);
    for (const status of [404, 403]) {
      stubFetch(() => json({ message: 'Not Found' }, status));
      const err = await gh.listWorkflowRuns(REPO, 'devdigest-review.yml', 50).catch((e: unknown) => e);
      expect((err as { status?: number }).status).toBe(status);
      const mapped = toExportError('runs', err);
      expect(mapped.code).toBe('github_permission_missing');
      expect(mapped.message).toContain('Actions: read');
      expect(calls).toHaveLength(1);
    }
  });

  it('a rate limit is not waited for and not repeated: 1 request, mapped to "rate limit"', async () => {
    stubFetch(() =>
      json({ message: 'API rate limit exceeded' }, 403, {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
        'retry-after': '3600',
      }),
    );
    const started = Date.now();
    const err = await new OctokitGitHubClient(TOKEN).listWorkflowRuns(REPO, 'devdigest-review.yml', 50).catch((e: unknown) => e);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(calls).toHaveLength(1);
    const mapped = toExportError('runs', err);
    expect(mapped.code).toBe('github_unavailable');
    expect(mapped.message).toContain('rate limit');
  });
});

describe('OctokitGitHubClient.downloadArtifact', () => {
  const api = (n: number) =>
    new Response(null, { status: 302, headers: { location: SIGNED } });

  it('NFR-2/S3: the API request asks for redirect manual with our token; the storage request goes to the exact Location with NO header of ours', async () => {
    const zip = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
    stubFetch((url, _init, n) => (n === 1 ? api(n) : new Response(zip, { status: 200 })));
    const out = await new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 42, 262_144);
    expect(out).toEqual({ ok: true, bytes: zip });
    expect(calls).toHaveLength(2); // API + storage
    expect(calls[0]!.url).toContain('/repos/acme/widgets/actions/artifacts/42/zip');
    expect(calls[0]!.redirect).toBe('manual');
    expect(JSON.stringify(calls[0]!.headers)).toContain(TOKEN); // the API request carries the token...
    expect(calls[1]!.url).toBe(SIGNED); // ...the storage request goes to the exact address
    expect(JSON.stringify(calls[1]!.headers)).not.toContain(TOKEN); // ...and carries none of it
    expect(calls[1]!.headers.authorization).toBeUndefined();
    expect(Object.keys(calls[1]!.headers)).toEqual([]);
    expect(loggedAnything()).toBe(false);
  });

  it('S2: exactly the limit is accepted', async () => {
    stubFetch((_u, _i, n) => (n === 1 ? api(n) : new Response(new Uint8Array(1000), { status: 200 })));
    const out = await new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 1, 1000);
    expect(out.ok && out.bytes.length).toBe(1000);
  });

  it('S2: a body over the limit is cancelled at the limit, not read to its end', async () => {
    const s = streamOf(1000, 1000);
    stubFetch((_u, _i, n) => (n === 1 ? api(n) : new Response(s.body, { status: 200 })));
    const out = await new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 1, 2500);
    expect(out).toEqual({ ok: false, reason: 'too_large' });
    expect(s.state.cancelled).toBe(true);
    expect(s.state.pulls).toBeLessThan(10);
  });

  it('S2: a larger Content-Length is refused and the body is not read', async () => {
    const s = streamOf(1000, 1000);
    stubFetch((_u, _i, n) => (n === 1 ? api(n) : new Response(s.body, { status: 200, headers: { 'content-length': '999999' } })));
    const out = await new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 1, 2500);
    expect(out).toEqual({ ok: false, reason: 'too_large' });
    expect(s.state.cancelled).toBe(true);
    expect(s.state.pulls).toBe(0);
  });

  it('410 from the API -> `expired`, no storage request', async () => {
    stubFetch(() => json({ message: 'Gone' }, 410));
    const out = await new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 1, 1000);
    expect(out).toEqual({ ok: false, reason: 'expired' });
    expect(calls).toHaveLength(1);
  });

  it('AC-20/NFR-2: a storage 403 throws a fixed text without the signed address or the token; it maps to github_unavailable', async () => {
    stubFetch((_u, _i, n) => (n === 1 ? api(n) : new Response(`denied ${TOKEN} ${SIGNED}`, { status: 403 })));
    const err = await new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 1, 1000).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const text = JSON.stringify({ m: (err as Error).message, s: (err as Error).stack?.split('\n')[0], c: (err as { cause?: unknown }).cause });
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('SECRETSIGNATURE');
    expect((err as { cause?: unknown }).cause).toBeUndefined();
    const mapped = toExportError('runs', err);
    expect(mapped.code).toBe('github_unavailable');
    expect(mapped.message).not.toContain('SECRETSIGNATURE');
    expect(calls).toHaveLength(2); // not repeated
    expect(loggedAnything()).toBe(false);
  });

  it('a network error of the storage request throws a fixed text without the address', async () => {
    stubFetch((_u, _i, n) => {
      if (n === 1) return api(n);
      throw new TypeError(`fetch failed for ${SIGNED}`);
    });
    const err = await new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 1, 1000).catch((e: unknown) => e);
    expect(String((err as Error).message)).not.toContain('SECRETSIGNATURE');
    expect((err as { cause?: unknown }).cause).toBeUndefined();
    expect(toExportError('runs', err).code).toBe('github_unavailable');
  });

  it('S3: a storage address that redirects is not followed: a fixed text, and the second address gets no request', async () => {
    const hits: string[] = [];
    const server = createServer((req, res) => {
      hits.push(req.url ?? '');
      if (req.url === '/signed') res.writeHead(302, { location: '/elsewhere' }).end();
      else res.writeHead(200).end('PK');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const { port } = server.address() as AddressInfo;
      // The storage request goes through the real fetch with the client's own init, so its redirect mode really applies.
      stubFetch((_u, init, n) => (n === 1 ? api(n) : realFetch(`http://127.0.0.1:${port}/signed`, init)));
      const err = await new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 1, 1000).catch((e: unknown) => e);
      // The redirect ends the download as the fixed-text storage error, without a cause that would name the address.
      expect((err as Error).message).toBe('artifact storage request failed');
      expect((err as { cause?: unknown }).cause).toBeUndefined();
      expect(toExportError('runs', err).code).toBe('github_unavailable');
      // Only the signed address was asked; its redirect target never was.
      expect(hits).toEqual(['/signed']);
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });

  it('a 200 instead of the 302, or a non-https Location, is an error with a fixed text', async () => {
    stubFetch(() => new Response('x', { status: 200 }));
    await expect(new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 1, 1000)).rejects.toThrow();
    stubFetch(() => new Response(null, { status: 302, headers: { location: 'http://insecure.example.invalid/x' } }));
    await expect(new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 1, 1000)).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it('the abort timer ends a hanging storage request as a TimeoutError ("timeout"), and the request is aborted', async () => {
    // Capture the 30 s timers instead of faking the clock (Octokit's own scheduler needs real timers).
    const realSet = globalThis.setTimeout;
    const thirty: Array<() => void> = [];
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms === 30_000) {
        thirty.push(fn);
        return realSet(() => {}, 0);
      }
      return realSet(fn, ms, ...rest);
    }) as typeof setTimeout);
    let signal: AbortSignal | undefined;
    let hit!: () => void;
    const storageHit = new Promise<void>((r) => (hit = r));
    stubFetch((_u, init, n) => {
      if (n === 1) return api(n);
      signal = init?.signal ?? undefined;
      hit();
      return new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
      });
    });
    const p = new OctokitGitHubClient(TOKEN).downloadArtifact(REPO, 1, 1000).catch((e: unknown) => e);
    await storageHit;
    expect(signal?.aborted).toBe(false);
    thirty[thirty.length - 1]!(); // the abort timer of the storage request fires
    const err = await p;
    expect(signal?.aborted).toBe(true);
    expect((err as Error).name).toBe('TimeoutError');
    expect(toExportError('runs', err).message).toContain('timeout');
  });
});
