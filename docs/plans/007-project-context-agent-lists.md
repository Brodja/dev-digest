# Plan 007 — Project Context, P2a: agent document lists + Agent → Context tab
Status: approved · Date: 2026-12-03 · Mode: single-agent · Branch: lab/l05-sdd
Spec: SPEC-2026-12-03-project-context · Path: [specs/2026-12-03-project-context.md](../../specs/2026-12-03-project-context.md) · Spec status at planning: approved (2026-12-03)

## 1. Goal
P2, first half: on a new Agent → Context tab the owner attaches documents of the active repo to an agent, in order; saving makes no agent version; the Project Context page shows which agents use a document. Prompts change in Plan 008.

## 2. Acceptance criteria (from the spec)
- **AC-19…AC-30** Context tab: list, tick, reorder, undo, badge, filter, preview, not-in-repo, footer, budget warning
- **AC-31…AC-35** storage: no version, 422 rules, parallel saves, agent delete, repo removal · **AC-50** "Used by N agents"
- **NFR-6** a11y · **NFR-7** i18n · **NFR-8** no dependency · **C-3** UsedBy, filled · **C-5** AgentContextList · **C-6** InheritedDoc, shape · **C-8** list body · **U-3** → AC-26 · **U-5** → AC-32

## 3. Out of scope
Spec Non-goals. Plan 008: AC-36…AC-49, NFR-1…NFR-4, C-9…C-11, U-1, U-2, U-4, U-6, run halves of AC-22 (prompt order) and AC-29 (token parity). P3: AC-51…AC-58, C-7, skill side of C-8, C-6 data. NFR-5: P1.

## 4. Context
`S/` = `server/src/`, `C/` = `client/src/`, `AE/` = `C/app/agents/[id]/_components/AgentEditor/`, `PCV/` = `C/app/repos/[repoId]/context/_components/ProjectContextView/`.
- `S/modules/agents/repository.ts:297-309` replace in a transaction, agent row `FOR UPDATE` (:302); `:142-176` `update` bumps the version.
- `S/db/schema/agents.ts:51-66` `agent_skills` model; last migration `0013_pr_intent_layer.sql`; `S/app.ts:129-137` schema failure → 422.
- `S/modules/context/service.ts:101` `used_by: []`; `server/test/context-service.test.ts:24-30` mocks only `getRepoClone`.
- `AE/AgentEditor.tsx:29`, `AE/constants.ts:11-14` tabs; `AE/_components/SkillsTab/SkillsTab.tsx:35-41` undo toast; `C/lib/hooks/agents.ts:105-135` optimistic PUT; `C/vendor/ui/kit/Checkbox.tsx:5-13` no aria-label.

## 5. Architecture fit
| Package | Folders | Layer | Change |
|---|---|---|---|
| server | `S/vendor/shared/`, `S/platform/config.ts`, `S/db/schema/`, `S/modules/agents/`, `S/modules/context/` | ports, root, infra, service, routes | contracts, setting, table, API, `used_by` |
| client | `C/vendor/`, `C/lib/`, `C/components/DocumentPreview/` *new*, `AE/`, `PCV/` | vendor, lib, components, app | mirror, hooks, preview, tab |

## 6. Contracts & data
`contracts/context.ts`, client copy identical (`int` ≥ 0):
- `ContextListPath`: string 1–500, the `:54-61` refine as a shared helper, ends with `.md`.
- **C-5** `AgentContextList` { agent_id uuid, paths string[], inherited C-6[], budget_tokens int ≥ 1 }
- **C-6** `InheritedDoc` { path string, skill_id uuid, skill_name string }; `[]` until P3
- **C-8** `ContextListReplace` { paths `ContextListPath`[] ≤ 100, unique }
- C-3 unchanged; `used_by` = distinct workspace agents whose list holds the path, `via: 'agent'`, by name.
- `agent_context_docs` { agent_id uuid → agents ON DELETE CASCADE, position int, path text }, PK (agent_id, position), UNIQUE (agent_id, path) → `0014_*.sql`.
- `GET /agents/:id/context` → C-5; `PUT` body C-8 → C-5; unknown agent 404.
- `CONTEXT_BUDGET_TOKENS` (positive int, default 16000) → `AppConfig.contextBudgetTokens`.

