export interface PullRequestRow {
  id: string;
  updatedAt: string;
  draft: boolean;
}

const DAY_MS = 86_400_000;

export function stalePullRequests(rows: PullRequestRow[], maxAgeDays: number): string[] {
  if (maxAgeDays <= 0) throw new RangeError(`maxAgeDays must be positive, got ${maxAgeDays}`);
  const cutoff = Date.now() - maxAgeDays * DAY_MS;
  return rows
    .filter((row) => !row.draft && Date.parse(row.updatedAt) < cutoff)
    .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
    .map((row) => row.id);
}
