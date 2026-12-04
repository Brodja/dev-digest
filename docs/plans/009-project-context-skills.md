# Plan 009 — Project Context, P3: Skill → Context tab + inheritance
Status: approved · Date: 2026-12-04 · Mode: multi-agent · Branch: lab/l05-sdd
Spec: SPEC-2026-12-03-project-context · Path: [specs/2026-12-03-project-context.md](../../specs/2026-12-03-project-context.md) · Spec status at planning: approved (2026-12-03)

## 1. Goal
Skill → Context tab; runs append active skills' documents after the agent's own, deduped; the agent tab and "Used by" count them.

## 2. Acceptance criteria (from the spec)
- **AC-51…AC-58** skill tab, run inheritance, summary row, "Used by", delete
- P3 halves: **AC-29** footer · **AC-35** repo removal · **AC-37** start snapshot · **AC-45** log · **AC-46** read fails run · **AC-32** skill save
- **NFR-1** budget · **NFR-6** a11y · **NFR-7** i18n · **NFR-8** no deps · **C-3** `via` · **C-6** · **C-7** · **C-8** skill side · **U-3** → AC-26 · **U-5** → AC-32

## 3. Out of scope
Spec Non-goals; every other ID (Plans 006–008). C-5, C-9 shapes unchanged (new `via`: H4); U-1, U-2, U-4: same read and block.

## 4. Context
`S/` = `server/src/modules/`, `AE/` = `client/src/app/agents/[id]/_components/AgentEditor/`, `SE/` = `client/src/app/skills/[id]/_components/SkillEditor/`.
- `S/agents/repository.ts:262` order only, `:325-338` `contextDocUsage`, `:347` lock; `server/src/platform/container.ts:130` `agentsRepo`, no `skillsRepo`.
- `S/context/service.ts:57-72` `ContextDeps`, `:111-120` `usedByPath`; `S/reviews/run-executor.ts:516-518` list → `forRun`.
- `S/skills/service.ts:67-70` `SkillsDeps`; `S/skills/repository.ts:304-305` version on body change; `server/src/db/schema/agents.ts:57-59` link cascade.
- `AE/_components/ContextTab/helpers.ts:20-96`; `SE/constants.ts:11-16`.

## 5. Architecture fit
| Package | Folders | Layer | Change |
|---|---|---|---|
| server | `vendor/shared/`, `db/schema/`, `modules/`, `platform/` | ports, infra, app, routes, root | C-7, table, API, inheritance |
| client | `vendor/shared/`, `lib/`, `components/` *new*, `AE/`, `SE/` | vendor, lib, components, app | mirror, hooks, list, tabs |

## 6. Contracts & data
- **C-7**, after `AgentContextList` in both copies of `contracts/context.ts`, byte-identical:
```ts
/** C-7 - a skill's own document list. */
export const SkillContextList = z.object({
  skill_id: z.string().uuid(),
  paths: z.array(z.string()),
  budget_tokens: z.number().int().min(1),
});
export type SkillContextList = z.infer<typeof SkillContextList>;
```
- `skill_context_docs` { skill_id uuid → skills ON DELETE CASCADE, position int, path text }, PK (skill_id, position), UNIQUE (skill_id, path) → `0015_*.sql`.
- `GET /skills/:id/context` → C-7; `PUT` body C-8 → C-7; unknown skill 404.
- Boundary: `AgentsRepository` reads only agents tables; skill status, name, docs via `container.skillsRepo` (new, shared `SkillsRepository`).
- Ports: `AgentsRepository.enabledSkillLinks(agentId)` → `{ skillId, order }[]`, `.enabledSkillLinksInWorkspace(ws)` → `{ agentId, agentName, skillId, order }[]`; `SkillsRepository.activeContextDocs(ws, skillIds?)` → `{ skillId, skillName, path }[]` (skill enabled, in `ws`, by position). Active = enabled link × such skill.
- Order: link `order` ASC, then `skill_id` ASC — all link `ORDER BY`s (`activeSkillsForAgent` too) and the helper; `via` = first skill in it.
- `S/_shared/context-lists.ts`, pure: `inheritedDocs(own, links, docs): InheritedDoc[]` (sorts links; minus own and earlier paths); `skillVia(name)` = `skill:<name>`. `forRun(clonePath, paths, inherited = [])`.