## 8. Tasks
#### T1 — Contracts, budget setting, table
- **Surface:** backend · **AC:** C-5, C-6, C-8, AC-32, AC-34, AC-35, U-5 (NFR-8)
- **Owns:** `server/src/vendor/shared/contracts/context.ts`, `server/src/platform/config.ts`, `server/.env.example`, `server/src/db/schema/agents.ts`
- **Depends on:** —
- **Skills:** onion-architecture, zod, drizzle-orm-patterns, postgresql-table-design, security
- **INSIGHTS:** server 2026-12-03 (CRLF)
- **Steps:** 1. §6 schemas; `ContextDocumentQuery` behaves as before. 2. Setting + `.env.example` comment. 3. Table, no repo column (AC-35). 4. `db:generate`: only that table, keys, FK.
- **Acceptance:** - [ ] fields equal spec C-5, C-6, C-8 - [ ] every AC-32 case rejected - [ ] one new migration 0014
- **Verify:** `pnpm -C server db:generate`

#### T2 — Agent list API + used_by
- **Surface:** backend · **AC:** AC-20, AC-21, AC-22, AC-31, AC-32, AC-33, AC-34, AC-50, C-3, C-5, C-8, U-5
- **Owns:** `server/src/modules/agents/repository.ts`, `server/src/modules/agents/service.ts`, `server/src/modules/agents/routes.ts`, `server/src/modules/context/repository.ts`, `server/src/modules/context/service.ts`, `server/test/context-service.test.ts`
- **Depends on:** T1
- **Skills:** onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod, security
- **INSIGHTS:** server 2026-11-26 (lock the agent row)
- **Steps:** 1. `AgentsRepository.contextPaths(agentId)` by position; `replaceContextPaths`: transaction, agent row `FOR UPDATE`, delete, insert positions 0…n-1; never `update`/`snapshotVersion` (AC-31). 2. `AgentsService.contextList` / `replaceContext`: workspace check, `inherited: []`, budget from config, undefined → 404. 3. `GET`/`PUT /agents/:id/context`, body in the route `schema`. 4. `ContextRepository.agentUsage(workspaceId)` (join `agents`, GROUP BY path, `DISTINCT agent_id`) → `UsedBy[]` per path, no duplicates (AC-50), fills `used_by`. 5. Add `agentUsage` → `[]` to the test mock (`:24-30`), else the P1 test crashes.
- **Acceptance:** - [ ] PUT then GET returns the order - [ ] `version` unchanged - [ ] P1 test passes
- **Verify:** `pnpm -C server exec vitest run test/context-service.test.ts`

#### T3 — Client contracts, hooks, shared pieces, Used by
- **Surface:** client · **AC:** C-3, C-5, C-6, C-8, AC-20, AC-21, AC-23, AC-26, AC-27, AC-50, U-3 (NFR-6, NFR-7)
- **Owns:** `client/src/vendor/shared/contracts/context.ts`, `client/src/lib/hooks/context.ts`, `client/src/lib/context-docs.ts` *new*, `client/src/components/DocumentPreview/` *new*, `client/src/app/repos/[repoId]/context/_components/ProjectContextView/`, `client/src/vendor/ui/kit/Checkbox.tsx`, `client/messages/en/agents.json`, `client/messages/en/context.json`
- **Depends on:** T1
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, zod
- **INSIGHTS:** client 2026-11-21 (`import type`), 2026-11-26 (`LOCAL_ERROR_TOAST`)
- **Steps:** 1. Copy the server `contracts/context.ts` verbatim. 2. `hooks/context.ts`: `useAgentContext` (key `["agent-context", id]`); `useSetAgentContext` optimistic like `useSetAgentSkills`, `LOCAL_ERROR_TOAST`, invalidates `["context"]`; `useDocumentChecks(repoId, paths, enabled)`: `useQueries` over C-4, no retry on 404. 3. Pure helpers to `lib/context-docs.ts`, re-exported by `PCV/helpers.ts`. 4. `PCV/DocumentPreview/` → `components/DocumentPreview/`, optional `headerExtra`. 5. `Checkbox` optional `ariaLabel`. 6. `PCV/UsedByMenu/`: "Used by N agents" button (`aria-expanded`) with `next/link` links to `/agents/<id>?tab=context` (no `useRouter`: the P1 test mocks no router), passed as `headerExtra`. 7. Strings in `agents.json` (incl. `context.notInRepoHint`, AC-27 hover), `context.json`.
- **Acceptance:** - [ ] copies identical - [ ] P1 page otherwise unchanged - [ ] `import type` only
- **Verify:** `git diff --no-index server/src/vendor/shared/contracts/context.ts client/src/vendor/shared/contracts/context.ts` prints nothing · `pnpm -C client exec vitest run ProjectContextView`

