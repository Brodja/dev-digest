// Covers (hermetic, pure rules of the refresh and the shared zip reader):
// - AC-16 rule 1 (isOwnRun): only the workflow file, event pull_request, repository and head repository == target
//   (case-insensitive); a fork, a null head repository, another file or event is not ours (AC-5 filter)
// - AC-15/AC-18/S5 (nextStep): new -> read/running; same attempt unchanged -> skip; newly finished -> read;
//   higher attempt -> goes on; lower attempt -> skip
// - AC-16/U-3 (parseResult): 256 KB inclusive, packed and unpacked (one byte more is refused); exactly one entry
//   `devdigest-result.json`; schema C-2; commit_sha == head commit; pr_number among the PRs that name the same
//   head commit (other PRs ignored, none named -> not checked); no slug twice; int4 overflow, 1e999 and U+0000
//   -> null (never throws); garbage bytes -> null
// - U-3: a forged entry count in the zip ends at once (the reader refuses) and the result is null
// - AC-15/AC-17/EC-16 (toOutcome): a red job with a valid file -> `succeeded`; `failed` item -> failed/agent_failed;
//   `[]` -> one skipped row without an agent; no accepted file -> invalid_result / cancelled / no_result;
//   unfinished -> one running row; whole-run rows name no agent
// - AC-20 (toExportError, step runs): 401, 403, 404, 429 and 403 with a rate-limit header (code and text, "rate limit"
//   not "timeout"), 500, timeout, network error; the answer never holds the token or the signed address
// - the name of the artifact is per attempt (attempt 1's artifact is not attempt 2's)
import { describe, it, expect } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { CiResultItem, WorkflowRun } from '@devdigest/shared';
import { FflateArchiveReader } from '../src/adapters/archive/fflate.js';
import { RESULT_FILE, RESULT_MAX_BYTES, WORKFLOW_PATH, resultArtifactName } from '../src/modules/ci/constants.js';
import { isOwnRun, nextStep, parseResult, toOutcome } from '../src/modules/ci/results.js';
import { toExportError } from '../src/modules/ci/errors.js';
import { TimeoutError } from '../src/platform/resilience.js';

const SHA = 'a'.repeat(40);
const archive = new FflateArchiveReader();

const run = (over: Partial<WorkflowRun> = {}): WorkflowRun => ({
  id: 100,
  attempt: 1,
  finished: true,
  conclusion: 'success',
  event: 'pull_request',
  path: WORKFLOW_PATH,
  repo: 'acme/widgets',
  headRepo: 'acme/widgets',
  headSha: SHA,
  startedAt: '2026-12-01T10:00:00Z',
  url: 'https://github.com/acme/widgets/actions/runs/100',
  pullRequests: [{ number: 7, headSha: SHA }],
  ...over,
});

const item = (over: Partial<CiResultItem> = {}): CiResultItem => ({
  slug: 'general',
  agent: 'General Reviewer',
  agent_version: 3,
  status: 'done',
  model: 'vendor/model-x',
  verdict: 'request_changes',
  findings_count: 2,
  critical: 1,
  warning: 1,
  suggestion: 0,
  cost_usd: 0.0123,
  duration_ms: 4200,
  pr_number: 7,
  commit_sha: SHA,
  runner_version: '1.0.0',
  ...over,
});

const zipOf = (files: Record<string, Uint8Array>, level: 0 | 6 = 6) => zipSync(files, { level });
const resultZip = (text: string, level: 0 | 6 = 6) => zipOf({ [RESULT_FILE]: strToU8(text) }, level);
const fileZip = (items: unknown[]) => resultZip(JSON.stringify(items));

