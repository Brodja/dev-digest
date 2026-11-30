import { describe, it, expect } from 'vitest';
import type { IntentSource } from '@devdigest/shared';
import { hunkHeaders, normalizeRepoPath, parseReferences } from '../src/modules/intent/references.js';
import { buildIntentMessages } from '../src/modules/intent/prompt.js';
import { buildMissingContext, capConfidence, cleanClassification, toIntentRecord } from '../src/modules/intent/helpers.js';
import { isBlockedAddress } from '../src/adapters/web/ip-guard.js';

/** Plan 002 H1-H5: the pure parts of the intent module. No I/O. */

const REPO = { owner: 'acme', name: 'api' };

describe('H1 hunkHeaders + no patch body line reaches the classifier prompt', () => {
  const PATCH = [
    '@@ -10,3 +10,4 @@ export function limiter() {',
    '   context line CTXMARKER',
    '+  added line ADDMARKER',
    '-  removed line DELMARKER',
    '+@@ not a header, an added line ADDHDRMARKER',
    '@@ -40,2 +41,2 @@ second',
    ' tail',
  ].join('\n');

  it('keeps only lines that start with @@, in order, and honours max', () => {
    const all = hunkHeaders(PATCH, 5);
    expect(all).toEqual(['@@ -10,3 +10,4 @@ export function limiter() {', '@@ -40,2 +41,2 @@ second']);
    expect(hunkHeaders(PATCH, 1)).toEqual(['@@ -10,3 +10,4 @@ export function limiter() {']);
    expect(hunkHeaders(null, 5)).toEqual([]);
    expect(hunkHeaders(PATCH, 0)).toEqual([]);
  });

  it('cuts a very long header to 120 chars', () => {
    const [h] = hunkHeaders(`@@ ${'x'.repeat(500)}`, 5);
    expect(h!.length).toBe(120);
  });

  it('a marker placed in +/-/context lines never appears in buildIntentMessages, even if a caller passes the raw lines', () => {
    const files = [
      { path: 'src/limiter.ts', additions: 2, deletions: 1, hunks: hunkHeaders(PATCH, 5) },
      // a careless caller handing over body lines as "hunks": the prompt must still drop them
      { path: 'src/raw.ts', additions: 1, deletions: 0, hunks: PATCH.split('\n') },
    ];
    const msgs = buildIntentMessages({ title: 'T', body: 'B', files, refs: [], unavailable: [] });
    const text = msgs.map((m) => m.content).join('\n');
    for (const marker of ['CTXMARKER', 'ADDMARKER', 'DELMARKER', 'ADDHDRMARKER']) {
      expect(text).not.toContain(marker);
    }
    expect(text).toContain('@@ -10,3 +10,4 @@ export function limiter() {');
    expect(text).toContain('src/limiter.ts (+2/-1)');
  });
});

