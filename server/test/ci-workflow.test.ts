// Covers:
// - AC-4: the generated workflow, parsed with `yaml`, for 3 posting modes x with/without `reopened`:
//   (1) the only trigger is pull_request with the right types; (2) exact permissions, none on the job;
//   (3) one checkout of the base branch, no PR head, persist-credentials false; (4) every `uses` is a 40-hex SHA;
//   (5) OPENROUTER_API_KEY only in the env of the runner step; (6) no `run` holds `${{`;
//   (7) 15 minutes, a concurrency group with the PR number, cancel on; (8) upload with always() and the attempt
// - AC-5: one job, its `if` is the same-repository condition
// - AC-6: two steps test .devdigest/runner/index.js with opposite conditions; the skip step has the notice, writes [], no key
// - AC-10/EC-9: slug rules (no Latin letters -> `agent`, collisions get a suffix)
// - AC-13: toExportError maps 401 / 403 / 404 / 422 / 429 / 500 / timeout / no status, with fixed texts
import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { renderWorkflow } from '../src/modules/ci/workflow.js';
import { slugify, freeSlug } from '../src/modules/ci/helpers.js';
import { toExportError } from '../src/modules/ci/errors.js';
import { TimeoutError } from '../src/platform/resilience.js';

type Step = {
  uses?: string;
  run?: string;
  if?: string;
  name?: string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
};
type Doc = {
  on: Record<string, { types: string[] }>;
  permissions: Record<string, string>;
  concurrency: { group: string; 'cancel-in-progress': boolean };
  jobs: Record<
    string,
    { 'runs-on': string; 'timeout-minutes': number; if?: string; permissions?: unknown; steps: Step[] }
  >;
};

const MODES = ['github_review', 'pr_comment', 'none'] as const;
const cases = MODES.flatMap((postAs) => [false, true].map((reopened) => ({ postAs, reopened })));

function allStrings(node: unknown, path: string[] = []): Array<{ path: string[]; value: string }> {
  if (typeof node === 'string') return [{ path, value: node }];
  if (Array.isArray(node)) return node.flatMap((v, i) => allStrings(v, [...path, String(i)]));
  if (node && typeof node === 'object') {
    return Object.entries(node).flatMap(([k, v]) => allStrings(v, [...path, k]));
  }
  return [];
}

describe.each(cases)('generated workflow — post_as $postAs, reopened $reopened', ({ postAs, reopened }) => {
  const text = renderWorkflow({ reopened, postAs });
  const doc = parse(text) as Doc;
  const job = Object.values(doc.jobs)[0]!;
  const runnerStep = job.steps.find((s) => s.run?.includes('.devdigest/runner/index.js') && s.if?.includes("!= ''"))!;

  it('(1) the only trigger is pull_request with opened, synchronize (+ reopened when chosen)', () => {
    expect(Object.keys(doc.on)).toEqual(['pull_request']);
    expect(doc.on.pull_request!.types).toEqual(
      reopened ? ['opened', 'synchronize', 'reopened'] : ['opened', 'synchronize'],
    );
  });

  it('(2) permissions are exactly contents: read and pull-requests: write, none on the job', () => {
    expect(doc.permissions).toEqual({ contents: 'read', 'pull-requests': 'write' });
    expect(job.permissions).toBeUndefined();
  });

  it('(3) one checkout of the base branch, no PR head anywhere, persist-credentials false', () => {
    const checkouts = job.steps.filter((s) => s.uses?.startsWith('actions/checkout@'));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]!.with!.ref).toBe('${{ github.event.pull_request.base.ref }}');
    expect(checkouts[0]!.with!['persist-credentials']).toBe(false);
    for (const s of job.steps) {
      for (const field of [...allStrings(s.with ?? {}), ...(s.run ? [{ path: ['run'], value: s.run }] : [])]) {
        expect(field.value).not.toMatch(/pull_request\.head|head\.sha|head\.ref|refs\/pull/);
      }
    }
  });

  it('(4) every external action is fixed to a 40-hex commit SHA', () => {
    const uses = job.steps.flatMap((s) => (s.uses ? [s.uses] : []));
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
  });

  it('(5) OPENROUTER_API_KEY appears only in the env of the runner step', () => {
    const hits = allStrings(doc).filter((s) => s.value.includes('OPENROUTER_API_KEY') || s.path.includes('OPENROUTER_API_KEY'));
    expect(hits.length).toBeGreaterThan(0);
    expect(runnerStep).toBeDefined();
    const runnerIndex = job.steps.indexOf(runnerStep);
    for (const h of hits) {
      expect(h.path.slice(0, 4)).toEqual(['jobs', Object.keys(doc.jobs)[0], 'steps', String(runnerIndex)]);
      expect(h.path[4]).toBe('env');
    }
    expect(Object.keys(runnerStep.env!)).toContain('OPENROUTER_API_KEY');
  });

  it('(6) no run text holds a ${{ }} expression', () => {
    const runs = job.steps.flatMap((s) => (s.run ? [s.run] : []));
    expect(runs.length).toBeGreaterThan(0);
    for (const r of runs) expect(r).not.toContain('${{');
  });

  it('(7) 15 minutes; a group with the PR number; a new push cancels the unfinished run', () => {
    expect(job['timeout-minutes']).toBe(15);
    expect(doc.concurrency.group).toContain('github.event.pull_request.number');
    expect(doc.concurrency['cancel-in-progress']).toBe(true);
  });

  it('(8) the result file is uploaded with always(), named with the run attempt', () => {
    const upload = job.steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'))!;
    expect(upload.if).toBe('always()');
    expect(upload.with!.name).toBe('devdigest-result-${{ github.run_attempt }}');
    expect(upload.with!.path).toBe('devdigest-result.json');
  });

  it('AC-5: one job that runs only when the PR head repository is this repository', () => {
    expect(Object.keys(doc.jobs)).toHaveLength(1);
    expect(job.if).toBe('github.event.pull_request.head.repo.full_name == github.repository');
  });

  it('AC-6: the runner and skip steps test the runner entry with opposite conditions; the skip step has the notice and writes []', () => {
    const entry = '.devdigest/runner/index.js';
    const tested = job.steps.filter((s) => s.if?.includes(entry));
    expect(tested).toHaveLength(2);
    const [run, skip] = tested as [Step, Step];
    expect(run.if).toBe(`hashFiles('${entry}') != ''`);
    expect(skip.if).toBe(`hashFiles('${entry}') == ''`);
    expect(skip.run).toContain('DevDigest is not installed on the base branch yet. Review skipped.');
    expect(skip.run).toMatch(/echo '\[\]' > devdigest-result\.json/);
    expect(skip.env).toBeUndefined();
    expect(JSON.stringify(skip)).not.toContain('OPENROUTER_API_KEY');
  });

  it('the posting mode reaches the runner as an env value, never as run text', () => {
    expect(runnerStep.env!.DEVDIGEST_POST_AS).toBe(postAs);
  });
});

