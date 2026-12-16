// Covers:
// - AC-8 (H8): findings of one file with overlapping ranges (ends included) or a chain of overlaps share a group;
//   27 vs 28 apart; a.ts vs A.ts apart; a whole-file finding joins all of its file; a reversed range counts as min-max;
//   every finding of a `done` column is in exactly one group; the same findings in another order give the same groups
// - AC-9 (H9): one take per `done` column (highest severity + all ids, or `ignored` with no id); none for failed / running /
//   cancelled; a dismissed or accepted finding changes no group
// - AC-10 (H10): conflict = an `ignored` take or different severities; none for equal severities or a single take
// - C-6: group file / start_line / end_line / title (most severe, tie -> first column), ordered by file then start line
// - C-3 (H17, part): total_duration_ms = largest of the done columns, total_cost_usd = sum, null when none or one is unknown
import { describe, it, expect } from 'vitest';
import type { AgentColumn, ColumnFinding, Severity } from '@devdigest/shared';
import { groupFindings, runTotals } from '../src/modules/multi-agent/helpers.js';

let seq = 0;
function finding(
  file: string,
  start: number,
  end: number,
  o: { severity?: Severity; title?: string; id?: string; dismissed?: boolean } = {},
): ColumnFinding {
  const id = o.id ?? `f-${seq++}`;
  return {
    id,
    severity: o.severity ?? 'WARNING',
    category: 'bug',
    title: o.title ?? `title ${id}`,
    file,
    start_line: start,
    end_line: end,
    rationale: 'r',
    suggestion: null,
    confidence: 0.9,
    kind: 'finding',
    trifecta_components: null,
    evidence: null,
    review_id: 'rev',
    accepted_at: null,
    dismissed_at: o.dismissed ? '2026-12-16T10:00:00.000Z' : null,
  };
}

function column(
  name: string,
  status: AgentColumn['status'],
  findings: ColumnFinding[] = [],
  o: { duration?: number | null; cost?: number | null } = {},
): AgentColumn {
  return {
    run_id: `run-${name}`,
    agent_id: `agent-${name}`,
    agent_name: name,
    provider: 'openai',
    model: 'm',
    status,
    error: status === 'failed' ? 'boom' : null,
    verdict: status === 'done' ? 'comment' : null,
    score: status === 'done' ? 50 : null,
    summary: status === 'done' ? 's' : null,
    duration_ms: o.duration === undefined ? 1000 : o.duration,
    cost_usd: status === 'done' ? (o.cost === undefined ? 0.01 : o.cost) : null,
    findings,
  };
}

const ids = (xs: ColumnFinding[]) => xs.map((f) => f.id);
const range = (g: { start_line: number; end_line: number }) => [g.start_line, g.end_line];

