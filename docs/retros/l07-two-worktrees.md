# L07 — two features in two worktrees: cost, time, conflicts

Retrospective of the two features built in parallel: **A** Multi-Agent Review
([spec](../../specs/2026-12-15-multi-agent-review.md), plans [018](../plans/018-multi-agent-review-api.md),
[019](../plans/019-multi-agent-review-screens.md), PR #28) and **B** Export to CI
([spec](../../specs/2026-12-15-export-to-ci.md), plans [020](../plans/020-export-to-ci-runner-export.md),
[021](../plans/021-export-to-ci-results-api.md), [022](../plans/022-export-to-ci-screens.md), PR #29).
One ledger row per `/run-plan` is in [ledger.md](ledger.md).

**Method.** `workflow-retro/scripts/retro.mjs` on the journals of all 14 working sessions, 2026-12-15 to 2026-12-17.
Cost is an **estimate at API list prices**; a subscription is not billed per token. *Active* leaves out gaps over
5 minutes. The overlap is the intersection of the active intervals of A and B, subagents included.

## 1. What it cost

| Part | Sessions | Subagents | Tokens | Est. $ | Active | Start → merge |
|------|----------|-----------|--------|--------|--------|---------------|
| Shared: `agent-runner`, both specs, two fixes (PR #24–#27) | 2 | 5 | 29.2M | $22.29 | 1h00m | — |
| A — Multi-Agent Review | 5 | 12 | 76.5M | $40.49 | 2h09m | 3h22m |
| B — Export to CI | 7 | 29 | 123.8M | $68.08 | 3h48m | 23h45m, with a pause of 17h46m |
| **Sum** | **14** | **46** | **229.5M** | **$130.86** | | |

Checking was done in a separate reviewer session (its own tests, mutations, browser and live GitHub checks):
156.1M tokens, $53.27, 3h03m active. The time the person spent was not measured.

**By stage (A + B, $108.57).**

| Stage | Est. $ |
|-------|--------|
| Five plans (018–022) | $43.01 |
| Five `/run-plan` runs | $47.29 |
| Two self-reviews with their fixes, documentation and an eval fix | $18.28 |

The main sessions (Opus) took about half of the money ($55.87), the planners (Opus) a quarter ($27.49), and all
implementers, test writers and reviewers (Sonnet) the last quarter ($25.21).

## 2. What working in parallel gave

- **113 minutes** both worktrees were active at the same time.
- Active time is 357 minutes in sum and 244 on the clock: **−32 % of waiting**. Cost did not go down.
- A was merged first; B then took it in. B waited for nothing in P1 and P2, because the specs had fixed the
  boundaries before the start.

## 3. Conflicts and repeats

- **4 conflicting files** in the merge of A into B, all small: `_journal.json` and `0017_snapshot.json` (both
  branches had made a migration 0017; the one of B was generated anew as 0018), `server/INSIGHTS.md`, and two
  neighbouring imports in `modules/reviews/repository.ts`. Only the last one was not foreseen.
- 12 files were changed by both features (149 and 145 files in all): indexes, READMEs, the navigation, the
  migration journal and one repository class.
- Fix rounds inside `/run-plan`: 018 — 0, 019 — 2, 020 — 1, 021 — 1, 022 — 1.

## 4. One agent against three (2026-12-17, the same PR, `devdigest-context-fixture` #1)

| Run | Agents | Wall | Sum of agents | Tokens (in · out) | Cost |
|-----|--------|------|---------------|-------------------|------|
| `69dcfed5` | Security | 4.6 s | 4.1 s | 3 481 · 706 | $0.00066 |
| `d757f70f` | Security, Test Quality, API Contract | 4.7 s | 8.9 s | 11 819 · 1 350 | $0.00160 |

Three agents took the same time as one and cost 2.4 times as much; tokens grew 3.1 times. One run of each is a
sample, not a benchmark: the same Security agent cost $0.00066 and then $0.00028 for the same input, because
OpenRouter picks the provider, and in CI it took 3.3 s one day and 20.4 s another.

In GitHub Actions two agents reviewed a PR in 49 s (whole job) for $0.00095, one after the other.

## 5. What the checks caught after a green run

- **Plan 022:** 6 of 26 deliberate code breaks passed the tests. One test looked correct but checked nothing:
  `React.StrictMode` below the providers does not run effects twice.
- **Plan 022:** a task was reported as done while "CI gate" was still in Config; all checks were green.
- **Self-review of B:** an old bug in `parseUnifiedDiff` (an added line `++ b/x` was read as a file header) let a PR
  hide its findings from the CI gate.
- **Browser:** the planner had measured one mockup from a scaled-down picture, so the step was too narrow.

## 6. Next time

1. The test writer breaks the **code**, not the expected value, at least once per requirement: 6 missed breaks in 022.
2. Fixes after a self-review go to a new short session: the session of B cost $10.94, $10.26 of it in the main Opus
   context.
3. Planners get a short map of the files they need: 143–182 tool calls and $5–6.5 for each plan.