## 8. Tasks
### Implementer A — server
#### T1 — Skill list: contract, table, API
- **Surface:** backend · **AC:** AC-51, AC-53, AC-58, AC-32, AC-35, C-7, C-8, U-5 (NFR-8)
- **Owns:** `server/src/vendor/shared/contracts/context.ts`, `server/src/db/schema/skills.ts`, `server/src/modules/skills/`, `server/src/platform/container.ts`; new `0015_*` migration via `db:generate`
- **Depends on:** —
- **Skills:** onion-architecture, fastify-best-practices, drizzle-orm-patterns, postgresql-table-design, zod, security
- **INSIGHTS:** server 2026-11-26, 2026-12-03, 2026-12-04
- **Steps:** 1. §6 C-7, table, no repo column (AC-35); `db:generate` → one migration, that table only. 2. `SkillsRepository.contextPaths` by position; `replaceContextPaths`: transaction, skill row `.for('update')`, delete, insert 0…n-1; no `applyPatch`/`skill_versions` (AC-53); `activeContextDocs`; `container.skillsRepo`. 3. `SkillsDeps.config` (`contextBudgetTokens`); `getContext`/`replaceContext` → C-7, `undefined` outside ws. 4. `GET`/`PUT /skills/:id/context`, `ContextListReplace` in `schema`, `undefined` → 404.
- **Acceptance:** - [ ] fields = C-7 - [ ] PUT then GET keeps order - [ ] `version` unchanged - [ ] 0015: PK (skill_id, position), UNIQUE (skill_id, path)
- **Verify:** `pnpm -C server db:generate`

#### T2 — Inheritance: run list, `inherited`, `used_by`
- **Surface:** backend · **AC:** AC-54, AC-55, AC-56, AC-57, AC-58, AC-29, AC-37, AC-45, AC-46, C-3, C-6 (NFR-1)
- **Owns:** `server/src/modules/_shared/context-lists.ts` *new*, `server/src/modules/agents/repository.ts`, `server/src/modules/agents/service.ts`, `server/src/modules/context/service.ts`, `server/src/modules/reviews/run-executor.ts`
- **Depends on:** T1
- **Skills:** onion-architecture, drizzle-orm-patterns, security
- **INSIGHTS:** server 2026-12-03 (cross-module joins), 2026-12-04
- **Steps:** 1. `_shared/context-lists.ts` (§6). 2. `AgentsRepository`: §6 link ports; `activeSkillsForAgent` + `skill_id` tiebreak; no new join on skills tables. 3. `contextList`: `inherited = inheritedDocs(paths, links, skillsRepo.activeContextDocs(ws, ids))`. 4. `forRun`: own (`agent`) + inherited (`skillVia`), one list to read, budget, skip; `usedByPath` (`ContextDeps.skillsRepo`): per agent, own → `agent`, `inheritedDocs` → `skillVia`, once. 5. `loadProjectContext`: reads once at run start (AC-37), in the try; both lists empty → no read, no line; else `forRun(clonePath, paths, inherited)`.
- **Acceptance:** - [ ] P2 tests green - [ ] no new model call - [ ] skills data only via `container.skillsRepo` - [ ] one helper, one order
- **Verify:** `pnpm -C server exec vitest run test/context-for-run.test.ts test/context-service.test.ts`

### Implementer B — client
#### T3 — Mirror, hooks, shared ContextChecklist
- **Surface:** client · **AC:** AC-51, C-7, C-8, U-3 (NFR-6, NFR-7)
- **Owns:** `client/src/vendor/shared/contracts/context.ts`, `client/src/lib/` (hooks, `drag-reorder.ts` *new*), `client/src/components/ContextChecklist/` *new*, `client/src/app/agents/[id]/_components/AgentEditor/`, `client/messages/en/context.json`, `client/messages/en/agents.json`
- **Depends on:** — (mirror from §6)
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, zod
- **INSIGHTS:** client 2026-11-21, 2026-11-26, 2026-12-03
- **Steps:** 1. §6 C-7 via Edit. 2. `useSkillContext` (`["skill-context", id]`), `useSetSkillContext` as `useSetAgentContext`; it, `useSetAgentSkills`, `invalidateSkill`, `useDeleteSkill` invalidate `["agent-context"]`, `["context"]`. 3. `useDragReorder` → `lib/drag-reorder.ts`, re-exported by `AE/hooks/index.ts`. 4. `ContextChecklist`: agent tab's `ContextRow`, row helpers, list body (header, filter, hint, notices, rows, preview); `hooks/useContextRows(paths, extraPaths = [])` checks absent `paths ∪ extraPaths` if truncated; props `{ state, paths, onSave, title, badge, hint }`; strings → `context.json` `checklist.*`. 5. Agent tab wraps it, same output.
- **Acceptance:** - [ ] P2 `ContextTab`, `SkillsTab` tests green - [ ] contract copies identical
- **Verify:** `pnpm -C client exec vitest run AgentEditor/_components/ContextTab` (P2, after the move) · `pnpm -C client exec vitest run AgentEditor`

