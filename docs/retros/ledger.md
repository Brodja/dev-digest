# Workflow retro ledger

One row per `/workflow-retro` ([skill](../../.claude/skills/workflow-retro/SKILL.md)), newest last — the
trend of multi-agent runs (`/run-plan`, `spec-creator`, `implementation-planner`) over time. Rows are
appended by the skill and never edited. Cost is an estimate at API list prices
([prices.json](../../.claude/skills/workflow-retro/scripts/prices.json)); *active* excludes gaps over
5 minutes (waiting for the user); `—` = not measured (the default mode has no token split).

| Date | Feature / plan | Session | Agents | Tokens (in · out · cache r · cache w) | Est. $ | Wall / active | Fix rounds | Top-3 actions |
|------|----------------|---------|--------|----------------------------------------|--------|---------------|------------|---------------|