describe('isOwnRun (AC-16 rule 1, AC-5)', () => {
  it('accepts the workflow file, event pull_request, repository and head repository == target (case-insensitive)', () => {
    expect(isOwnRun(run(), 'acme/widgets')).toBe(true);
    expect(isOwnRun(run({ repo: 'Acme/Widgets', headRepo: 'ACME/widgets' }), 'acme/WIDGETS')).toBe(true);
  });

  it.each([
    ['a fork (head repository differs)', { headRepo: 'evil/widgets' }],
    ['a null head repository', { headRepo: null }],
    ['another repository', { repo: 'acme/other' }],
    ['another event', { event: 'push' }],
    ['another workflow file', { path: '.github/workflows/ci.yml' }],
  ])('refuses %s', (_label, over) => {
    expect(isOwnRun(run(over as Partial<WorkflowRun>), 'acme/widgets')).toBe(false);
  });
});

describe('nextStep (AC-15, AC-18, S5)', () => {
  it('reads a new finished run and stores a new unfinished one', () => {
    expect(nextStep(undefined, run())).toBe('read');
    expect(nextStep(undefined, run({ finished: false }))).toBe('running');
  });
  it('skips what is stored with the same attempt and state (also a finished bad run)', () => {
    expect(nextStep({ attempt: 1, finished: true }, run())).toBe('skip');
    expect(nextStep({ attempt: 1, finished: false }, run({ finished: false }))).toBe('skip');
  });
  it('reads a run that finished since the last refresh', () => {
    expect(nextStep({ attempt: 1, finished: false }, run())).toBe('read');
  });
  it('goes on for a higher attempt, skips a lower one', () => {
    expect(nextStep({ attempt: 1, finished: true }, run({ attempt: 2 }))).toBe('read');
    expect(nextStep({ attempt: 1, finished: true }, run({ attempt: 2, finished: false }))).toBe('running');
    expect(nextStep({ attempt: 2, finished: true }, run({ attempt: 1 }))).toBe('skip');
  });
});

