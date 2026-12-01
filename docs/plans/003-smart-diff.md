# Plan 003 — Smart Diff
Status: approved · Date: 2026-11-30 · Spec: `D:\AI Course\Завдання\L03\L03-homework.md` (P1–P3) · Branch: hw/l03-smart-diff

## 1. Goal
Files changed groups files by role (core → tests → wiring → docs → boilerplate) via a pure classifier (`GET /pulls/:id/smart-diff`). Counted findings show per group, per file and under the cited line.

## 2. Requirements
- **R1** Pure `classifyFile(path)`; ordered rules in `constants.ts`; first match wins; importable standalone — impl.1, P2
- **R2** `SmartDiffRole` has 5 roles; both `brief.ts` copies identical — P2
- **R3** `GET /pulls/:id/smart-diff` → `SmartDiff` per §6.1, response schema, workspace-scoped — impl.3, P2
- **R4** No model call; works before any review — P2
- **R5** 5 groups (label, description, `N files`); header `N files · +X −Y`; docs/boilerplate collapsed; empty = "0 files", not expandable — P1
- **R6** Original order = today's flat list — P1
- **R7** Group `● N` = files with findings; file dot (highest severity) beside the comment counter — P1
- **R8** FindingCard under `RIGHT:start_line` with stripe/label, Accept/Dismiss, collapse; out-of-patch block — P1–P3
- **R9** One toggle for comments and findings — decision 1
- **R10** One counted-reviews rule (§6.1) on server and client; one client index — decision 2
- **R11** Refresh after Run review / Accept / Dismiss, no reload — P3
- **R12** Empty state, sticky group header, i18n strings — P3
- **R13** Role colours; new `--role-tests` / `--role-docs` — brief
- **R14** Demo PR with ≥1 core finding; homework PR names subagents + the plan-verifier result — spec

## 3. Out of scope
Pseudocode, real splits, LLM · the Agent runs tab · moving FindingCard · new e2e flow · DB schema.

## 4. Context
- `server/src/vendor/shared/contracts/brief.ts:102` enum, client copy identical; `server/test/contracts.test.ts:107` parses SmartDiff.
- `server/src/platform/container.ts:126` `reviewRepo`; `modules/reviews/repository.ts:31,39,64` getPull/getPrFiles/reviewsForPull, `:6-9` sole review DB layer; `review.repo.ts:66` newest first.
- `modules/intent/service.ts:62-86` structural repo · `intent/routes.ts:13-19` · `app.ts:66` zod serializer · `modules/index.ts:27-39`.
- Decision 3: POST returns before the run ends (`reviews/service.ts:131-137`); refetch on SSE done `RunStatus.tsx:23-26` → `page.tsx:156-160` (FindingsTab, opened by Run review `page.tsx:132`); staleTime 30 s (`providers.tsx:29`).
- `FileCard.tsx:46-47,67-74` · `CodeLine.tsx:67-71` · `comments.ts:34` · `FindingCard.tsx:26-44` · `primitives/tokens.ts:6-12` · `styles.css:9-85` · `prReview.json:55-64` · `shell.json:33`.
- `e2e/specs/05-pr-diff.flow.json:12` needs `src/config.ts` visible ⇒ it must be core.
- INSIGHTS: client 2026-11-21 `import type` only from shared · server 2026-11-27 8 known Windows unit failures · server 2026-11-30 hermetic tests + llm mocks.

## 5. Architecture fit
| Package | Where | Ring / layer |
|---|---|---|
| server | `vendor/shared/contracts/brief.ts` + client mirror | ports |
| server | `modules/smart-diff/*` *new* | application, transport |
| client | `lib/hooks/smart-diff.ts`, `lib/counted-findings.ts` *new* | lib |
| client | `components/diff-viewer`, `DiffTab`, `vendor/ui/styles.css` | components, route, DS |

- Server reads go through `container.reviewRepo`, typed structurally (onion step 6). An own repository would duplicate those queries. No container getter: L08 needs only `classify.ts`.
- FindingCard arrives as the slot `DiffFindingsApi.Card` (a module-level `InlineFinding`): `components/` can't import `app/` (frontend-architecture rule 1), and FindingCard stays colocated (rule 2). The index lives in `lib/` for the same reason.

