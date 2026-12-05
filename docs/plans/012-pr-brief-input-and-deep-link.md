# Plan 012 - PR Brief, P1c: full input under the budget (server) + Files changed deep link (client)
Status: approved · Date: 2026-12-04 · Mode: multi-agent · Branch: hw/l05-pr-brief
Spec: SPEC-2026-12-04-pr-brief · Path: [specs/2026-12-04-pr-brief.md](../../specs/2026-12-04-pr-brief.md) · Spec status at planning: approved (2026-12-04)

## 1. Goal
The brief input gains the linked issue and the enabled agents' Project Context documents and stays within 8 000 tokens, with two log records. Files changed opens at `?file=&line=`: group and card open, line scrolled to and highlighted, notes for an outside line or unknown file.

## 2. Acceptance criteria (from the spec)
- **AC-10** all facts; **AC-13** first `#N`; **AC-14** specs order; **AC-15** skip reasons; **AC-16** shorten over 8 000; **AC-17** specs fill the rest
- **AC-18** (part: linked_issue, specs `none_attached`, every `truncated`); **AC-19** (part: issue, specs); **AC-29** issue fails -> go on
- **AC-46** open + scroll; **AC-47** 2 s highlight; **AC-48** outside note; **AC-49** unknown file notice; **AC-50** bad line = absent
- **NFR-2** <= 8 000 tokens; **NFR-3** two log records; **NFR-7** (Files changed notices); **U-2, U-3** -> AC-19; **U-7** -> AC-49

## 3. Out of scope
Spec Non-goals. **Plan 010:** AC-1...AC-9, AC-11, AC-12, AC-20...AC-28, AC-30, AC-31, rest of AC-18 and AC-19, NFR-1, NFR-6, C-1...C-8, U-1, U-4, U-5, U-6. **Plan 011:** AC-32...AC-45, NFR-4, NFR-5, NFR-8, NFR-7 (brief section). **Later plan (P2):** AC-51...AC-54.

## 4. Context
`D/` = `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/`, `V/` = `client/src/components/diff-viewer/`.
- Plan 010: `BriefPromptInput` has `issue` (null) and `specs` ([]) -> no type change there. `BriefDeps` holds github and `context`; it has no agent or skill repository: the AC-14 list comes from `context.pathsOfEnabledAgents` (`server/src/modules/brief/service.ts:90`, `:395`).
- `server/src/modules/context/service.ts:273-300` `pathsOfEnabledAgents(workspaceId)` is the one resolver of the AC-14 list (the brief only calls it): `listEnabled` sorted by name, then id; per agent `contextPaths`, then `inheritedDocs(own, links, docs)`; each path once, the first occurrence wins; empty when no enabled agent has a document; lists only, never the clone. `server/src/modules/agents/repository.ts:338` `contextPaths`.
- `server/src/adapters/github/octokit.ts:127-135` first match of `/(?:closes|fixes|resolves)?\s*#(\d+)/i`; `server/src/modules/intent/service.ts:420-433` `getIssue`, 404 via `status`.
- `server/src/modules/reviews/run-executor.ts:518-526` own paths + `inheritedDocs` -> `context.forRun`; `server/src/modules/agents/repository.ts:88-93` `listEnabled` (unordered).
- `server/src/modules/context/service.ts:223-257` `forRun` (2 MiB, missing / unreadable / too_large; budget from config at `:242`); `reviewer-core/src/prompt.ts:127` `renderProjectContextBlock`.
- `V/FileCard/FileCard.tsx:55-57` closed when large; `V/helpers.ts:4-9` `Line.newNo`; `D/constants.ts:34` collapsed roles; `D/DiffTab.tsx:107-130` Smart / Original; `client/src/app/repos/[repoId]/pulls/[number]/page.tsx:72-80` params, `:177-184` DiffTab.

## 5. Architecture fit
| Package | Folder | Layer | Change |
|---|---|---|---|
| server | `server/src/modules/brief/`, `context/service.ts` | app | issue, specs, budget, logs; `forRun` budget param |
| client | `V/`, `D/`, `page.tsx` | components, app | focus line, notes, URL params |

