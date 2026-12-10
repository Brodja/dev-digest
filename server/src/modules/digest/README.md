# digest

Formatting helpers for the PR digest: the largest changed files and the total
patch size, rendered with [pretty-bytes](https://github.com/sindresorhus/pretty-bytes).

- `largestFiles(files, limit)` — at most `limit` lines, biggest first, as `path (12.3 kB)`.
- `totalSize(files)` — the sum of all patch sizes.

Pure functions: no I/O, no container.