describe('H2 parseReferences', () => {
  it('finds #N and closes #N, same-repo issue URLs, blob URLs and bare doc paths; dedupes', () => {
    const body = [
      'Closes #471 and also #12.',
      'See https://github.com/acme/api/issues/99 and https://github.com/acme/api/pull/7.',
      'Plan: https://github.com/acme/api/blob/main/docs/plans/001.md',
      'Also docs/design.md and acme/api#12 (same as #12).',
    ].join('\n');
    const { refs, skipped } = parseReferences(body, REPO);
    const nums = refs.filter((r) => r.kind === 'github_ref').map((r) => (r as { number: number }).number);
    expect(nums.sort((a, b) => a - b)).toEqual([7, 12, 99, 471]);
    const files = refs.filter((r) => r.kind === 'repo_file').map((r) => (r as { path: string }).path);
    expect(files.sort()).toEqual(['docs/design.md', 'docs/plans/001.md']);
    expect(skipped).toEqual([]);
  });

  it('is case-insensitive about the repo name', () => {
    const { refs } = parseReferences('https://github.com/ACME/Api/issues/3', REPO);
    expect(refs).toEqual([{ kind: 'github_ref', number: 3 }]);
  });

  it('records other-repo references as skipped other_repo and never as refs', () => {
    const { refs, skipped } = parseReferences(
      'https://github.com/evil/secret/issues/1 and other/repo#5 and https://github.com/evil/secret/blob/main/a.md',
      REPO,
    );
    expect(refs).toEqual([]);
    expect(skipped.map((s) => s.reason)).toEqual(['other_repo', 'other_repo', 'other_repo']);
    expect(skipped.every((s) => s.status === 'skipped')).toBe(true);
  });

  it('http: URLs are skipped as insecure_scheme; https URLs become url refs; query and fragment are not in the label', () => {
    const { refs, skipped } = parseReferences(
      'http://example.com/spec and https://example.org/spec?token=SECRET#frag',
      REPO,
    );
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ kind: 'url', ref: 'http://example.com/spec', reason: 'insecure_scheme' });
    expect(refs).toEqual([{ kind: 'url', url: 'https://example.org/spec?token=SECRET#frag' }]);
    // the label of a skipped/limit entry never holds a query
    const capped = parseReferences(
      ['https://a.com/1?t=SECRET', 'https://b.com/2?t=SECRET', 'https://c.com/3?t=SECRET', 'https://d.com/4?t=SECRET'].join(' '),
      REPO,
    );
    expect(JSON.stringify(capped.skipped)).not.toContain('SECRET');
  });

  it('caps: 5 files, 5 GitHub refs, 3 URLs — the rest is skipped limit_reached', () => {
    const body = [
      '#1 #2 #3 #4 #5 #6 #7',
      'a.md b.md c.md d.md e.md f.md',
      'https://a.com/x https://b.com/x https://c.com/x https://d.com/x https://e.com/x',
    ].join('\n');
    const { refs, skipped } = parseReferences(body, REPO);
    const count = (k: string) => refs.filter((r) => r.kind === k).length;
    expect(count('github_ref')).toBe(5);
    expect(count('repo_file')).toBe(5);
    expect(count('url')).toBe(3);
    const limit = skipped.filter((s) => s.reason === 'limit_reached');
    expect(limit.filter((s) => s.kind === 'github_ref')).toHaveLength(2);
    expect(limit.filter((s) => s.kind === 'repo_file')).toHaveLength(1);
    expect(limit.filter((s) => s.kind === 'url')).toHaveLength(2);
  });

  it('empty or missing body gives nothing', () => {
    expect(parseReferences(null, REPO)).toEqual({ refs: [], skipped: [] });
    expect(parseReferences('plain text, no refs', REPO)).toEqual({ refs: [], skipped: [] });
  });
});

describe('H3 normalizeRepoPath', () => {
  it.each([
    '../secret.md',
    'docs/../../etc/passwd.md',
    'docs/..',
    '/etc/readme.md',
    '~/notes.md',
    'docs\\plan.md',
    'C:/Users/x/plan.md',
    'c:plan.md',
    'docs/pl\0an.md',
    'docs/%2e%2e/plan.md',
    'docs/plan%2emd',
    'src/index.ts',
    'Makefile',
    '',
    '   ',
    `${'a/'.repeat(200)}x.md`,
  ])('rejects %j', (raw) => {
    expect(normalizeRepoPath(raw)).toBeNull();
  });

  it('accepts doc paths and normalises ./ and //', () => {
    expect(normalizeRepoPath('docs/plan.md')).toBe('docs/plan.md');
    expect(normalizeRepoPath('./docs//plan.MD')).toBe('docs/plan.MD');
    expect(normalizeRepoPath('README.txt')).toBe('README.txt');
  });
});

