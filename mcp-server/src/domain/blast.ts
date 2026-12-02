import type { BlastRadiusResponse } from '@devdigest/shared';
import type { DevDigestApi } from '../api/port.js';
import { log } from '../log.js';
import { budgetExhausted, createBudget, withBudget } from './budget.js';
import {
  BLAST_BUDGET_MS,
  MAX_BLAST_FACT_LEN,
  MAX_BLAST_FACTS,
  MAX_BLAST_GROUPS,
  MAX_BLAST_SYMBOLS,
  MAX_FILE,
  WARMUP_TIMEOUT_MS,
  truncate,
} from './constants.js';
import { resolvePull, resolveRepo } from './resolve.js';

/** What the tool returns: the server's response, cut to the limits, plus what was cut. */
export type BlastView = BlastRadiusResponse & {
  omitted: {
    changed_symbols: number;
    downstream: number;
    callers: number;
    endpoints: number;
    crons: number;
  };
};

/** At most MAX_BLAST_FACTS items, each cut to MAX_BLAST_FACT_LEN chars, in server order. */
function capFacts(items: string[]): string[] {
  return items.slice(0, MAX_BLAST_FACTS).map((t) => truncate(t, MAX_BLAST_FACT_LEN));
}

/**
 * Keeps the server's order: at most MAX_BLAST_SYMBOLS symbols and MAX_BLAST_GROUPS
 * downstream groups; callers per group up to the server's own `max_callers`, so
 * MCP never cuts below what the UI shows. `counts` stay the full numbers;
 * `omitted` says how much was cut. Text is repository data.
 */
export function formatBlast(res: BlastRadiusResponse): BlastView {
  const symbols = res.changed_symbols.slice(0, MAX_BLAST_SYMBOLS).map((s) => ({
    name: truncate(s.name, MAX_FILE),
    file: truncate(s.file, MAX_FILE),
    kind: s.kind,
  }));

  const groups = res.downstream.slice(0, MAX_BLAST_GROUPS);
  const downstream = groups.map((g) => ({
    symbol: truncate(g.symbol, MAX_FILE),
    callers: g.callers.slice(0, res.max_callers).map((c) => ({
      name: truncate(c.name, MAX_FILE),
      file: truncate(c.file, MAX_FILE),
      line: c.line,
    })),
    endpoints_affected: capFacts(g.endpoints_affected),
    crons_affected: capFacts(g.crons_affected),
  }));

  const total = (pick: (g: BlastRadiusResponse['downstream'][number]) => number) =>
    res.downstream.reduce((n, g) => n + pick(g), 0);
  const shown = (pick: (g: (typeof downstream)[number]) => number) =>
    downstream.reduce((n, g) => n + pick(g), 0);
  const totalCallers = res.downstream.reduce((n, g) => n + g.callers.length, 0);
  const shownCallers = downstream.reduce((n, g) => n + g.callers.length, 0);

  return {
    ...res,
    changed_symbols: symbols,
    downstream,
    omitted: {
      changed_symbols: res.changed_symbols.length - symbols.length,
      downstream: res.downstream.length - downstream.length,
      callers: totalCallers - shownCallers,
      endpoints:
        total((g) => g.endpoints_affected.length) - shown((g) => g.endpoints_affected.length),
      crons: total((g) => g.crons_affected.length) - shown((g) => g.crons_affected.length),
    },
  };
}

export interface BlastDeps {
  api: DevDigestApi;
  now: () => number;
}

/** repo/pr → warm the PR files → the blast radius from the API, formatted. */
export async function readBlast(
  deps: BlastDeps,
  input: { repo: string; pr: number },
): Promise<BlastView> {
  const budget = createBudget(deps.now, BLAST_BUDGET_MS);
  const limited = withBudget(deps.api, budget, 'get_blast_radius');
  const repo = await resolveRepo(limited, input.repo);
  const pr = await resolvePull(limited, repo, input.pr);

  // The API fills pr_files (the changed-file list the blast is computed from) only on GET /pulls/:id.
  // A failed warm-up is not fatal: the blast may then be empty or degraded.
  if (budget.remainingMs() <= 0) throw budgetExhausted('get_blast_radius');
  try {
    await deps.api.getPull(pr.id, { timeoutMs: budget.timeout(WARMUP_TIMEOUT_MS) });
  } catch (err) {
    log(`diff warm-up failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  return formatBlast(await limited.getBlast(pr.id));
}
