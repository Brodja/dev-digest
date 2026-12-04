# e2e — insights

Entry format: `YYYY-MM-DD · category · insight · file:line`

- 2026-12-03 · fix · npm --prefix e2e run typecheck failing with TS2688 (cannot find type definition file for 'node') means e2e/node_modules is not installed - tsconfig types: ['node'] needs @types/node from the lockfile; npm --prefix e2e ci fixed it with the lock unchanged (0 errors), so treat this 'OLD' failure in run-plan baselines as environment, not code · e2e/tsconfig.json:7, e2e/package.json:14
