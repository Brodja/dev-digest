# Workflow retro ledger

One row per `/workflow-retro` ([skill](../../.claude/skills/workflow-retro/SKILL.md)), newest last — the
trend of multi-agent runs (`/run-plan`, `spec-creator`, `implementation-planner`) over time. Rows are
appended by the skill and never edited. Cost is an estimate at API list prices
([prices.json](../../.claude/skills/workflow-retro/scripts/prices.json)); *active* excludes gaps over
5 minutes (waiting for the user); `—` = not measured (the default mode has no token split).

| Date | Feature / plan | Session | Agents | Tokens (in · out · cache r · cache w) | Est. $ | Wall / active | Fix rounds | Top-3 actions |
|------|----------------|---------|--------|----------------------------------------|--------|---------------|------------|---------------|
| 2026-12-03 | project-context-p1 | 028bfe96 | 7 | 12.65M (in 300 · out 138.9k · cr 11.99M · cw 513.1k) | $5.88 | 47m24s / 47m24s | 1 | plan §12 decisions into slice.mjs --tasks/--handoff; split test-writer by package + tell it integration tests are available; briefs name slice files by path |
| 2026-12-03 | project-context-p2a | f232b5ce | 8 | 9.00M (in 274 · out 111.7k · cr 8.35M · cw 541.3k) | $4.70 | 23m32s / 23m32s | 1 | plan-verifier opens C-n contract files and judges untested clauses on code in its first pass; enforce implementer SKILL.md reads via agent-guard; retro.mjs per-AC over plan-cited IDs, bite flips not Chk ✗ |
| 2026-12-04 | project-context-p2b | fc96457a | 9 | 33.35M (in 594 · out 288.7k · cr 31.78M · cw 1.28M) | $9.67 | 14h24m / 40m40s | 1 | planner checks plan decisions against AC wording before approval (H25 0-token vs AC-7 caused the fix round); checks.mjs full runs the plan's check-type H items (H21) and prints them; owns allows INSIGHTS.md appends from test-writers |
| 2026-12-04 | project-context-p3 | 602a5597 | 6 | 8.79M (in 270 · out 95.1k · cr 8.17M · cw 526.1k) | $3.21 | 26m59s / 16m52s | 0 | plan Owns lists the test fixtures a changed ports type breaks (15 NEW after T2); checks.mjs full prints the §9 non-vitest checks (lockfile diff, contract diff, depcruise) so the verifier needs no PARTIAL; enforce implementer SKILL.md reads (none read again) |
