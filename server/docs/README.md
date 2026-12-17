# server — docs

Long-form docs for this package that don't belong in its README: design notes, decisions, how-it-works write-ups.
One topic per file, kebab-case name (e.g. `review-run-lifecycle.md`); list every new doc below.

## Docs

- [eval-pipeline.md](eval-pipeline.md) — explanation: eval cases, run lifecycle, scoring without a model, restart reaper, `pnpm verify:l06`, known limits.
- [eval-api.md](eval-api.md) — reference: eval routes, error codes, limits, statuses, tables.
- [multi-agent.md](multi-agent.md) — explanation: multi-agent review launch, parallel run, cancel, finding groups and limits, the four routes.
- [export-to-ci.md](export-to-ci.md) — explanation: export of an agent to GitHub Actions, workflow protection, the secret, reading results back, making the check required, limits.

Related docs elsewhere: [repo-intel](../src/modules/repo-intel/README.md) · [agent prompts](../../docs/agent-prompts/README.md).
