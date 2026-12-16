/**
 * Pure helpers of the multi-agent read API: columns, totals, finding groups.
 * No I/O, no model call; accepted/dismissed state never changes a result.
 */
import type { AgentColumn, ColumnFinding, FindingGroup, GroupTake, Severity } from '@devdigest/shared';
import type { AgentRunRow, FindingRow } from '../../db/rows.js';
import { findingRowToDto } from '../_shared/finding-dto.js';

const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 0, WARNING: 1, SUGGESTION: 2 };

/** What the repository returns for one agent run of a multi-agent run. */
export interface ColumnRow {
  run: AgentRunRow;
  agentName: string | null;
  review: { verdict: string | null; summary: string | null } | null;
  findings: FindingRow[];
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Severity, file, start line, then end line and id, so the database order never matters. */
export function compareFindings(a: ColumnFinding, b: ColumnFinding): number {
  return (
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    cmp(a.file, b.file) ||
    a.start_line - b.start_line ||
    a.end_line - b.end_line ||
    cmp(a.id, b.id)
  );
}

export function toColumn(row: ColumnRow): AgentColumn {
  const { run, review } = row;
  const done = run.status === 'done';
  return {
    run_id: run.id,
    agent_id: run.agentId,
    agent_name: row.agentName,
    provider: run.provider,
    model: run.model,
    status: (run.status ?? 'failed') as AgentColumn['status'],
    error: run.error,
    verdict: done ? ((review?.verdict as AgentColumn['verdict']) ?? null) : null,
    score: done ? run.score : null,
    summary: done ? (review?.summary ?? null) : null,
    duration_ms: run.durationMs,
    cost_usd: done ? run.costUsd : null,
    findings: done ? row.findings.map(findingRowToDto).sort(compareFindings) : [],
  };
}

/** Totals over the `done` columns only (C-3). */
export function runTotals(columns: AgentColumn[]): {
  total_duration_ms: number | null;
  total_cost_usd: number | null;
} {
  const done = columns.filter((c) => c.status === 'done');
  const durations = done.map((c) => c.duration_ms).filter((d): d is number => d !== null);
  const costs = done.map((c) => c.cost_usd);
  return {
    total_duration_ms: durations.length ? Math.max(...durations) : null,
    total_cost_usd:
      done.length === 0 || costs.some((c) => c === null)
        ? null
        : costs.reduce<number>((sum, c) => sum + (c ?? 0), 0),
  };
}

interface Item {
  finding: ColumnFinding;
  col: number;
  lo: number;
  hi: number;
}

function compareItems(a: Item, b: Item): number {
  return a.lo - b.lo || a.hi - b.hi || compareFindings(a.finding, b.finding) || a.col - b.col;
}

/** A group is a chain of overlapping line ranges in one file (both ends included). */
export function groupFindings(columns: AgentColumn[]): FindingGroup[] {
  const done = columns.map((c, col) => ({ c, col })).filter(({ c }) => c.status === 'done');

  const byFile = new Map<string, Item[]>();
  for (const { c, col } of done) {
    for (const finding of c.findings) {
      const lo = Math.min(finding.start_line, finding.end_line);
      const hi = Math.max(finding.start_line, finding.end_line);
      const list = byFile.get(finding.file) ?? [];
      list.push({ finding, col, lo, hi });
      byFile.set(finding.file, list);
    }
  }

  const buckets: { file: string; items: Item[] }[] = [];
  for (const [file, items] of byFile) {
    items.sort(compareItems);
    let current: Item[] = [];
    let high = -Infinity;
    for (const item of items) {
      if (current.length > 0 && item.lo > high) {
        buckets.push({ file, items: current });
        current = [];
        high = -Infinity;
      }
      current.push(item);
      high = Math.max(high, item.hi);
    }
    if (current.length > 0) buckets.push({ file, items: current });
  }

  const groups = buckets.map(({ file, items }): FindingGroup => {
    const lo = Math.min(...items.map((i) => i.lo));
    const hi = Math.max(...items.map((i) => i.hi));
    const first = [...items].sort(
      (a, b) =>
        SEVERITY_RANK[a.finding.severity] - SEVERITY_RANK[b.finding.severity] ||
        a.col - b.col ||
        compareFindings(a.finding, b.finding),
    )[0] as Item;

    const takes: GroupTake[] = done.map(({ c, col }) => {
      const mine = items.filter((i) => i.col === col).map((i) => i.finding).sort(compareFindings);
      const top = mine[0];
      return {
        run_id: c.run_id,
        agent_id: c.agent_id,
        verdict: top ? top.severity : 'ignored',
        finding_ids: mine.map((f) => f.id),
      };
    });

    return {
      file,
      start_line: lo,
      end_line: hi,
      title: first.finding.title,
      conflict: new Set(takes.map((t) => t.verdict)).size > 1,
      takes,
    };
  });

  return groups.sort((a, b) => cmp(a.file, b.file) || a.start_line - b.start_line || a.end_line - b.end_line);
}