describe('parseResult (AC-16, U-3)', () => {
  it('accepts a valid file and returns its items', () => {
    const items = parseResult(archive, fileZip([item()]), run());
    expect(items).toEqual([item()]);
  });

  it('accepts `[]`', () => {
    expect(parseResult(archive, fileZip([]), run())).toEqual([]);
  });

  it('size: exactly 256 KB unpacked is accepted, one byte more is not', () => {
    const body = (n: number) => JSON.stringify([item()]) + ' '.repeat(n - JSON.stringify([item()]).length);
    expect(RESULT_MAX_BYTES).toBe(262_144);
    const ok = parseResult(archive, resultZip(body(RESULT_MAX_BYTES)), run());
    expect(ok).toHaveLength(1);
    expect(parseResult(archive, resultZip(body(RESULT_MAX_BYTES + 1)), run())).toBeNull();
  });

  it('size: a zip of exactly 256 KB packed is accepted, one byte more is not', () => {
    // level 0 stores the content: packed size = content + a fixed overhead (the zip headers).
    const probe = resultZip(JSON.stringify([item()]) + ' '.repeat(10), 0).length - (JSON.stringify([item()]).length + 10);
    const base = JSON.stringify([item()]);
    const make = (packed: number) => resultZip(base + ' '.repeat(packed - probe - base.length), 0);
    const exact = make(RESULT_MAX_BYTES);
    expect(exact.length).toBe(RESULT_MAX_BYTES);
    expect(parseResult(archive, exact, run())).toHaveLength(1);
    const over = make(RESULT_MAX_BYTES + 1);
    expect(over.length).toBe(RESULT_MAX_BYTES + 1);
    expect(parseResult(archive, over, run())).toBeNull();
  });

  // zip64 end record that claims `count` entries (fflate reads a 32-bit count there) in a tiny real zip
  function forgedCount(count: number): Uint8Array {
    const real = fileZip([item()]);
    const eocd = real.length - 22;
    const out = new Uint8Array(real.length + 76);
    out.set(real.subarray(0, eocd), 0);
    const cdOffset = new DataView(real.buffer, real.byteOffset).getUint32(eocd + 16, true);
    const dv = new DataView(out.buffer);
    dv.setUint32(eocd, 0x06064b50, true); // zip64 end of central directory record
    dv.setUint32(eocd + 32, count, true);
    dv.setUint32(eocd + 48, cdOffset, true);
    dv.setUint32(eocd + 56, 0x07064b50, true); // its locator
    dv.setUint32(eocd + 64, eocd, true);
    out.set(real.subarray(eocd), eocd + 76);
    return out;
  }

  it('U-3: a forged entry count (5 million in a tiny zip) ends at once and gives null, never walked', () => {
    const forged = forgedCount(5_000_000);
    expect(forged.length).toBeLessThan(1000);
    const started = Date.now();
    expect(parseResult(archive, forged, run())).toBeNull();
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('U-3: reading one entry of a zip with a forged count is refused by the reader', () => {
    expect(() => archive.read(forgedCount(5_000_000), RESULT_FILE, RESULT_MAX_BYTES)).toThrow();
  });

  it.each([
    ['not a zip', new Uint8Array([1, 2, 3, 4])],
    ['two entries', zipOf({ [RESULT_FILE]: strToU8('[]'), 'other.txt': strToU8('x') })],
    ['another file name', zipOf({ 'result.json': strToU8('[]') })],
    ['a nested path', zipOf({ [`dir/${RESULT_FILE}`]: strToU8('[]') })],
    ['text that is not JSON', resultZip('not json')],
    ['not an array', resultZip('{"slug":"x"}')],
    ['invalid UTF-8', zipOf({ [RESULT_FILE]: new Uint8Array([0x5b, 0xff, 0xfe, 0x5d]) })],
  ])('refuses %s', (_label, bytes) => {
    expect(parseResult(archive, bytes, run())).toBeNull();
  });

  it('schema C-2: a missing field, a wrong type, a short commit hash, an unknown status are refused', () => {
    const { runner_version: _drop, ...noRunner } = item();
    expect(parseResult(archive, fileZip([noRunner]), run())).toBeNull();
    expect(parseResult(archive, fileZip([item({ findings_count: '2' as never })]), run())).toBeNull();
    expect(parseResult(archive, fileZip([item({ commit_sha: 'abc' })]), run({ headSha: 'abc' }))).toBeNull();
    expect(parseResult(archive, fileZip([item({ status: 'weird' as never })]), run())).toBeNull();
    expect(parseResult(archive, fileZip([item({ critical: -1 })]), run())).toBeNull();
  });

  it('commit: every item must carry the head commit of the run', () => {
    const other = 'b'.repeat(40);
    expect(parseResult(archive, fileZip([item(), item({ slug: 'two', commit_sha: other })]), run())).toBeNull();
    expect(parseResult(archive, fileZip([item({ commit_sha: other })]), run())).toBeNull();
  });

  it('PR: pr_number must be one of the PRs GitHub names for the head commit; other PRs are not compared; none -> unchecked', () => {
    const named = run({
      pullRequests: [
        { number: 7, headSha: SHA },
        { number: 9, headSha: 'c'.repeat(40) }, // named by branch only: not compared
      ],
    });
    expect(parseResult(archive, fileZip([item({ pr_number: 7 })]), named)).toHaveLength(1);
    expect(parseResult(archive, fileZip([item({ pr_number: 9 })]), named)).toBeNull();
    expect(parseResult(archive, fileZip([item({ pr_number: 8 })]), named)).toBeNull();
    // no PR with the run's commit -> the number is not checked
    expect(parseResult(archive, fileZip([item({ pr_number: 12345 })]), run({ pullRequests: [] }))).toHaveLength(1);
    expect(
      parseResult(archive, fileZip([item({ pr_number: 12345 })]), run({ pullRequests: [{ number: 9, headSha: 'c'.repeat(40) }] })),
    ).toHaveLength(1);
  });

  it('two items with one slug -> the whole file is refused', () => {
    expect(parseResult(archive, fileZip([item(), item({ agent: 'Other' })]), run())).toBeNull();
    expect(parseResult(archive, fileZip([item(), item({ slug: 'second' })]), run())).toHaveLength(2);
  });

  it.each([
    ['an int4 overflow in findings_count', { findings_count: 2_147_483_648 }],
    ['an int4 overflow in duration_ms', { duration_ms: 3_000_000_000 }],
    ['an int4 overflow in pr_number', { pr_number: 2_147_483_648 }],
    ['an int4 underflow in agent_version', { agent_version: -2_147_483_649 }],
    ['U+0000 in the slug', { slug: 'a\u0000b' }],
    ['U+0000 in the agent name', { agent: 'x\u0000' }],
    ['U+0000 in the model', { model: 'm\u0000' }],
  ])('Postgres cannot store %s -> null', (_label, over) => {
    const pr = (over as { pr_number?: number }).pr_number;
    const r = pr === undefined ? run() : run({ pullRequests: [] });
    expect(parseResult(archive, fileZip([item(over as Partial<CiResultItem>)]), r)).toBeNull();
  });

  it('cost 1e999 (JSON.parse gives Infinity) -> null', () => {
    const text = JSON.stringify([item()]).replace('"cost_usd":0.0123', '"cost_usd":1e999');
    expect(text).toContain('1e999');
    expect(parseResult(archive, resultZip(text), run())).toBeNull();
  });

  it.each([
    ['cost_usd', { cost_usd: -0.01 }],
    ['duration_ms', { duration_ms: -1 }],
  ])('C-2: a negative %s -> the whole file is refused', (_label, over) => {
    // Expected: null — a negative number would pull down the averages of the agent's runs.
    expect(parseResult(archive, fileZip([item(), item({ slug: 'second', ...over })]), run())).toBeNull();
  });

  it('C-2: a zero cost and a zero duration are accepted', () => {
    // Expected: accepted — a PR with only DevDigest files costs nothing and takes no time (AC-3).
    expect(parseResult(archive, fileZip([item({ cost_usd: 0, duration_ms: 0 })]), run())).toHaveLength(1);
  });

  it('the largest int4 is accepted', () => {
    expect(parseResult(archive, fileZip([item({ findings_count: 2_147_483_647 })]), run())).toHaveLength(1);
  });
});

describe('resultArtifactName', () => {
  it('names the artifact per attempt, so attempt 1 is not attempt 2', () => {
    expect(resultArtifactName(1)).toBe('devdigest-result-1');
    expect(resultArtifactName(2)).toBe('devdigest-result-2');
  });
});

describe('toOutcome (AC-15, AC-17, EC-16)', () => {
  it('EC-16: a red job (conclusion failure) with a valid file -> `succeeded` rows with the verdict from the file', () => {
    const rows = toOutcome(run({ conclusion: 'failure' }), [item()], true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      slug: 'general',
      agent: 'General Reviewer',
      prNumber: 7,
      status: 'succeeded',
      reason: null,
      verdict: 'request_changes',
      findingsCount: 2,
      costUsd: 0.0123,
      durationMs: 4200,
      model: 'vendor/model-x',
      agentVersion: 3,
      runnerVersion: '1.0.0',
      commitSha: SHA,
    });
  });

  it('a `failed` item -> a failed row with reason agent_failed, no verdict, no findings count', () => {
    const [row] = toOutcome(
      run(),
      [item({ status: 'failed', verdict: null, findings_count: null, critical: null, warning: null, suggestion: null, cost_usd: null })],
      true,
    );
    expect(row).toMatchObject({ status: 'failed', reason: 'agent_failed', verdict: null, findingsCount: null, costUsd: null });
  });

  it('one row per item, in file order', () => {
    const rows = toOutcome(run(), [item(), item({ slug: 'second', agent: 'B' })], true);
    expect(rows.map((r) => r.slug)).toEqual(['general', 'second']);
  });

  it('AC-6: `[]` -> one `skipped` row of the whole run, no agent', () => {
    const rows = toOutcome(run(), [], true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'skipped', slug: null, agent: null, reason: null, verdict: null, prNumber: 7 });
  });

  it('AC-17: no accepted file -> one failed row of the whole run with the reason', () => {
    expect(toOutcome(run(), null, false)[0]).toMatchObject({ status: 'failed', reason: 'no_result', slug: null, agent: null });
    expect(toOutcome(run(), null, true)[0]).toMatchObject({ status: 'failed', reason: 'invalid_result' });
    expect(toOutcome(run({ conclusion: 'cancelled' }), null, false)[0]).toMatchObject({ status: 'failed', reason: 'cancelled' });
  });

  it('AC-15: an unfinished run -> one `running` row, no agent, with the PR number', () => {
    const rows = toOutcome(run({ finished: false, conclusion: null }), null, false);
    expect(rows).toEqual([expect.objectContaining({ status: 'running', slug: null, agent: null, reason: null, prNumber: 7 })]);
  });

  it('a whole-run row names no PR when GitHub names none', () => {
    expect(toOutcome(run({ pullRequests: [] }), [], true)[0]!.prNumber).toBeNull();
  });
});

