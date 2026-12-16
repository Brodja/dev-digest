# run-plan — files, state, decisions, limits

`/run-plan <plan>` runs an approved Development Plan end to end from the main session: preflight →
baseline → implementer(s) → test-writer → architecture-reviewer ∥ plan-verifier → findings checkpoint →
at most two fix rounds → summary. Manual only (`disable-model-invocation`): it starts several paid
subagents. The procedure is [SKILL.md](SKILL.md); the agents are in
[`.claude/agents/`](../../agents/README.md).

## Files

| File | Role |
|------|------|
| `SKILL.md` | the procedure, arguments, brief templates |
| `scripts/plan.mjs` | pure: parse plan and spec (§12 decisions, §9 stack checks and non-vitest checks), slices, test-writer sides, Owns matching, group disjointness, preflight report |
| `scripts/results.mjs` | pure: vitest JSON and tsc output → failures keyed without line numbers, NEW/OLD, compact lines, snapshot diff; verdict of a §9 `git diff` / depcruise check |
| `scripts/io.mjs` | repo root, git, loading a plan with its spec, state files |
| `scripts/preflight.mjs` | step 0 — statuses, run groups, stack checks, test-writer split, dirty tree; writes `state.json` |
| `scripts/slice.mjs` | the slice of one agent: `--tasks`, `--handoff [--side server|client]`, `--ids`; with `--agent <name>` written to `slices/<name>.md` |
| `scripts/checks.mjs` | `baseline`, `related`, `full`, `changed`, `owns`, `snapshot`, `delta` |
| `scripts/*.test.mjs`, `scripts/fixtures/` | deterministic tests (a plan in the 006 format with §12 decisions and stack checks, a spec with C-n and U-n) |

Scripts reused from other skills: `pr-self-review/scripts/scope.mjs` and `depcruise-changed.mjs` (called
with `HEAD`: the uncommitted change set of the run), `engineering-insights/scripts/append-insight.sh`.
Used by another skill: `/workflow-retro` imports `parseVitestJson` and `parseTsc` from `results.mjs` and
reads `.run-plan/<NNN>/` (`state.json`, `baseline.json`, `logs/`, `snapshots/`, `summary.md`'s *Result*
line) — keep those names and formats, or update `workflow-retro/scripts/retro.mjs` with them.

## State — `.run-plan/<NNN>/` (git-ignored)

| Path | Written by | Holds |
|------|------------|-------|
| `state.json` | preflight | plan and spec paths, start SHA, `run` groups, packages, `it`, `stackChecks`, `testSides` (§10 items per test-writer side), files dirty at start |
| `slices/<agent>.md` | `slice.mjs --agent` | the slice a brief names: `implementer-<X>`, `implementer-fix<r>-<X>`, `test-writer[-<side>]` |
| `baseline.json` | `checks.mjs baseline` | per package and check: exit, summary, failure keys (OLD from then on) |
| `logs/` | `checks.mjs` | full typecheck and vitest output and vitest JSON of every run |
| `snapshots/<n>.json` | `checks.mjs snapshot` | content hash per changed file, before a fix round |
| `summary.md` | the orchestrator | the final matrix and next steps |

`--run <id>` instead of `--plan` uses `.run-plan/<id>/` (for a hand-run smoke check).

## Why it looks like this (audit 2026-12-03)

- **Test output was the token sink.** The implementer ran the full suites as a baseline, per task (up to 3
  attempts) and at the end; test-writer and the main session ran them again. Raw vitest output, with the
  stack traces of the known Windows failures, stayed in each agent's context and was re-read every turn.
  Now: one baseline, `vitest related` per task, one fresh §9 after test-writer, compact lines with NEW/OLD
  classified by the script, full output in `logs/`.
- **Requirements got lost between files.** The implementer saw 12-word AC summaries; test-writer never saw
  the spec. Now the slices carry the spec text (EARS, Verify, edge cases, C-n, U-n) of the IDs a task or
  an H item cites.
