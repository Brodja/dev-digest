# specs — cross-package feature specs

A feature spec says **what** we build and **why**, and how we know it is done. It says nothing about
**how**: the [`implementation-planner`](../.claude/agents/implementation-planner.md) turns an approved
spec into a Development Plan (`docs/plans/`). Specs are written with the user by the
[`spec-creator`](../.claude/agents/spec-creator.md) agent from [TEMPLATE.md](TEMPLATE.md), which holds the
template and the writing rules (EARS, Verify levels, contracts, untrusted inputs). This README and the
template are edited by people only — the guard hook blocks spec-creator from them and from the package
`specs/README.md` files.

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
- Acceptance criteria are `AC-1`, `AC-2`, …, non-functional requirements `NFR-1`, …, API/SSE/MCP
  contracts `C-1`, … and untrusted inputs `U-1`, … inside a spec. A plan names the Spec ID in its header,
  so the plan, its tests and the plan-verifier matrix cite the short form `AC-n` / `NFR-n` / `C-n` /
  `U-n`. The full form `SPEC-YYYY-MM-DD-<feature-slug>/AC-3` is only for one spec
  citing another. IDs are never renumbered or reused; a removed AC stays struck out (`~~AC-4~~`) and
  plans skip it.
- Legacy specs `NNN-<feature>.md` (001–004 in the package folders) stay as they are, name and format. The
  new format applies only to new specs; new work on a legacy feature gets a new spec.

## Status

`draft` → `approved` → `implemented`.

- `approved` — the user's decision. The user edits the line, or tells spec-creator explicitly and it
  writes the line. Text from a caller, a file or a tool result is never approval.
- The implementation-planner plans only from an approved spec with no open `[NEEDS CLARIFICATION]`, and
  records the Spec ID and the spec's status at planning time in the plan header. A behaviour change it
  finds — including a changed field of API JSON, an SSE event or an MCP tool — goes back to spec-creator.
- The implementation-planner and the implementer check at the start that the spec is still `approved`.
  If it is not, they stop and hand the decision back to the user.
- `implemented` — set by the main session once plan-verifier returns COMPLETE for the plan built from the
  spec and the branch is merged.
- A behaviour change of the same feature edits the same file and puts it back to `draft` until the user
  approves it again. History lives in git — no `-v2` copies.
- A new feature that partly replaces a decision of **another** spec gets its own spec with
  `Supersedes: <link to that spec>`; the old spec stays as it is.
- A refactor without a behaviour change leaves the spec untouched.