#### T4 — Agent tab: inherited summary
- **Surface:** client · **AC:** AC-56, AC-29 (NFR-7)
- **Owns:** `client/src/app/agents/[id]/_components/AgentEditor/_components/ContextTab/`, `client/messages/en/agents.json`
- **Depends on:** T3
- **Skills:** frontend-architecture, react-best-practices, next-best-practices
- **INSIGHTS:** client 2026-12-03 (formatted tokens, plural `#`)
- **Steps:** 1. `useContextRows(paths, inherited paths)`. 2. `inheritedSummary` → { count, tokens }: inherited paths not in `paths`, once each, found in the listing or a check. 3. Row under the list, also at K = 0: `+{count, plural, one {# document} other {# documents}} from skills · {tokens} tokens`. 4. Footer T = own found + summary tokens; warning on it.
- **Acceptance:** - [ ] K, T per AC-56 - [ ] shared path counted once - [ ] K = 0 → "+0 documents from skills · 0 tokens"
- **Verify:** `pnpm -C client exec vitest run AgentEditor/_components/ContextTab`

#### T5 — Skill → Context tab
- **Surface:** client · **AC:** AC-51, AC-52, U-3 (NFR-6, NFR-7)
- **Owns:** `client/src/app/skills/[id]/_components/SkillEditor/`, `client/messages/en/skills.json`
- **Depends on:** T3
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-11-26 (drag check)
- **Steps:** 1. TABS + `{ key: "context", labelKey: "skill.tabs.context", icon: "FileText" }` after `stats`. 2. `_components/ContextTab/`: skill hooks, `useContextRows(paths)`; skeleton, `ErrorState` + Retry; `ContextChecklist` titled "Project context to use", badge "{count} attached" (all paths), hint "Any agent using this skill inherits these documents"; save error → toast (AC-23). 3. "Serializes as" `<pre>`: `## Project context` + `- <path>` per attached path, in order. No footer, no warning. 4. Strings `skills.json` `skill.context.*`.
- **Acceptance:** - [ ] `?tab=context` opens it - [ ] one PUT per action - [ ] no hard-coded string - [ ] 0 paths → box = heading only
- **Verify:** `pnpm -C client exec vitest run SkillEditor`

## 9. Verification
- `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · `pnpm -C server exec vitest run .it.test` (Docker)
- `pnpm -C client typecheck` · `pnpm -C client test`
- `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs`: 0 errors, ≤ 20 warnings
- `git diff --no-index server/src/vendor/shared/contracts/context.ts client/src/vendor/shared/contracts/context.ts` prints nothing
- NFR-8: `git diff --name-only main -- '*package.json' '*pnpm-lock.yaml' '*package-lock.json'` prints nothing
- Baseline: OLD Windows unit failures (`checks.mjs baseline`).
- manual (`./scripts/dev.sh`): skill tab tick 2, Move down, reload, "Serializes as"; linked agent's tab "+K documents from skills"; "Used by"

## 10. Handoff
- test-writer (int `server/test/skill-context.it.test.ts` *new*; unit colocated):
  - **H1** AC-51 · unit · title, "2 attached", hint; AC-19…AC-28 Verify cases on the skill list (U-3)
  - **H2** AC-52 · unit · 2 paths → heading + 2 lines in order; 0 → exactly `## Project context`, no other line
  - **H3** AC-53 · int · `version`, versions list same after 3 PUTs
  - **H4** AC-54 · int · agent [a], S1 [b, a], S2 [c] → a `agent`, b `skill:S1`, c `skill:S2`
  - **H5** AC-55 · int · link off, then skill off → its documents leave `specs_read`
  - **H6** AC-56 · unit · `inherited` 3 (1 own, 1 not in repo) → "+1 document from skills · <T> tokens"; K = 0 → "+0 documents from skills · 0 tokens"
  - **H7** AC-57 · int · path on A's list + skill linked to A, B → `used_by` 2: A `agent`, B `skill:<name>`
  - **H8** AC-58 · int · skill deleted → no rows, `inherited` without its paths
  - **H9** AC-29 · unit + int · shared path counted once; listing = `specs_read` tokens
  - **H10** AC-45 · int · empty own list + S1 [b] → one line: 1 document, 0 skipped
  - **H11** AC-46 · int · `skillsRepo.activeContextDocs` rejects → run `failed`, error in log
  - **H12** NFR-1 · int · budget fits a, not a + b → b `over_budget`, sum ≤ budget, same calls
  - **H13** NFR-6 · unit · skill tab names hold the path; keyboard reorder saves
  - **H14** NFR-7 · unit · skill tab, summary row: no missing key
  - **H15** NFR-8 · check · §9 command
  - **H16** C-3 · int · H7 items field by field
  - **H17** C-6 · int · `inherited` field by field, run order, no own path or repeat
  - **H18** C-7 · int · GET/PUT field by field; unknown skill 404
  - **H19** C-8 · int · 0 and 100 paths OK; each AC-32 case → 422, list same (U-5)
  - **H20** AC-35 · int · repo deleted → skill list same
  - **H21** AC-37 · int · skill PUT while the stub is blocked: that run unchanged, next has it
  - **H22** AC-54, C-3 · int · S1, S2, equal link `order`, both hold p: `specs_read`, `inherited`, `used_by` `via`, `config.skills` by `skill_id` ASC