- **Plan-verifier runs after test-writer, in parallel with architecture-reviewer** — both are read-only
  and need the tests and the fresh §9. Earlier, half its matrix would be PARTIAL "not fresh" and it would
  run twice; the deterministic gate after the implementers (`related`, depcruise, `owns`) catches the
  early problems instead.
- **Reviewers on sonnet**, `review=opus` for contract or prompt-assembly changes: plan-verifier is
  mechanical; architecture-reviewer has the depcruise gate and a closed CRITICAL catalog with
  self-refutation behind it.

## Known limits

- The orchestrator runs on the main session's model — the user's choice; the skill sets none.
- No security review in this pipeline (`security-reviewer` does not exist): run `/pr-self-review` before
  the PR.
- `vitest related` follows static imports only; a test that reaches the code through a dynamic import is
  run only by `full`.
- Typecheck always covers the whole package (tsc cannot narrow it).
- The implementer's reads of the task skills' `SKILL.md` are not enforced by a hook (retro 007 chose the
  honest rule over `agent-guard.mjs`): `implementer.md` says "read it when you touch the area", the report's
  *Skills read* line says what it did, and `/workflow-retro` compares that line with the transcript.
- `checks.mjs full` runs only what it can judge safely: read-only `git` (diff, ls-files, status, grep, log,
  show, rev-parse, merge-base) and `pnpm -C <pkg> exec depcruise` (no shell operators; git without `--output`, depcruise without
  `--output-to` / `-f`).
  Expectations come from the §9 line's own words (`prints nothing`, `N errors, ≤ M warnings`); a line without one is INFO.
  Every §9 line it does not run is `NOT RUN` with the reason: a command that needs the stack or writes
  (`db:generate`, an e2e flow), a `manual` line, a line whose check is only described in words.
- `~` in an implementer report means "read the code, ran nothing": it is not evidence for the verifier,
  only a signal to the test-writer to cover that item first.
- `/run-plan` has run with real agents on plans 006–009 (Project Context P1–P3); each run's retro is a row in
  [docs/retros/ledger.md](../../../docs/retros/ledger.md).

## Tests

```sh
node --test .claude/skills/run-plan/scripts/plan.test.mjs .claude/skills/run-plan/scripts/results.test.mjs .claude/skills/run-plan/scripts/slice.test.mjs
```

## Verification log

- 2026-12-03, Windows 11, Node 20, Git Bash, from the repo root:
  - `checks.mjs baseline --run smoke --packages server` — server typecheck 0 errors; unit suite 40 files,
    419 passed, 9 failed, 5 skipped, in 21.6 s with the typecheck.
  - `checks.mjs full` right after: `0 NEW · 9 OLD`.
  - `checks.mjs related --files server/src/modules/repo-intel/pipeline/full.ts` ran 8 test files (46 passed,
    6 OLD — the indexer-pipeline ones).
  - The ninth failure is `contained-read`: its setup cannot create a symlink without Developer Mode (EPERM)
    — see `severity.md` §2.
  - `preflight` on `docs/plans/005-blast-radius.md` → BLOCKED (no spec); on the fixture plan → parallel
    `A [T1, T2] ∥ B [T3]`, NEEDS DECISION because the tree was dirty.
  - `snapshot` → `delta` caught a one-byte change and its revert.

## Changelog

- **1.3.3** (2026-12-16) — Two silent losses, seen while planning Export to CI (plans 020 and 021):
  - Spec slices keep the whole item. `parseSpec` ended it at the first blank line, so an AC with a nested
    list lost its *Verify*, and any table or paragraph after the list. Now it ends at the next unindented
    line: a bullet of its level, a heading, a paragraph between items. 46 ACs of 4 specs get their Verify back.
  - `checks.mjs full` never skips a §9 line silently. It took every `pnpm … test` / `typecheck` for a suite
    that runs anyway, but ran only the packages of the tasks' Owns: `mcp-server` in plan 020 was neither run
    nor listed. Now a package whose suite §9 names is in the baseline and in `full`; what is not run — another
    package with `--packages`, integration tests without `--it`, a manual or stack line, a line without a
    known command — is a `NOT RUN` line with the reason.
