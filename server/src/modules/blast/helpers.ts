import type {
  BlastCaller,
  BlastDegradedReason,
  BlastIndexStatus,
  BlastRadiusResponse,
  ChangedSymbol,
  DownstreamImpact,
} from '@devdigest/shared';

/**
 * Structural view of the repo-intel facade's blast result. Declared here (not
 * imported from modules/repo-intel) so this module depends on `container.*`
 * only, never on another feature's files.
 */
export interface BlastInputCaller {
  file: string;
  symbol: string;
  /** The changed symbol this caller reaches. */
  viaSymbol: string;
  line: number;
  rank: number;
}

export interface BlastInput {
  changedSymbols: ReadonlyArray<{ file: string; name: string; kind: string }>;
  callers: ReadonlyArray<BlastInputCaller>;
  factsByFile?: Record<string, { endpoints: string[]; crons: string[] }>;
  degraded?: boolean;
  reason?: BlastDegradedReason;
}

export interface BlastMeta {
  indexStatus: BlastIndexStatus;
  lastIndexedSha: string;
  defaultBranch: string;
  maxCallers: number;
}

interface Group {
  symbol: string;
  rows: BlastInputCaller[];
  maxRank: number;
  endpoints: string[];
  crons: string[];
}

function pushUnique(into: string[], values: readonly string[] | undefined): void {
  if (!values) return;
  for (const v of values) if (!into.includes(v)) into.push(v);
}

/** Pure mapping of the facade result to the API response (plan 005 §6.2). */
export function mapBlast(input: BlastInput, meta: BlastMeta): BlastRadiusResponse {
  const degraded = input.degraded === true;
  const reason: BlastDegradedReason | null = degraded ? (input.reason ?? 'no_data') : null;

  const declFiles = new Map<string, Set<string>>();
  for (const s of input.changedSymbols) {
    const files = declFiles.get(s.name) ?? new Set<string>();
    files.add(s.file);
    declFiles.set(s.name, files);
  }

  // 1. Group by viaSymbol; a caller inside the symbol's own declaring file is not downstream.
  const byVia = new Map<string, BlastInputCaller[]>();
  for (const c of input.callers) {
    if (declFiles.get(c.viaSymbol)?.has(c.file)) continue;
    const rows = byVia.get(c.viaSymbol);
    if (rows) rows.push(c);
    else byVia.set(c.viaSymbol, [c]);
  }

  // 2/3. Callers sorted per group; endpoints/crons = union of the callers' file facts.
  const groups: Group[] = [];
  for (const [symbol, rows] of byVia) {
    rows.sort((a, b) => b.rank - a.rank || a.file.localeCompare(b.file) || a.line - b.line);
    const endpoints: string[] = [];
    const crons: string[] = [];
    for (const r of rows) {
      const facts = input.factsByFile?.[r.file];
      pushUnique(endpoints, facts?.endpoints);
      pushUnique(crons, facts?.crons);
    }
    groups.push({ symbol, rows, maxRank: rows[0]?.rank ?? 0, endpoints, crons });
  }
  groups.sort(
    (a, b) =>
      b.maxRank - a.maxRank || b.rows.length - a.rows.length || a.symbol.localeCompare(b.symbol),
  );

  const downstream: DownstreamImpact[] = groups.map((g) => ({
    symbol: g.symbol,
    callers: g.rows.map((r): BlastCaller => ({ name: r.symbol, file: r.file, line: r.line })),
    endpoints_affected: g.endpoints,
    crons_affected: g.crons,
  }));

  const changed_symbols: ChangedSymbol[] = input.changedSymbols.map((s) => ({
    name: s.name,
    file: s.file,
    kind: s.kind,
  }));

  // 4. Counts + summary.
  const endpointSet = new Set(groups.flatMap((g) => g.endpoints));
  const cronSet = new Set(groups.flatMap((g) => g.crons));
  const counts = {
    symbols: changed_symbols.length,
    callers: groups.reduce((n, g) => n + g.rows.length, 0),
    endpoints: endpointSet.size,
    crons: cronSet.size,
  };
  const summary =
    `${counts.symbols} changed symbol(s), ${counts.callers} caller(s), ` +
    `${counts.endpoints} endpoint(s), ${counts.crons} cron(s)` +
    (reason ? `; index degraded: ${reason}` : '');

  // 5/6. Truncation applies to the index path only; links point at the indexed sha.
  const fromIndex = !degraded;
  return {
    changed_symbols,
    downstream,
    summary,
    counts,
    degraded,
    reason,
    index_status: meta.indexStatus,
    blob_ref: fromIndex && meta.lastIndexedSha ? meta.lastIndexedSha : meta.defaultBranch,
    max_callers: meta.maxCallers,
    callers_truncated: fromIndex && groups.some((g) => g.rows.length >= meta.maxCallers),
  };
}