#### T4 — Agent → Context tab
- **Surface:** client · **AC:** AC-19, AC-20, AC-21, AC-22, AC-23, AC-24, AC-25, AC-26, AC-27, AC-28, AC-29, AC-30, U-3 (NFR-6, NFR-7)
- **Owns:** `client/src/app/agents/[id]/_components/AgentEditor/`
- **Depends on:** T3
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-11-26 (drag check), 2026-12-03 (formatted tokens)
- **Steps:** 1. Move `useDragReorder` from `SkillsTab/hooks/` to `AE/hooks/`. 2. Tab `context` after `skills`. 3. `_components/ContextTab/helpers.ts`: rows (attached in list order, found or missing; then other documents by type, path), append, move, case-insensitive filter, footer T (own ∪ `inherited` found, once each). 4. `ContextTab` + `ContextRow` (≤ 200 lines each): active repo; "N of M attached" (M = unfiltered rows); row: `Checkbox` (`ariaLabel` = path), name, folder, type `Badge`, tokens or "not in <repo>" + `title` = `t('context.notInRepoHint')` from `client/messages/en/agents.json` (NFR-7), Preview; attached: grip (drag, ArrowUp/Down), Move up / Move down named with the path, off while filtering; no repo or clone → attached rows + message; `truncated` → `useDocumentChecks` for absent attached paths; footer + note; warning when T > `budget_tokens`; Preview → `Drawer`; one `mutate` per action, `onError` toast with the server message.
- **Acceptance:** - [ ] one PUT per tick, untick or move - [ ] each state on its condition - [ ] no hard-coded string
- **Verify:** `pnpm -C client exec vitest run AgentEditor`

## 9. Verification
- `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · `pnpm -C server exec vitest run .it.test` (Docker)
- `pnpm -C client typecheck` · `pnpm -C client test`
- `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs`: 0 errors, ≤ 20 warnings
- NFR-8: `git diff --name-only main -- '*package.json' '*pnpm-lock.yaml' '*package-lock.json'` prints nothing
- Baseline: Windows server unit failures (9 on 2026-12-03) are OLD (`checks.mjs baseline`).
- manual (stack): `./scripts/dev.sh` (applies 0014), synced Brodja/dev-digest, no LLM key: tick 2, Move down, reload → order kept; filter; Preview; low `CONTEXT_BUDGET_TOKENS` → warning; `acme/payments-api` → "not in" — `http://localhost:3000/agents/<id>?tab=context`
- manual (stack): attached document → "Used by 1 agent" → link to its Context tab — `http://localhost:3000/repos/<id>/context`