## 6. Contracts & data
No contract change. `forRun(clonePath, paths, inherited = [], budgetTokens = config.contextBudgetTokens)`. New server-internal methods: `ContextService.pathsOfEnabledAgents(workspaceId): Promise<string[]>` (also on `BriefDeps.context`, next to `forRun`); `ContextDeps.agentsRepo` gains `listEnabled(workspaceId): Promise<{ id: string; name: string }[]>` and `contextPaths(agentId): Promise<string[]>`. `brief.json` `focus.notInDiff` "File not in this PR's diff: {path}", `focus.lineOutside` "Line {line} is outside the changed lines".

## 8. Tasks
### Implementer A - server
#### T1 - Linked issue and spec documents
- **Surface:** backend · **AC:** AC-10, AC-13, AC-14, AC-15, AC-18, AC-19, AC-29, U-2, U-3
- **Owns:** `server/src/modules/brief/service.ts`, `server/src/modules/brief/helpers.ts`, `server/src/modules/context/service.ts`, `server/test/brief.it.test.ts`
- **Depends on:** -
- **Skills:** onion-architecture, security
- **INSIGHTS:** server 2026-12-04 (ContextDeps unchanged), 2026-12-03 (junction)
- **Steps:** 1. `linkedIssueNumber(body)`: the octokit regex. 2. None -> `not_referenced`; `github()` throws -> `github_unavailable`; `getIssue` 404 -> `not_found`, other error -> `github_unavailable`. 3. Specs: `listEnabled` by name, then id; per agent `contextPaths`, then `inheritedDocs(own, enabledSkillLinks, activeContextDocs(ws, ids))`; flatten, first occurrence wins; none -> `specs/none_attached`. 4. `forRun` optional `budgetTokens`; brief passes `Infinity` and `clonePath` (null -> all `missing`). 5. Fill `issue`, `specs`. 6. `server/test/brief.it.test.ts`: only where a Plan 010 case asserts an exact `missing_inputs` list, add the new entries (the run now reads issue and specs).
- **Acceptance:** - [ ] GitHub asked for the first `#N` only
- **Verify:** `pnpm -C server exec vitest run test/brief-input.it.test.ts test/context-for-run.test.ts --passWithNoTests` (Docker)

#### T2 - Budget, spec fill, logs
- **Surface:** backend · **AC:** AC-10, AC-16, AC-17, AC-18, AC-19, NFR-2, NFR-3, U-2, U-3
- **Owns:** `server/src/modules/brief/budget.ts` *new*, `server/src/modules/brief/prompt.ts`, `server/src/modules/brief/constants.ts`, `server/src/modules/brief/service.ts`
- **Depends on:** T1
- **Skills:** onion-architecture, security
- **INSIGHTS:** server 2026-12-04 (block tokens as sent)
- **Steps:** 1. Budget 8 000; size = the deps `tokenizer` (cl100k_base, `server/src/adapters/tokenizer/index.ts:32`) over the exact system + user strings later passed to `completeStructured` (`messages`, `server/src/vendor/shared/adapters.ts:59`), rebuilt and recounted after every change. 2. `linked-issue` section in `wrapUntrusted`; `project-context` = rendered blocks; `describeSections` -> name + tokens, no text. 3. `fitFacts` (pure): only while size > 8 000, each step only while still over: (1) issue text cut from its end, down to removed; (2) description the same; binary search on text length in steps 1-2 only; (3) whole blast callers removed from the end of their list; (4) whole files removed from the end of the Smart order (never cut inside a file), one "+K more files" line in their place; a cutting step adds its `truncated` entry before the recount; instructions, title, intent, blast summary, totals, missing list unchanged. 4. `fitSpecs` (pure): AC-14 order; add a block, recount, keep if <= 8 000, else `over_budget`, next. 5. `specs_used` in prompt order with block tokens; `specs_skipped` = `forRun` skips + `over_budget` in AC-14 order. 6. One `brief.prompt` (sections, total) before the call; one `brief.generated` (provider, model, attempts, tokens, cost, dropped, duration) after it, failure included (unknown -> null); no PR, issue, spec or intent text; a joining request logs nothing.
- **Acceptance:** - [ ] protected parts byte-identical - [ ] final size <= 8 000
- **Verify:** `pnpm -C server exec vitest run test/brief-budget.test.ts --passWithNoTests`

