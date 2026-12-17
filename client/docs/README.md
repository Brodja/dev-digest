# client — docs

Long-form docs for this package that don't belong in its README: design notes, decisions, how-it-works write-ups.
One topic per file, kebab-case name (e.g. `query-keys.md`); list every new doc below.

## Docs

- [eval-ui.md](eval-ui.md) — explanation: the eval pipeline UI (`/eval`, `/eval/[agentId]`, Evals tab, "Turn into eval case"), hooks and their API routes, known limits.
- [multi-agent-ui.md](multi-agent-ui.md) — explanation: multi-agent review screens, URL state, polling, the agent picker, cache keys.
- [ci-ui.md](ci-ui.md) — explanation: Export to CI wizard, CI tab, `/ci-runs`, refresh, drafts, query keys, known limits.

Related docs elsewhere: [design system](../src/vendor/ui/README.md) · [route map](../README.md).