## 10. Handoff
- test-writer (int = `server/test/agent-context.it.test.ts` *new*; client colocated, errors via `fetch` stub):
  - **H1** AC-19 · unit · 2 attached + 5 others: attached first in order, rest grouped, sorted
  - **H2** AC-20 · int + unit · path saved last; one PUT per tick
  - **H3** AC-21 · int + unit · path gone; one PUT per untick
  - **H4** AC-22 · unit · Move down and dispatched drag/drop PUT the swapped list
  - **H5** AC-23 · unit · 422 → rows restored, toast with the message
  - **H6** AC-24 · unit · "2 of 7 attached"
  - **H7** AC-25 · unit · "API" keeps `specs/public-api.md`, badge same; no match → empty
  - **H8** AC-26 · unit · drawer shows document, tokens; AC-10 payload inert (U-3)
  - **H9** AC-27 · unit · `specs/gone.md` ticked, "not in acme/payments-api", hover; truncated: C-4 200 → row, 404 → not in
  - **H10** AC-28 · unit · no clone, no repo → attached rows + message
  - **H11** AC-29 · unit · path in `paths` and `inherited` counted once; note
  - **H12** AC-30 · unit · budget 100, T 160 → warning with "100"
  - **H13** AC-31 · int · version, `/versions` same after 3 saves
  - **H14** AC-32 · int · absolute, `..`, `\`, NUL, not `.md`, 501 chars, duplicate, 101 paths → 422, list same (U-5)
  - **H15** AC-33 · int · 6 parallel PUTs → no 5xx, list = one of them
  - **H16** AC-34 · int · agent deleted → no rows
  - **H17** AC-35 · int · repo deleted → lists same
  - **H18** AC-50 · int + unit · `used_by` of a path of 2 agents, no duplicates; menu links to their Context tab
  - **H19** NFR-6 · unit · names hold the path; keyboard-only reorder saves
  - **H20** NFR-7 · unit · ContextTab, UsedByMenu under a provider failing on a missing key
  - **H21** NFR-8 · check · §9 command
  - **H22** C-5 · int · GET/PUT body field by field
  - **H23** C-6 · unit · schema vs spec table
  - **H24** C-8 · int · 0 and 100 paths accepted, response C-5
  - **H25** C-3 · int · `used_by` item field by field
- reviewers: path validation, the lock, moved P1 pieces. plan-verifier: the spec, §2, §13.

## 11. Risks & mitigations
- Parallel saves: agent-row lock; H15 bites. Moved P1 pieces: re-export, P1 tests in T3 Verify.
- Non-`.md` custom roots: ticking one gets 422 and the undo toast.

## 12. Decisions and recommendations
- **Decisions:**
  - 2026-12-03 — Q: split P2 → A: "За флоу користувача (Рекомендовано)" → this plan, then Plan 008
  - 2026-12-03 — Q: execution mode → A: "Single-agent (Рекомендовано)" → T1…T4
  - 2026-12-03 — Q: list storage → A: "Таблиця agent_context_docs (Рекомендовано)" → T1, T2
  - 2026-12-03 — Q: "Used by" → A: "У хедері превʼю (Рекомендовано)", dropdown of agents → T3
  - 2026-12-03 — Q: AC-27, truncated listing → A: "Як у спеці (Рекомендовано)", C-4 checks only then → T3, T4
  - 2026-12-03 — Q: interpretations → A: "Прийняти всі (Рекомендовано)": budget setting (T1); no reorder while filtering, sidebar repo (T4); shared preview, `lib/context-docs.ts`, `AE/hooks/`, `ariaLabel` (T3, T4)
  - 2026-12-03 — Q: non-`.md` custom root files → A: "Лишити як є (Рекомендовано)", known limitation → T4
- Cross-model review: Qwen3.7-Plus — 2 major, 4 minor; прийнято 6 (major 1 — посилено наявну нейтралізацію)
- **Back to spec-creator:** note only: a custom root may list non-`.md` documents that AC-32 refuses.

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-19 | T4 | H1 (unit) | 9db6b2b |
| AC-20 | T2, T3, T4 | H2 (int, unit) | 9db6b2b |
| AC-21 | T2, T3, T4 | H3 (int, unit) | 9db6b2b |
| AC-22 | T2, T4 | H4 (unit) | 9db6b2b |
| AC-23 | T3, T4 | H5 (unit) | 9db6b2b |
| AC-24 | T4 | H6 (unit) | 9db6b2b |
| AC-25 | T4 | H7 (unit) | 9db6b2b |
| AC-26 | T3, T4 | H8 (unit) | 9db6b2b |
| AC-27 | T3, T4 | H9 (unit) | 9db6b2b |
| AC-28 | T4 | H10 (unit) | 9db6b2b |
| AC-29 | T4 | H11 (unit) | 9db6b2b |
| AC-30 | T4 | H12 (unit) | 9db6b2b |
| AC-31 | T2 | H13 (int) | 9db6b2b |
| AC-32 | T1, T2 | H14 (int) | 9db6b2b |
| AC-33 | T2 | H15 (int) | 9db6b2b |
| AC-34 | T1, T2 | H16 (int) | 9db6b2b |
| AC-35 | T1 | H17 (int) | 9db6b2b |
| AC-50 | T2, T3 | H18 (int, unit) | 9db6b2b |
| NFR-6 | T3, T4 | H19 (unit) | 9db6b2b |
| NFR-7 | T3, T4 | H20 (unit) | 9db6b2b |
| NFR-8 | T1 | H21 (check) | 9db6b2b |
| C-3 | T2, T3 | H25 (int) | 9db6b2b |
| C-5 | T1, T2, T3 | H22 (int) | 9db6b2b |
| C-6 | T1, T3 | H23 (unit) | 9db6b2b |
| C-8 | T1, T2, T3 | H24 (int) | 9db6b2b |
| U-3 | T3, T4 | H8 (via AC-26) | 9db6b2b |
| U-5 | T1, T2 | H14 (via AC-32) | 9db6b2b |