describe('AC-8 grouping (H8)', () => {
  it('a chain 10-12, 12-20, 18-25 is one group with lines 10-25', () => {
    const fs = [finding('a.ts', 10, 12), finding('a.ts', 12, 20), finding('a.ts', 18, 25)];
    const groups = groupFindings([column('A', 'done', fs)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ file: 'a.ts', start_line: 10, end_line: 25 });
    expect(groups[0]!.takes[0]!.finding_ids.sort()).toEqual(ids(fs).sort());
  });

  it('single lines 27 and 28 are two groups', () => {
    const groups = groupFindings([column('A', 'done', [finding('a.ts', 27, 27), finding('a.ts', 28, 28)])]);
    expect(groups.map(range)).toEqual([[27, 27], [28, 28]]);
  });

  it('a.ts 5 and A.ts 5 are two groups (case-sensitive)', () => {
    const groups = groupFindings([column('A', 'done', [finding('a.ts', 5, 5), finding('A.ts', 5, 5)])]);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.file).sort()).toEqual(['A.ts', 'a.ts']);
  });

  it('findings of two agents that overlap share a group; a single finding is a group of its own', () => {
    const groups = groupFindings([
      column('A', 'done', [finding('a.ts', 10, 12, { id: 'a1' })]),
      column('B', 'done', [finding('a.ts', 12, 14, { id: 'b1' }), finding('a.ts', 40, 41, { id: 'b2' })]),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.takes.map((t) => t.finding_ids)).toEqual([['a1'], ['b1']]);
    expect(groups[1]!.takes.map((t) => [t.verdict, t.finding_ids])).toEqual([['ignored', []], ['WARNING', ['b2']]]);
  });

  it('a whole-file finding joins every finding of its file, and none of another file', () => {
    const groups = groupFindings([
      column('A', 'done', [finding('a.ts', 1, 100000, { id: 'whole' }), finding('b.ts', 3, 4, { id: 'other' })]),
      column('B', 'done', [finding('a.ts', 5, 6, { id: 'x' }), finding('a.ts', 900, 901, { id: 'y' })]),
    ]);
    const a = groups.filter((g) => g.file === 'a.ts');
    expect(a).toHaveLength(1);
    expect(a[0]!.takes.flatMap((t) => t.finding_ids).sort()).toEqual(['whole', 'x', 'y']);
    expect(groups.filter((g) => g.file === 'b.ts')).toHaveLength(1);
  });

  it('a reversed range (start > end) counts as min-max', () => {
    const groups = groupFindings([
      column('A', 'done', [finding('a.ts', 20, 10, { id: 'rev' }), finding('a.ts', 15, 16, { id: 'inside' })]),
    ]);
    expect(groups).toHaveLength(1);
    expect(range(groups[0]!)).toEqual([10, 20]);
    expect(groups[0]!.takes[0]!.finding_ids.sort()).toEqual(['inside', 'rev']);
  });

  it('every finding of a done column is in exactly one group; findings of a failed column are in none', () => {
    const a = [finding('a.ts', 1, 3), finding('a.ts', 3, 5), finding('b.ts', 9, 9), finding('a.ts', 50, 50)];
    const failed = [finding('z.ts', 1, 1, { id: 'ghost' })];
    const groups = groupFindings([column('A', 'done', a), column('F', 'failed', failed)]);
    const all = groups.flatMap((g) => g.takes.flatMap((t) => t.finding_ids));
    expect(all.sort()).toEqual(ids(a).sort());
    expect(new Set(all).size).toBe(all.length);
  });

  it('the same findings in another order give the same groups', () => {
    const fs = [
      finding('a.ts', 10, 12, { id: '1' }),
      finding('a.ts', 12, 20, { id: '2', severity: 'CRITICAL' }),
      finding('a.ts', 18, 25, { id: '3', severity: 'SUGGESTION' }),
      finding('b.ts', 4, 4, { id: '4' }),
      finding('a.ts', 27, 27, { id: '5' }),
    ];
    const other = [finding('a.ts', 12, 20, { id: '6' }), finding('b.ts', 4, 5, { id: '7' })];
    const base = groupFindings([column('A', 'done', fs), column('B', 'done', other)]);
    const shuffled = groupFindings([column('A', 'done', [fs[3]!, fs[4]!, fs[2]!, fs[0]!, fs[1]!]), column('B', 'done', [other[1]!, other[0]!])]);
    const norm = (gs: typeof base) =>
      gs.map((g) => ({ ...g, takes: g.takes.map((t) => ({ ...t, finding_ids: [...t.finding_ids].sort() })) }));
    expect(norm(shuffled)).toEqual(norm(base));
  });

  it('C-6: ordered by file, then start line', () => {
    const groups = groupFindings([
      column('A', 'done', [finding('b.ts', 1, 1), finding('a.ts', 30, 31), finding('a.ts', 2, 3)]),
    ]);
    expect(groups.map((g) => [g.file, g.start_line])).toEqual([['a.ts', 2], ['a.ts', 30], ['b.ts', 1]]);
  });

  it('C-6: title is the most severe finding; on a tie the first column', () => {
    const sev = groupFindings([
      column('A', 'done', [finding('a.ts', 1, 5, { severity: 'SUGGESTION', title: 'minor' })]),
      column('B', 'done', [finding('a.ts', 4, 6, { severity: 'CRITICAL', title: 'major' })]),
    ]);
    expect(sev[0]!.title).toBe('major');
    const tie = groupFindings([
      column('A', 'done', [finding('a.ts', 1, 5, { title: 'first column' })]),
      column('B', 'done', [finding('a.ts', 4, 6, { title: 'second column' })]),
    ]);
    expect(tie[0]!.title).toBe('first column');
  });
});