- reviewers: skill lock, §6 boundary, moved client pieces. plan-verifier: spec, §2, §13.

## 11. Risks & mitigations
- Boundary (§6): old 002-skills joins (`linkedSkills`, `activeSkillsForAgent`) stay, only the tiebreak; all `.it` tests run.
- Indexes: PK and UNIQUE of `skill_context_docs` lead with `skill_id` → lookups and cascade indexed; check 0015, no extra index or perf test.
- Contract copies: §9 diff. Moved P2 pieces: P2 `ContextTab` tests (T3 Verify).

## 12. Decisions and recommendations
- **Decisions** (2026-12-04):
  - Q: mode → A: "Multi-agent (Рекомендовано)" → A: T1, T2 ∥ B: T3, T4, T5
  - Q: AC-56 row → A: "Плюрал, завжди (Рекомендовано)": also at K = 0; deviates from AC-56 Verify "+1 documents from skills" → T4, H6
  - Q: readings → A: "Прийняти a–d (Рекомендовано)": (a) skill badge "<N> attached" (all paths), not AC-24's "N of M" → T5, H1; (b) no footer or warning on the skill tab → T5; (c) `via` through two skills = first in link order → T2, H7, H22; (d) "Used by" ignores `agents.enabled` → T2
  - Q: shared UI → A: "components/ContextChecklist (Рекомендовано)" → T3
  - Q: skill halves of AC-35, AC-37 (EC-19, EC-12; 007/008 tested agents only) → A: "Додати int-тест (Рекомендовано)" → H20, H21
- Cross-model review: Qwen3.7-Plus — 2 major, 5 minor; прийнято 6, відхилено 1 (окремий CI-чек дзеркала контрактів — поза обсягом) → §6, §11, H22
- **Back to spec-creator:** none.

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-29 | T2, T4 | H9 (unit, int) | 75ebb13 |
| AC-32 | T1 | H19 (int) | 75ebb13 |
| AC-35 | T1 | H20 (int) | 75ebb13 |
| AC-37 | T2 | H21 (int) | 75ebb13 |
| AC-45 | T2 | H10 (int) | 75ebb13 |
| AC-46 | T2 | H11 (int) | 75ebb13 |
| AC-51 | T1, T3, T5 | H1 (unit) | 75ebb13 |
| AC-52 | T5 | H2 (unit) | 75ebb13 |
| AC-53 | T1 | H3 (int) | 75ebb13 |
| AC-54 | T2 | H4, H22 (int) | 75ebb13 |
| AC-55 | T2 | H5 (int) | 75ebb13 |
| AC-56 | T2, T4 | H6 (unit) | 75ebb13 |
| AC-57 | T2 | H7 (int) | 75ebb13 |
| AC-58 | T1, T2 | H8 (int) | 75ebb13 |
| NFR-1 | T2 | H12 (int) | 75ebb13 |
| NFR-6 | T3, T5 | H13 (unit) | 75ebb13 |
| NFR-7 | T3, T4, T5 | H14 (unit) | 75ebb13 |
| NFR-8 | T1 | H15 (check) | 75ebb13 |
| C-3 | T2 | H16, H22 (int) | 75ebb13 |
| C-6 | T2 | H17 (int) | 75ebb13 |
| C-7 | T1, T3 | H18 (int) | 75ebb13 |
| C-8 | T1, T3 | H19 (int) | 75ebb13 |
| U-3 | T3, T5 | H1 (via AC-26) | 75ebb13 |
| U-5 | T1 | H19 (via AC-32) | 75ebb13 |
