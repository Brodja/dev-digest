import type { DevDigestApi } from '../src/api/port.js';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export { U };

export const repo = (n: number, full_name: string) => ({ id: U(n), full_name }) as never;
export const pull = (number: number, id: string | null | undefined) => ({ id, number }) as never;
export const agent = (n: number, name: string, extra: Record<string, unknown> = {}) =>
  ({ id: U(n), name, enabled: true, model: 'm', description: 'd', skill_count: 2, ...extra }) as never;
export const run = (run_id: string, status: string, extra: Record<string, unknown> = {}) =>
  ({ run_id, status, agent_id: U(100), agent_name: 'General', ran_at: '2026-01-01T00:00:00Z', score: null, error: null, ...extra }) as never;
export const finding = (severity: string, file: string, start_line: number, extra: Record<string, unknown> = {}) =>
  ({ id: `f-${severity}-${file}-${start_line}`, severity, title: `t ${file}:${start_line}`, file, start_line, end_line: start_line + 1, rationale: 'because', ...extra });
export const review = (run_id: string, findings: unknown[], extra: Record<string, unknown> = {}) =>
  ({ run_id, kind: 'review', verdict: 'request_changes', score: 55, findings, ...extra }) as never;

/** A valid BlastRadiusResponse; override any field. */
export const blastRes = (extra: Record<string, unknown> = {}) =>
  ({
    changed_symbols: [{ name: 'alpha', file: 'src/a.ts', kind: 'function' }],
    downstream: [
      { symbol: 'alpha', callers: [{ name: 'useA', file: 'src/x.ts', line: 7 }], endpoints_affected: ['GET /x'], crons_affected: [] },
    ],
    summary: '1 changed symbol(s), 1 caller(s), 1 endpoint(s), 0 cron(s)',
    counts: { symbols: 1, callers: 1, endpoints: 1, crons: 0 },
    degraded: false,
    reason: null,
    index_status: 'full',
    blob_ref: 'abc123',
    max_callers: 20,
    callers_truncated: false,
    ...extra,
  }) as never;

/** A fake DevDigestApi: every method is overridable; calls are recorded in order. */
export function fakeApi(over: Partial<DevDigestApi> = {}) {
  const calls: string[] = [];
  const wrap = <K extends keyof DevDigestApi>(name: K, dflt: unknown) =>
    (async (...args: unknown[]) => {
      calls.push(String(name));
      const fn = (over[name] as ((...a: unknown[]) => unknown) | undefined) ?? (() => dflt);
      return fn(...args);
    }) as never;
  const api: DevDigestApi = {
    listRepos: wrap('listRepos', [repo(1, 'Acme/Shop')]),
    listPulls: wrap('listPulls', [pull(3, U(30))]),
    getPull: wrap('getPull', {}),
    listAgents: wrap('listAgents', [agent(100, 'General')]),
    listRuns: wrap('listRuns', []),
    listReviews: wrap('listReviews', []),
    getConventions: wrap('getConventions', { scan: null, candidates: [] }),
    startReview: wrap('startReview', { runs: [{ run_id: U(500) }] }),
    getBlast: wrap('getBlast', blastRes()),
  };
  return { api, calls };
}

/** Fake clock: sleep advances now(). */
export function fakeClock(start = 1_000_000) {
  let t = start;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}