describe('slugs (EC-9)', () => {
  it('a name without Latin letters or digits becomes `agent`; others are lower-cased with dashes', () => {
    expect(slugify('Агент')).toBe('agent');
    expect(slugify('  Security Reviewer! ')).toBe('security-reviewer');
  });
  it('a taken slug gets the next free suffix', () => {
    expect(freeSlug('a', new Set(['a', 'a-2']))).toBe('a-3');
    expect(freeSlug('a', new Set())).toBe('a');
  });
});

describe('toExportError (AC-13)', () => {
  const http = (status: number, message = 'x', headers: Record<string, string> = {}) =>
    Object.assign(new Error(message), { status, response: { headers } });

  it('401 -> github_token_missing with the fixed text', () => {
    const e = toExportError('commit', http(401));
    expect([e.code, e.statusCode, e.message]).toEqual([
      'github_token_missing',
      409,
      'The GitHub token is invalid or expired',
    ]);
  });
  it('403 / 404 -> github_permission_missing (403) naming the step permission', () => {
    for (const status of [403, 404]) {
      expect(toExportError('read', http(status)).message).toContain('Contents: read');
      expect(toExportError('pr', http(status)).message).toContain('Pull requests: write');
      const c = toExportError('commit', http(status));
      expect([c.code, c.statusCode]).toEqual(['github_permission_missing', 403]);
      expect(c.message).toContain('Contents: write');
    }
  });
  it('a 403 that mentions workflows names the Workflows permission', () => {
    expect(toExportError('commit', http(403, 'refusing to allow ... workflow scope')).message).toContain(
      'Workflows: write',
    );
  });
  it('a 403 with a rate limit, 429, 422, 500, a timeout and a network error -> github_unavailable (502)', () => {
    const errs = [
      http(403, 'x', { 'x-ratelimit-remaining': '0' }),
      http(429),
      http(422),
      http(500),
      new TimeoutError(30000),
      new Error('ECONNRESET'),
    ];
    for (const err of errs) {
      const e = toExportError('commit', err);
      expect([e.code, e.statusCode]).toEqual(['github_unavailable', 502]);
    }
    expect(toExportError('commit', http(429)).message).toContain('rate limit');
    expect(toExportError('commit', new TimeoutError(1)).message).toContain('timeout');
    expect(toExportError('commit', http(422)).message).toContain('422');
  });
  it('GitHub text is never forwarded (it can quote the token)', () => {
    for (const status of [401, 403, 404, 422, 500]) {
      expect(toExportError('commit', http(status, 'token ghp_SECRETSECRET')).message).not.toContain('ghp_SECRET');
    }
  });
});
