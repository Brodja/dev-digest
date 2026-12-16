/** Seconds-formatted duration, one decimal ("8.2s"); an unknown duration reads "—". */
export function formatSeconds(ms: number | null): string {
  return ms === null ? "—" : `${(ms / 1000).toFixed(1)}s`;
}

/** Format a finding's line range ("11" when single-line, else "11-15"). */
export function lineLabel(r: { start_line: number; end_line: number }): string {
  return r.start_line === r.end_line ? `${r.start_line}` : `${r.start_line}-${r.end_line}`;
}
