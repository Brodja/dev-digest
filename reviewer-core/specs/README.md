# reviewer-core — specs

Feature specs (what we build, why, and how we know it is done), written before the plan.
Only specs whose feature stays inside `reviewer-core/`; a feature that touches two or more packages has its spec in
the top-level [specs/](../../specs/README.md), which also holds the rules for names, IDs and status.

File name: `YYYY-MM-DD-<feature-slug>.md` (e.g. `2026-12-03-severity-filter.md`), Spec ID
`SPEC-YYYY-MM-DD-<feature-slug>`. Written with the user by the
[`spec-creator`](../../.claude/agents/spec-creator.md) agent.
Legacy specs `NNN-<feature>.md` stay as they are (name and format); the new format applies only to new specs.