## 6. Contracts & data
**6.1** `SmartDiffRole = z.enum(['core','tests','wiring','docs','boilerplate'])`; no migration.
- `GET /pulls/:id/smart-diff` → 200 `SmartDiffResponse` | 404: 5 groups in display order (empty → `files: []`), files sorted by path, `finding_lines` = sorted unique counted `start_line`, `pseudocode_summary: null`, `split_suggestion {false, Σ(add+del), []}`.
- **Counted** = the newest `kind='review'` per `agent_id` (null = own key; tie → first), all findings incl. dismissed.
```ts
export const CLASSIFY_RULES: readonly { role: SmartDiffRole; test: readonly RegExp[] }[]; // constants.ts
export function classifyFile(path: string): SmartDiffRole; // classify.ts
export function buildSmartDiff(files: PrFileSlice[], rows: CountableReview[]): SmartDiff; // helpers.ts
export interface DiffFindingsApi { byPath: FindingsIndex; show: boolean; pendingId: string | null;
  Card: ComponentType<{ finding: FindingRecord; onAction(a: FindingActionKind): void; pending: boolean }>;
  onAction(f: FindingRecord, a: FindingActionKind): void }
```
**6.2 Rules** (in order, first match wins)
| Role | Matches |
|---|---|
| boilerplate | `*.lock`, `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `*.snap`, `*.generated.*`, `*.min.js`; dir `dist/`, `build/`, `__snapshots__/`, `migrations/meta/` (ours), any depth |
| tests | `*.test.ts(x)`, `*.it.test.ts`, `*.spec.ts`; dir `test/`, `tests/`, `__tests__/`; `e2e/` |
| wiring | `index.ts/js`, `*.config.*`, `tsconfig*.json`, `.eslintrc*`, `.env*`, `docker-compose*.yml`, `package.json` (ours); `.github/`, `.claude/` |
| docs | `*.md`, `README*`, `CHANGELOG*`, `LICENSE`; dir `docs/` |
| core | everything else |

**6.3 Classifier test table** (written first, red → green; (P) = planner's row)
| Role | Paths |
|---|---|
| boilerplate | `pnpm-lock.yaml`, `yarn.lock`, `Cargo.lock`, `src/__tests__/__snapshots__/x.snap`, `server/src/db/migrations/meta/0001_snapshot.json`, `server/src/db/migrations/meta/_journal.json`, `reviewer-core/package-lock.json` (P), `reviewer-core/dist/index.js` (P) |
| tests | `client/src/a.test.tsx`, `server/test/helpers/pg.ts`, `server/test/x.it.test.ts`, `e2e/README.md` |
| wiring | `.claude/skills/security/SKILL.md`, `client/src/components/diff-viewer/index.ts`, `client/vitest.config.ts`, `server/tsconfig.json`, `.github/workflows/ci.yml`, `docker-compose.yml`, `package.json`, `client/package.json`, `.env.example` (P) |
| docs | `README.md`, `docs/plans/003-smart-diff.md`, `LICENSE` (P) |
| core | `server/src/modules/smart-diff/service.ts`, `src/config.ts` (P), `client/src/lib/test-utils.ts` (P) |

**6.4 Client**
- Membership = server role; data and order = `pr.files`; unknown path → core. `reviewRan` = ≥1 counted review; `countedFindings` = indexed findings on `pr.files` paths.
- `visible = override ?? countedFindings > 0`; button if `comments + countedFindings > 0`, N = that sum; posting a comment → `override = true`; `visible` covers comments and findings; dot and `● N` always show.
- Labels CRITICAL→blocker, WARNING→warning, SUGGESTION→suggestion in `SEV[sev].c`. Tokens (dark/light): `--role-tests` #a855f7/#9333ea, `--role-docs` #14b8a6/#0d9488.
- Keys: `prReview.smartDiff` + testsLabel, docsLabel, `<role>Desc` ×5, smartOrder, originalOrder, hide/showComments, notReviewed, header, filesWithFindings, loadError; `shell.diffViewer` + findingLabel.*, findingsOutOfPatch, hasFindings.

## 7. Data flow
No diagram: two reads (`smart-diff`, `reviews`) join in DiffTab (§6.4). Accept/Dismiss and SSE done refetch `["reviews", prId]`.

## 8. Tasks
Pipeline (decision 5): test-writer (§6.3) → server implementer T1→T2 → client implementer T3→T4→T5 → test-writer (§10) → architecture-reviewer ∥ plan-verifier → T6. All sequential (no parallel groups); reports ≤30 lines; reviewer findings go to the user. `DV` = `client/src/components/diff-viewer`, `DT` = `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab`.

### T1 — SmartDiffRole in both copies
- **Surface:** backend · **Requirements:** R2 · **Depends on:** —
- **Owns:** `server/src/vendor/shared/contracts/brief.ts`, `client/src/vendor/shared/contracts/brief.ts`
- **Skills:** onion-architecture, zod, security · **INSIGHTS:** —
- **Steps:** 1. Update server `:102` per §6.1. 2. Copy the file to the client.
- **Acceptance:** - [ ] the `git diff --no-index` below prints nothing
- **Verify:** `pnpm -C server typecheck` · `pnpm -C server exec vitest run test/contracts.test.ts` · `pnpm -C client typecheck` · `git diff --no-index server/src/vendor/shared/contracts/brief.ts client/src/vendor/shared/contracts/brief.ts`

### T2 — Module `server/src/modules/smart-diff/`
- **Surface:** backend · **Requirements:** R1, R3, R4, R10 · **Depends on:** T1
- **Owns:** `server/src/modules/smart-diff/{constants,classify,helpers,service,routes}.ts` *new*, `server/src/modules/index.ts`
- **Skills:** onion-architecture, fastify-best-practices, zod, security · **INSIGHTS:** —
- **Steps:** 1. `constants.ts`: §6.2 + display order. 2. `classify.ts`: imports only `./constants.js` + a shared type. 3. `helpers.ts`: counted rule, `buildSmartDiff`. 4. `service.ts`: structural repo as `intent/service.ts:62-86`, `NotFoundError`, no Container/LLM. 5. `routes.ts`: `{params: IdParams, response: {200: SmartDiffResponse}}`, `new SmartDiffService(app.container)`. 6. Register in `modules/index.ts`.
- **Acceptance:** - [ ] §6.3 green - [ ] classify imports only constants + a type - [ ] gate: 0 errors, no new warnings
- **Verify:** `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs`

### T3 — Client data + strings
- **Surface:** client · **Requirements:** R10, R11, R12 · **Depends on:** T2
- **Owns:** `client/src/lib/hooks/smart-diff.ts` *new*, `client/src/lib/counted-findings.ts` *new*, `client/src/lib/hooks/reviews.ts`, `client/src/app/repos/[repoId]/pulls/[number]/page.tsx`, `client/messages/en/prReview.json`
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security · **INSIGHTS:** client 2026-11-21
- **Steps:** 1. `useSmartDiff` (`["smart-diff", prId]`, `enabled: !!prId`). 2. `countedReviews`, `buildFindingsIndex` (by `start_line`). 3. Invalidate the key at `page.tsx:156-160`, `reviews.ts:66-69,85`. 4. §6.4 keys. 5. `page.tsx`: effect on the page-level `reviewRunning` (`page.tsx:48-49`, fed by `usePrActiveRuns` polling every 4 s, `reviews.ts:33`) switching `true → false` (previous value in a ref) → `refetchReviews()` + invalidate `["smart-diff", prId]`; works on any tab, incl. Files changed.
- **Acceptance:** - [ ] 3 invalidations - [ ] keys present - [ ] the `reviewRunning` true→false effect refreshes both keys regardless of the open tab
- **Verify:** `pnpm -C client typecheck` · `pnpm -C client test`

### T4 — Findings in diff-viewer
- **Surface:** client · **Requirements:** R7, R8, R9 · **Depends on:** T3
- **Owns:** `DV/findings.ts` *new*, `DV/OutOfPatchFindings/` *new*, `DV/{FileCard,CodeLine,DiffViewer}/*.tsx`, `DV/index.ts`, `DV/styles.ts`, `client/messages/en/shell.json`
- **Skills:** frontend-architecture, react-best-practices, security · **INSIGHTS:** —
- **Steps:** 1. `findings.ts`: `DiffFindingsApi`, pure `partitionFindings` on `lineKey("RIGHT", start_line)`. 2. DiffViewer passes `findings`. 3. FileCard: dot beside the counter; partition with the `:46-47` keys; OutOfPatchFindings at the end if `show`. 4. CodeLine: if `show`, stripe + label + `Card` per finding. 5. Export types; shell keys.
- **Acceptance:** - [ ] without `findings`, nothing changes - [ ] no `app/` import
- **Verify:** `pnpm -C client typecheck` · `pnpm -C client test`

### T5 — Smart Diff view in DiffTab
- **Surface:** client · **Requirements:** R5, R6, R7, R9, R12, R13 · **Depends on:** T3, T4
- **Owns:** `DT/DiffTab.tsx`, `DT/{helpers,constants,styles}.ts` *new*, `DT/_components/{RoleGroup,InlineFinding}/` *new*, `client/src/vendor/ui/styles.css`
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security · **INSIGHTS:** client 2026-11-21 (`satisfies readonly SmartDiffRole[]`)
- **Steps:** 1. `constants.ts`: role order, colours, keys, collapsed roles. 2. `helpers.ts`: `groupFiles`, `filesWithFindings`, `commentsVisible`. 3. `InlineFinding` = `FindingCard` `defaultExpanded` (header click collapses). 4. `RoleGroup`: sticky header, `● N` only if `reviewRan`, body `DiffViewer`. 5. DiffTab: Smart/Original, §6.4 toggle, `notReviewed`, Skeleton/ErrorState. 6. Tokens, both themes.
- **Acceptance:** - [ ] R5 groups + defaults - [ ] `● N` counts files - [ ] Original = `pr.files` order - [ ] toggle per §6.4 - [ ] no hard-coded strings
- **Verify:** `pnpm -C client typecheck` · `pnpm -C client test`

### T6 — Demo PR (manual, never merged)
- **Surface:** manual · **Requirements:** R14 · **Owns:** branch `demo/smart-diff-pr` off `main` · **Depends on:** T5 · **Skills:** —
- **Steps / Acceptance:** - [ ] `pnpm -C server add <pkg>` - [ ] buggy `server/src/` logic + test in `server/test/` - [ ] barrel or config + `.md` - [ ] push, open PR, sync, open its page - [ ] 5 groups, lock in boilerplate - [ ] Run review → ≥1 core finding - [ ] video per "Як перевірити" - [ ] homework PR description
- **Verify:** the browser checks above

## 9. Verification
- server: typecheck · unit tests (8 known Windows failures) · `pnpm -C server exec vitest run .it.test` · gate: 0 errors, warnings ≤ main.
- client: `pnpm -C client typecheck` · `pnpm -C client test` · optional `npm --prefix e2e run e2e:hermetic`.
- Manual: "Як перевірити" 1–5 in both themes; GET smart-diff logs no LLM call; then `/engineering-insights`.

## 10. Handoff
- **test-writer, before T2:** `server/test/smart-diff-classify.test.ts` *new* — §6.3 via `it.each`, failing first.
- **test-writer, after T5:**
  - Server helpers, fixture F (agent A old+new, agent null, `summary` with findings, dismissed finding): newest per key, summary ignored, dismissed counted, lines sorted unique, empty groups.
  - `server/test/smart-diff.it.test.ts` (PR #482): `SmartDiff.parse`, 5 ordered groups, 404, zero MockLLMProvider calls.
  - Client: `counted-findings.test.ts` on F; DiffTab helpers (unknown → core, `commentsVisible` default, 2 files / 5 findings → `● 2`); FileCard/CodeLine (card under the right line, "blocker", out-of-patch, Accept); RoleGroup (collapsed defaults, empty not expandable).
- **architecture-reviewer:** standalone classify, no Container in the service, no `app/` in diff-viewer, the mirror, `import type`.
- **plan-verifier:** §2 and §13.

## 11. Risks & mitigations
- Leaving Agent runs mid-run skipped `onRunDone` → closed by T3 step 5 (page-level `reviewRunning` true→false refresh).
- A value import from shared breaks Next dev → `import type`; browser check.

## 12. Open questions
- [RESOLVED] Findings on files outside `pr.files` do not count in N (default accepted).
- [RESOLVED] Smart/Original is local state, Smart on every open (default accepted).

## 13. Traceability
| Requirement | Tasks | Acceptance |
|---|---|---|
| R1, R3, R4 | T2 | §6.3, parse, zero calls |
| R2 | T1 | empty diff |
| R5, R6, R13 | T5 | groups, order, tokens |
| R7, R8, R9 | T4, T5 | dot, `● N`, card, toggle |
| R10, R11 | T2, T3 | fixture F, invalidations |
| R12 | T3–T5 | keys, sticky |
| R14 | T6 | checklist |