describe('toExportError, step runs (AC-20)', () => {
  const TOKEN = 'ghp_FAKE_TOKEN_for_tests_0000';
  const SIGNED = 'https://storage.example.invalid/blob?sig=SECRETSIGNATURE';
  const http = (status: number, headers: Record<string, string> = {}) =>
    Object.assign(new Error(`GitHub said ${status}: bad credentials ${TOKEN} at ${SIGNED}`), {
      status,
      response: { status, headers, url: SIGNED },
    });

  it('401 -> github_token_missing 409', () => {
    const e = toExportError('runs', http(401));
    expect([e.code, e.statusCode]).toEqual(['github_token_missing', 409]);
  });

  it.each([403, 404])('%i -> github_permission_missing 403, the text names Actions: read', (status) => {
    const e = toExportError('runs', http(status));
    expect([e.code, e.statusCode]).toEqual(['github_permission_missing', 403]);
    expect(e.message).toContain('Actions: read');
  });

  it('429 and a 403 with an exhausted limit -> github_unavailable "rate limit" (not "timeout", not permission)', () => {
    for (const err of [http(429), http(403, { 'x-ratelimit-remaining': '0' }), http(403, { 'retry-after': '30' })]) {
      const e = toExportError('runs', err);
      expect([e.code, e.statusCode]).toEqual(['github_unavailable', 502]);
      expect(e.message).toContain('rate limit');
      expect(e.message).not.toContain('timeout');
    }
  });

  it('500 -> github_unavailable naming the status; a timeout -> "timeout"; no status -> "network error"', () => {
    expect(toExportError('runs', http(500))).toMatchObject({ code: 'github_unavailable', message: expect.stringContaining('500') });
    expect(toExportError('runs', new TimeoutError(30_000))).toMatchObject({
      code: 'github_unavailable',
      message: expect.stringContaining('timeout'),
    });
    expect(toExportError('runs', new Error(`fetch failed ${SIGNED}`))).toMatchObject({
      code: 'github_unavailable',
      message: expect.stringContaining('network error'),
    });
    // Octokit's network error: status 500 with a cause and no response
    const net = Object.assign(new Error('x'), { status: 500, cause: new Error('ECONNRESET') });
    expect(toExportError('runs', net).message).toContain('network error');
  });

  it('NFR-2: no answer quotes the token or the signed address', () => {
    const errs = [http(401), http(403), http(404), http(429), http(500), http(502), new Error(`${TOKEN} ${SIGNED}`)];
    for (const err of errs) {
      const e = toExportError('runs', err);
      const all = JSON.stringify({ code: e.code, message: e.message, details: e.details });
      expect(all).not.toContain(TOKEN);
      expect(all).not.toContain('SECRETSIGNATURE');
    }
  });
});