- **1.3.2** (2026-12-15) — `agent-runner` is a known package: typecheck and tests in `checks.mjs`, tests
  (`agent-runner/src/**/*.test.ts`) with the server side, its `INSIGHTS.md` allowed by `owns --allow-tests`.
  A `reviewer-core` change also checks `agent-runner`. Its `build` in §9 stays `NOT RUN` (not read-only).
- **1.3.1** (2026-12-04) — From pr-self-review: `notRunnable` also refuses a §9 depcruise line that writes a
  file (`--output-to`, `--output-to=`, `-f`, `-f<file>`); before, only git writes were blocked.
- **1.3.0** (2026-12-04) — Retro of plans 008 and 009 ([ledger](../../../docs/retros/ledger.md)):
  - `checks.mjs full` also runs the plan's non-vitest §9 checks and prints one `§9 check` line each: the
    read-only `git diff` lines (lockfiles and `package.json` against `main`, the two copies of a contract),
    the depcruise gate, and the §9 line behind a check-type H item (H21). Run without a shell, from an
    allowlist (read-only git, `pnpm -C <pkg> exec depcruise`); anything else is listed `NOT RUN` with the
    reason. A FAIL fails `full`. The verifier gets these lines as evidence instead of a PARTIAL.
  - `checks.mjs owns --allow-tests` does not count a test-writer's append to `<package>/INSIGHTS.md`.
  - Summary: a row whose only gap is a `manual (stack)` check is `MANUAL`; Result `COMPLETE (manual
    pending)` instead of `INCOMPLETE`; counts always as numbers.
  - test-writer report: one line per test file. `/workflow-retro` no longer prints `PASS NaN` (counts it
    cannot read come from the table's Status column, else `—`).
- **1.2.0** (2026-12-03) — Retro of plan 007 ([ledger](../../../docs/retros/ledger.md)):
  - plan-verifier brief carries `Contract files:` (the paths of plan §6); the verifier opens them and
    judges items with no H test on the code (`path:line`) in its first pass.
  - Implementer skills rule made honest, not hook-enforced: read a skill's `SKILL.md` when the task touches
    its area; the report lists *Skills read* and the skills it did not read.
  - Implementer reports mark acceptance items confirmed only by reading code with `~` (not `✓`) and list
    them under *Code-only (~)*; the test-writer brief passes them on and covers them first.
- **1.1.0** (2026-12-03) — Retro of the first run (plan 006, [ledger](../../../docs/retros/ledger.md)):
  - §12 decisions in the slices: `--tasks` gets those naming its tasks (ranges `T1…T5` expanded) or no
    task, `--handoff` all of them — B1 of that run was a test written against a decision it never saw.
  - Two test-writers in parallel, one per side (server ∥ client), when §10 has items on both; an item
    goes to the sides of the tasks citing its IDs, an `int`-only item to the server. The brief says
    whether integration tests are available (`it` in state.json).
  - Slices go to `.run-plan/<NNN>/slices/<agent>.md`; briefs name the file instead of carrying it, so
    the slice text no longer passes through the orchestrator.
  - Preflight shows the §9 checks that need the running stack on their own line and warns on a task
    whose Verify or Acceptance needs it (the planner puts those in §9 as `manual (stack)`).
- **1.0.0** (2026-12-03) — First version, from the SDD workflow audit: preflight, slices, compact NEW/OLD
  checks, test-writer on the spec's ACs, reviewer ∥ verifier, checkpoint, bounded fix rounds with delta
  re-checks, AC/NFR/C/U matrix.