### Implementer B - client
#### T3 - Diff viewer focus line
- **Surface:** client · **AC:** AC-46, AC-47, AC-48, NFR-7
- **Owns:** `client/src/components/diff-viewer/DiffViewer/DiffViewer.tsx`, `client/src/components/diff-viewer/FileCard/FileCard.tsx`, `client/src/components/diff-viewer/CodeLine/CodeLine.tsx`, `client/src/components/diff-viewer/styles.ts`, `client/messages/en/brief.json`
- **Depends on:** -
- **Skills:** frontend-architecture, react-best-practices, security
- **INSIGHTS:** -
- **Steps:** 1. `DiffViewer` optional `focus?: { path; line: number | null }` -> `focusLine` to the card with that exact path. 2. FileCard with `focusLine`: open; null or 0 -> scroll card into view; rendered new-side line (`newNo`, add / ctx) -> CodeLine `highlight`, scroll the row, clear after 2 000 ms (cleanup); else scroll card + `focus.lineOutside` note. 3. `scrollIntoView` only if present; nothing changes without `focus`.
- **Acceptance:** - [ ] `V/FileCard/FileCard.test.tsx` green
- **Verify:** `pnpm -C client exec vitest run diff-viewer`

#### T4 - Files changed URL params
- **Surface:** client · **AC:** AC-46, AC-49, AC-50, NFR-7, U-7
- **Owns:** `client/src/app/repos/[repoId]/pulls/[number]/page.tsx`, `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/DiffTab.tsx`, `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/helpers.ts`, `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/styles.ts`, `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/_components/RoleGroup/RoleGroup.tsx`, `client/messages/en/brief.json`
- **Depends on:** T3
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-11-30 (`@/app/...` imports)
- **Steps:** 1. `parseFocus(file, line, files)` in `D/helpers.ts`: line only if `/^\d+$/`; exact path -> `{ path, line }`, else `{ unknown }`, no file -> null. 2. `page.tsx` passes `file`, `line` params to DiffTab. 3. DiffTab: unknown -> `focus.notInDiff` above the diff as text, diff as usual; known -> `focus` to RoleGroups and the Original-order viewer. 4. RoleGroup holding the path opens (also on change). 5. Reload, same URL -> same view.
- **Acceptance:** - [ ] `<b>` in `file` as text - [ ] DiffTab, RoleGroup tests green
- **Verify:** `pnpm -C client exec vitest run DiffTab`

## 9. Verification
- `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · `pnpm -C server exec vitest run .it.test` (Docker)
- `pnpm -C client typecheck` · `pnpm -C client test`
- `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs`: 0 errors, <= 20 warnings
- NFR-6 (Plan 010): `git diff --name-only main -- server/src/db/migrations` prints nothing
- NFR-6 (Plan 010): `git diff --name-only main -- '*package.json' '*pnpm-lock.yaml' '*package-lock.json'` prints nothing
- Baseline: OLD Windows unit failures (`checks.mjs baseline`).
- manual (stack): `./scripts/dev.sh`, Plans 010-011 merged; Risk Brief = openai/gpt-4.1 by default: OpenAI key or Settings -> Feature Models -> openrouter `deepseek/deepseek-v4-flash`; a document on an enabled agent; a PR body with `#N`
- manual (stack): AC-13, AC-14, NFR-3 - `curl.exe -s -X POST http://localhost:3001/pulls/<id>/brief` -> `specs_used`, `specs_skipped`, `missing_inputs`; API log: one `brief.prompt` (total <= 8 000), one `brief.generated`
- manual (stack): AC-47 - browser: Review focus click -> file open, line scrolled, 2 s highlight (video vs hw-design-2-files-changed.png)
- manual (stack): AC-49, AC-50 - browser: `?tab=diff&file=src/api/public/index.ts` -> notice; `&line=abc` -> as no line