describe('H4 isBlockedAddress', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.0.0.1', '192.168.1.1', '198.18.0.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
  ])('blocks IPv4 %s', (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each(['8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '100.63.255.255', '198.20.0.1'])(
    'allows public IPv4 %s',
    (ip) => expect(isBlockedAddress(ip)).toBe(false),
  );

  it.each(['::', '::1', '[::1]', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '64:ff9b::7f00:1'])(
    'blocks IPv6 %s',
    (ip) => expect(isBlockedAddress(ip)).toBe(true),
  );

  it('allows a public IPv6', () => {
    expect(isBlockedAddress('2606:4700:4700::1111')).toBe(false);
  });

  it('checks IPv4-mapped IPv6 against the IPv4 rules', () => {
    expect(isBlockedAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedAddress('::ffff:7f00:1')).toBe(true);
    expect(isBlockedAddress('::ffff:10.0.0.1')).toBe(true);
    expect(isBlockedAddress('::ffff:169.254.169.254')).toBe(true);
    expect(isBlockedAddress('::ffff:8.8.8.8')).toBe(false);
    expect(isBlockedAddress('::ffff:808:808')).toBe(false);
  });

  it('treats anything that is not an IP literal as blocked', () => {
    expect(isBlockedAddress('example.com')).toBe(true);
    expect(isBlockedAddress('')).toBe(true);
  });
});

describe('H5 capConfidence / buildMissingContext / cleanClassification / toIntentRecord', () => {
  const src = (kind: IntentSource['kind'], status: IntentSource['status'], reason: string | null = null): IntentSource => ({
    kind, ref: `${kind}-ref`, status, reason, chars: 0, tokens: 0,
  });
  const ok = { bodyEmpty: false, filesEmpty: false };

  it('lets the model value through when every source is fine', () => {
    expect(capConfidence('high', [src('repo_file', 'used')], ok)).toBe('high');
    expect(capConfidence('medium', [], ok)).toBe('medium');
  });

  it('an unavailable or skipped reference caps at medium', () => {
    expect(capConfidence('high', [src('url', 'unavailable', 'blocked_host')], ok)).toBe('medium');
    expect(capConfidence('high', [src('github_ref', 'skipped', 'other_repo')], ok)).toBe('medium');
  });

  it('an empty changed-file list caps at medium', () => {
    expect(capConfidence('high', [], { bodyEmpty: false, filesEmpty: true })).toBe('medium');
  });

  it('no description and no readable reference gives low, whatever the model said', () => {
    expect(capConfidence('high', [], { bodyEmpty: true, filesEmpty: false })).toBe('low');
    expect(capConfidence('high', [src('url', 'unavailable', 'fetch_failed')], { bodyEmpty: true, filesEmpty: false })).toBe('low');
    // a readable reference rescues an empty body
    expect(capConfidence('high', [src('repo_file', 'used')], { bodyEmpty: true, filesEmpty: false })).toBe('high');
  });

  it('never raises the model value', () => {
    expect(capConfidence('low', [src('repo_file', 'used')], ok)).toBe('low');
    expect(capConfidence('low', [src('url', 'unavailable', 'x')], ok)).toBe('low');
    expect(capConfidence('medium', [src('url', 'unavailable', 'x')], ok)).toBe('medium');
  });

  it('buildMissingContext lists code entries first, adds the model ones, dedupes and caps at 8', () => {
    const out = buildMissingContext(
      [src('url', 'unavailable', 'blocked_host'), src('repo_file', 'used')],
      { bodyEmpty: true, filesEmpty: true },
      ['Need the design doc', 'need the design doc', ...Array.from({ length: 12 }, (_, i) => `m${i}`)],
    );
    expect(out.slice(0, 3)).toEqual(['No PR description', 'Changed-file list unavailable', 'url url-ref: blocked_host']);
    expect(out).toContain('Need the design doc');
    expect(out.filter((s) => s.toLowerCase() === 'need the design doc')).toHaveLength(1);
    expect(out).toHaveLength(8);
  });

  it('cleanClassification trims, strips control characters and caps lengths and counts', () => {
    const c = cleanClassification({
      intent: `  Add\u0000 limiter\n\nnow ${'x'.repeat(900)}`,
      in_scope: Array.from({ length: 20 }, (_, i) => `item ${i}`),
      out_of_scope: ['  a  ', 'A', 'y'.repeat(500)],
      confidence: 'high',
      missing_context: [],
    });
    expect(c.intent.startsWith('Add limiter now')).toBe(true);
    expect(c.intent.length).toBeLessThanOrEqual(500);
    expect(c.in_scope).toHaveLength(8);
    expect(c.out_of_scope[0]).toBe('a');
    expect(c.out_of_scope).toHaveLength(2);
    expect(c.out_of_scope[1]!.length).toBeLessThanOrEqual(200);
    expect(cleanClassification({ ...c, intent: ' \u0001 ' }).intent).toBe('');
  });

  it('toIntentRecord marks stale only when both SHAs are known and differ', () => {
    const row = {
      prId: 'p', intent: 'i', inScope: [], outOfScope: [], confidence: 'low' as const, missingContext: [],
      sources: [], headSha: 'aaa', provider: 'openrouter', model: 'm', computedAt: new Date('2026-01-01T00:00:00Z'),
    };
    expect(toIntentRecord(row, 'aaa').stale).toBe(false);
    expect(toIntentRecord(row, 'bbb').stale).toBe(true);
    expect(toIntentRecord(row, null).stale).toBe(false);
    expect(toIntentRecord({ ...row, headSha: null }, 'bbb').stale).toBe(false);
    expect(toIntentRecord(row, 'aaa').computed_at).toBe('2026-01-01T00:00:00.000Z');
  });
});
