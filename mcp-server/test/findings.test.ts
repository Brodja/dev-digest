import { describe, expect, it } from 'vitest';
import { formatFindings } from '../src/domain/findings.js';
import { finding, review, run } from './helpers.js';

const R = run('run-1', 'done');
const set = [
  finding('SUGGESTION', 'a.ts', 1),
  finding('WARNING', 'b.ts', 5),
  finding('CRITICAL', 'z.ts', 9),
  finding('CRITICAL', 'a.ts', 20),
  finding('CRITICAL', 'a.ts', 3),
  finding('BOGUS', 'q.ts', 1),
];

describe('formatFindings', () => {
  it('sorts CRITICAL->WARNING->SUGGESTION then file then line; drops unknown severity; counts over valid', () => {
    const v = formatFindings(R, review('run-1', set), { minSeverity: 'SUGGESTION', limit: 10 });
    expect(v.findings.map((f) => `${f.severity}:${f.file}:${f.start_line}`)).toEqual([
      'CRITICAL:a.ts:3',
      'CRITICAL:a.ts:20',
      'CRITICAL:z.ts:9',
      'WARNING:b.ts:5',
      'SUGGESTION:a.ts:1',
    ]);
    expect(v.counts).toEqual({ critical: 3, warning: 1, suggestion: 1 });
    expect(v).toMatchObject({ total: 5, returned: 5, run_id: 'run-1', verdict: 'request_changes', score: 55 });
  });

  it('applies min_severity to total and limit to returned (counts stay over all valid)', () => {
    const w = formatFindings(R, review('run-1', set), { minSeverity: 'WARNING', limit: 10 });
    expect(w.findings.every((f) => f.severity !== 'SUGGESTION')).toBe(true);
    expect(w).toMatchObject({ total: 4, returned: 4, counts: { critical: 3, warning: 1, suggestion: 1 } });
    const c = formatFindings(R, review('run-1', set), { minSeverity: 'CRITICAL', limit: 2 });
    expect(c).toMatchObject({ total: 3, returned: 2 });
    expect(c.findings).toHaveLength(2);
  });

  it('truncates rationale to 200 chars; zero findings is fine', () => {
    const long = review('run-1', [finding('WARNING', 'a.ts', 1, { rationale: 'x'.repeat(500) })]);
    const v = formatFindings(R, long, { minSeverity: 'SUGGESTION', limit: 10 });
    expect(v.findings[0]!.rationale.length).toBeLessThanOrEqual(200);
    const empty = formatFindings(R, review('run-1', []), { minSeverity: 'SUGGESTION', limit: 10 });
    expect(empty).toMatchObject({ total: 0, returned: 0, findings: [], counts: { critical: 0, warning: 0, suggestion: 0 } });
  });
});