## 10. Handoff
- test-writer (server unit `server/test/brief-budget.test.ts` *new*, int `server/test/brief-input.it.test.ts` *new*, GitHub mock, temp clone or `cloneFiles` override; client colocated, `strict-intl`, `scrollIntoView` stub, fake timers; each item = its spec Verify):
  - **H1** AC-10 · int; **H2** AC-13 · int; **H3** AC-14 · int; **H4** AC-15 · int; **H5** AC-16 · unit; **H6** AC-17 · unit
  - **H7** AC-18 · unit + int · the 012 reasons; **H8** AC-19 · unit · issue and spec markers (U-2, U-3); **H9** AC-29 · int
  - **H10** NFR-2 · unit + int · EC-10 + 20 documents of 2 000 tokens; int: a real assembled input just over 8 000 -> the system + user strings the stub `completeStructured` receives, counted with the real `TiktokenTokenizer` (no mock counter), total <= 8 000; **H11** NFR-3 · int · description marker in neither record
  - **H12** AC-46 · unit · also after reload; **H13** AC-47 · unit; **H14** AC-48 · unit; **H15** AC-49 · unit (U-7); **H16** AC-50 · unit · also `line=0` parses as 0, not as no line
  - **H17** NFR-7 · unit · DiffTab and FileCard notices
- architecture-reviewer: `forRun` change, no cross-module import. security-reviewer: U-2, U-3 wrapping, `file` as text (U-7). plan-verifier: spec, §2, §13.

## 11. Risks & mitigations
- Whole-prompt recount per step (<= 20 documents, binary search on issue and description text only): ms each at 8 000 tokens.
- Plan 010 tests now see `linked_issue` / `specs` entries: T1 step 6.

## 12. Decisions and recommendations
- **Decisions:**
  - 2026-12-04 - Q: split -> A: "3 плани (Recommended)": this plan = input + budget and Files changed
  - 2026-12-04 - Q: mode -> A: "Змішаний (Recommended)": multi-agent, A: T1, T2 ∥ B: T3, T4
  - 2026-12-04 - Q: focus navigation -> A: "router.push (Recommended)" (Plan 011); params read on mount -> T4
  - Spec readings, no difference: fit by recounting the whole messages (block "as sent", C-5; NFR-2 exact) -> T2; `brief.generated` for every generation that reached the call ("Each generation", NFR-3) -> T2; GitHub error other than 404 -> `github_unavailable` -> T1
  - 2026-12-04 - Cross-model review: Qwen3.7-Plus — 3 major, 6 minor; 6 accepted, 3 rejected -> T2 (exact-string token count, step wording), H10, H16; "files cut in half" was a misreading (AC-16 step 4 removes whole files), wording made explicit
- **Back to spec-creator:** none.

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-10 | T1, T2 | H1 (int) | bcc9e62 |
| AC-13 | T1 | H2 (int) | bcc9e62 |
| AC-14 | T1 | H3 (int) | bcc9e62 |
| AC-15 | T1 | H4 (int) | bcc9e62 |
| AC-16 | T2 | H5 (unit) | bcc9e62 |
| AC-17 | T2 | H6 (unit) | bcc9e62 |
| AC-18 | T1, T2 | H7 (unit, int) | bcc9e62 |
| AC-19 | T1, T2 | H8 (unit) | bcc9e62 |
| AC-29 | T1 | H9 (int) | bcc9e62 |
| AC-46 | T3, T4 | H12 (unit) | bcc9e62 |
| AC-47 | T3 | H13 (unit); manual (stack) | bcc9e62 |
| AC-48 | T3 | H14 (unit) | bcc9e62 |
| AC-49 | T4 | H15 (unit) | bcc9e62 |
| AC-50 | T4 | H16 (unit) | bcc9e62 |
| NFR-2 | T2 | H10 (unit, int) | bcc9e62 |
| NFR-3 | T2 | H11 (int) | bcc9e62 |
| NFR-7 | T3, T4 | H17 (unit) | bcc9e62 |
| U-2 | T1, T2 | H8 (via AC-19) | bcc9e62 |
| U-3 | T1, T2 | H8 (via AC-19) | bcc9e62 |
| U-7 | T4 | H15 (via AC-49) | bcc9e62 |