describe('AC-9 takes (H9)', () => {
  const group = () => {
    const a = column('A', 'done', [
      finding('a.ts', 10, 12, { id: 'w', severity: 'WARNING' }),
      finding('a.ts', 11, 11, { id: 's', severity: 'SUGGESTION' }),
    ]);
    const b = column('B', 'done', []);
    const c = column('C', 'failed');
    const d = column('D', 'running');
    const e = column('E', 'cancelled');
    return { a, b, c, d, e };
  };

  it('A: highest severity with both ids; B (done, nothing there): ignored with no id; none for C, D, E', () => {
    const { a, b, c, d, e } = group();
    const groups = groupFindings([a, b, c, d, e]);
    expect(groups).toHaveLength(1);
    const takes = groups[0]!.takes;
    expect(takes.map((t) => t.run_id)).toEqual(['run-A', 'run-B']);
    expect(takes[0]).toMatchObject({ run_id: 'run-A', agent_id: 'agent-A', verdict: 'WARNING' });
    expect([...takes[0]!.finding_ids].sort()).toEqual(['s', 'w']);
    expect(takes[1]).toEqual({ run_id: 'run-B', agent_id: 'agent-B', verdict: 'ignored', finding_ids: [] });
  });

  it('takes follow the column order', () => {
    const { a, b } = group();
    const groups = groupFindings([b, a]);
    expect(groups[0]!.takes.map((t) => t.run_id)).toEqual(['run-B', 'run-A']);
  });

  it('a dismissed or accepted finding changes no group', () => {
    const { a, b } = group();
    const before = groupFindings([a, b]);
    const dismissed = { ...a, findings: [finding('a.ts', 10, 12, { id: 'w', dismissed: true }), ...a.findings.slice(1)] };
    const accepted = { ...a, findings: a.findings.map((f) => ({ ...f, accepted_at: '2026-12-16T10:00:00.000Z' })) };
    expect(groupFindings([dismissed, b])).toEqual(before);
    expect(groupFindings([accepted, b])).toEqual(before);
  });
});

describe('AC-10 conflict (H10)', () => {
  const two = (x: Severity | null, y: Severity | null) =>
    groupFindings([
      column('A', 'done', x ? [finding('a.ts', 1, 3, { severity: x })] : []),
      column('B', 'done', y ? [finding('a.ts', 2, 4, { severity: y })] : []),
    ]);

  it('WARNING and ignored is a conflict', () => {
    const g = two('WARNING', null);
    expect(g).toHaveLength(1);
    expect(g[0]!.conflict).toBe(true);
  });
  it('CRITICAL and WARNING is a conflict', () => {
    expect(two('CRITICAL', 'WARNING')[0]!.conflict).toBe(true);
  });
  it('WARNING and WARNING is no conflict', () => {
    expect(two('WARNING', 'WARNING')[0]!.conflict).toBe(false);
  });
  it('a single take is no conflict', () => {
    const g = groupFindings([column('A', 'done', [finding('a.ts', 1, 3)])]);
    expect(g[0]!.takes).toHaveLength(1);
    expect(g[0]!.conflict).toBe(false);
  });
  it('a failed agent adds no take, so no conflict', () => {
    const g = groupFindings([column('A', 'done', [finding('a.ts', 1, 3)]), column('F', 'failed')]);
    expect(g[0]!.conflict).toBe(false);
  });
});

describe('C-3 totals (H17)', () => {
  it('largest duration and summed cost over the done columns only', () => {
    const t = runTotals([
      column('A', 'done', [], { duration: 6000, cost: 0.04 }),
      column('B', 'done', [], { duration: 8000, cost: 0.01 }),
      column('C', 'failed', [], { duration: 99000 }),
    ]);
    expect(t.total_duration_ms).toBe(8000);
    expect(t.total_cost_usd).toBeCloseTo(0.05, 10);
  });
  it('cost is null when one done column has an unknown cost; duration still counts', () => {
    const t = runTotals([
      column('A', 'done', [], { duration: 6000, cost: 0.04 }),
      column('B', 'done', [], { duration: 8000, cost: null }),
    ]);
    expect(t).toEqual({ total_duration_ms: 8000, total_cost_usd: null });
  });
  it('both are null without a done column', () => {
    expect(runTotals([column('A', 'running'), column('B', 'failed')])).toEqual({ total_duration_ms: null, total_cost_usd: null });
  });
});
