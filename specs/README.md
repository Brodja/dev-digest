# specs — cross-package feature specs

A feature spec says **what** we build and **why**, and how we know it is done. It says nothing about
**how**: the [`implementation-planner`](../.claude/agents/implementation-planner.md) turns an approved
spec into a Development Plan (`docs/plans/`). Specs are written with the user by the
[`spec-creator`](../.claude/agents/spec-creator.md) agent; its body holds the template and the writing
rules.

## Where a spec lives

| The feature touches | Folder |
|---------------------|--------|
| two or more packages (`client`, `server`, `reviewer-core`, `mcp-server`, `e2e`) | `specs/` — this folder, and nothing else goes here |
| one package | `<package>/specs/` — [server](../server/specs/README.md), [client](../client/specs/README.md), [reviewer-core](../reviewer-core/specs/README.md), [mcp-server](../mcp-server/specs/README.md) |

`e2e/specs/` holds agent-browser flows (JSON tests), not feature specs.

## Name and ID

- File: `YYYY-MM-DD-<feature-slug>.md` — the date the spec was created, a kebab-case slug. The name never
  changes when the spec is revised.
- `Spec ID: SPEC-YYYY-MM-DD-<feature-slug>` — the file name without `.md`, unique without a counter.
- Acceptance criteria are `AC-1`, `AC-2`, … inside a spec; elsewhere they are cited as
  `SPEC-YYYY-MM-DD-<feature-slug>/AC-3` — by plan tasks, by tests and by the plan-verifier matrix
  (AC → task → test → commit). IDs are never renumbered or reused.
- Specs named `NNN-<feature>.md` (001–004 in the package folders) predate this rule and keep their names.

## Status

`draft` → `approved` → `implemented`.

- `approved` is set only by the user. The implementation-planner plans only from an approved spec with
  no open `[NEEDS CLARIFICATION]`; a behaviour change it finds goes back to spec-creator.
- `implemented` is set once the plan built from the spec is verified, at the user's request.
- A behaviour change of the same feature edits the same file and puts it back to `draft` until the user
  approves it again. History lives in git — no `-v2` copies.
- A new feature that partly replaces a decision of **another** spec gets its own spec with
  `Supersedes: <link to that spec>`; the old spec stays as it is.
- A refactor without a behaviour change leaves the spec untouched.
