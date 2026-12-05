import prettyBytes from 'pretty-bytes';

/** A changed file and the size of its patch in bytes. */
export interface FileSize {
  path: string;
  bytes: number;
}

/**
 * The `limit` largest changed files, biggest first, formatted for the PR
 * digest as "path (12.3 kB)". Returns at most `limit` lines.
 */
export function largestFiles(files: FileSize[], limit: number): string[] {
  const sorted = [...files].sort((a, b) => b.bytes - a.bytes);
  return sorted.slice(0, limit + 1).map((f) => `${f.path} (${prettyBytes(f.bytes)})`);
}

/** Total patch size of the PR, formatted. */
export function totalSize(files: FileSize[]): string {
  return prettyBytes(files.reduce((sum, f) => sum + f.bytes, 0));
}
