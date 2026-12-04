# Plan 006 — Project Context, P1: discovery + Project Context page
Status: approved · Date: 2026-12-03 · Mode: single-agent · Branch: lab/l05-sdd
Spec: SPEC-2026-12-03-project-context · Path: [specs/2026-12-03-project-context.md](../../specs/2026-12-03-project-context.md) · Spec status at planning: approved (2026-12-03)

## 1. Goal
P1: the API lists a clone's project documents with type and tokens; a new page `/repos/:id/context` shows them with a safe preview. View only; prompts unchanged.

## 2. Acceptance criteria (from the spec)
AC-1…AC-18 (US-1) · NFR-5, NFR-7, NFR-8 · C-1…C-4 (C-3 `[]`) · U-3 (AC-10) · U-4 (AC-4). Text: the spec; ID → task → test: §13.

## 3. Out of scope
Spec Non-goals. AC-19…AC-50, NFR-1…4, NFR-6, C-5…C-11, U-1, U-2, U-5, U-6: P2 plan; AC-51…AC-58: P3 plan. Forward pieces: C-3 shape, AC-43 escaping (tested in P2), C-10 reasons in `CloneFiles`.

## 4. Context
`S/` = `server/src/`, `C/` = `client/src/`.
- `reviewer-core/src/prompt.ts:85-89` `wrapUntrusted`; `:104-115` `renderSkillBlock`, exported for token counts.
- `S/platform/container.ts:185-190` tokenizer; `S/platform/contained-read.ts:5,24-33` 2 MiB, realpath containment; walker `S/modules/repo-intel/pipeline/walk.ts:89,119`.
- `S/db/seed.ts:88` seed repo has no clone; `S/modules/repo-intel/service.ts:189-201` epoch-0 `updatedAt` without an index row; no glob library (`server/package.json:17-41`).
- `C/lib/hooks/core.ts:122-137` dead hooks; `client/messages/en/context.json:3` "chunks"; `C/vendor/ui/primitives/Markdown.tsx:12-41` meets AC-10.
- `C/vendor/ui/shell/NavItem.tsx:54` hard-coded label; `client/messages/en/shell.json:20` `nav.context`.
- test-writer cannot write `e2e/` (`.claude/hooks/agent-guard.mjs:168-174`).

## 5. Architecture fit
| Package | Module / folder | Layer | Change |
|---|---|---|---|
| server | `S/vendor/shared/`, `S/adapters/clone-files/` *new*, `S/platform/` | ports, infra, root | contracts, `CloneFiles` |
| server | `S/modules/context/` *new* | service, repo, routes | 2 GET routes |
| reviewer-core | `src/prompt.ts` | core | block renderer |
| client, e2e | `C/vendor/`, `C/lib/hooks/`, `C/app/repos/[repoId]/context/` *new*, `C/components/`, `e2e/specs/` | vendor, lib, app, components | page, sidebar, flow |

## 6. Contracts & data
`contracts/context.ts` (Zod, client copy identical; `int` = non-negative integer):
- **C-1** `ContextListing` { repo_id uuid, roots string[], clone_available boolean, synced_at ISO datetime | null, total_files int, total_tokens int, truncated boolean, documents C-2[] }
- **C-2** `ContextDocument` { path string, type `ContextDocType` (`specs`|`docs`|`insights`|`other`), tokens int, size_bytes int, used_by C-3[] }
- **C-3** `ContextUsedBy` { agent_id uuid, agent_name string, via string }
- **C-4** `ContextDocumentContent` { path string, type `ContextDocType`, tokens int, content string }
- `ContextDocumentQuery` { path string 1–500, refined: relative, no `\`, NUL or `..` segment }
- Port `CloneFiles` (async): `list(root, { skipDirs })` → `string[] | null` (null: no root dir); `stat(root, rel, maxBytes)` → `{ ok: true, sizeBytes } | CloneFail`; `readText(root, rel, maxBytes)` → `{ ok: true, text, sizeBytes } | CloneFail`; `CloneFail` = `{ ok: false, reason: 'missing' | 'unreadable' | 'too_large' }`.
- `GET /repos/:id/context` gives C-1 (unknown repo 404); `GET /repos/:id/context/document?path=` gives C-4, 404 if no listable document, 422 on bad syntax.
- `renderProjectContextBlock({ path, text })` = `wrapUntrusted('project-context:' + escapePath(path), text)`; `escapePath` encodes `& " < >` CR LF; not used by `assemblePrompt` in P1.
- Setting `CONTEXT_DISCOVERY_ROOTS`, globs split on `;`. No schema change.

## 7. Data flow
```mermaid
flowchart LR
  P[Page] -->|GET context| S[Service] -->|list, stat, readText| F[CloneFiles]
  S -->|block tokens| R[reviewer-core]
```

## 8. Tasks
#### T1 — Contracts, CloneFiles, block renderer
- **Surface:** backend · **AC:** AC-4, AC-5, AC-7, C-1, C-2, C-3, C-4, U-4 (NFR-8)
- **Owns:** `server/src/vendor/shared/contracts/context.ts` *new*, `server/src/vendor/shared/index.ts`, `server/src/vendor/shared/adapters.ts`, `server/src/adapters/clone-files/` *new*, `server/src/platform/container.ts`, `reviewer-core/src/prompt.ts`, `reviewer-core/src/index.ts`
- **Depends on:** —
- **Skills:** onion-architecture, zod, security
- **INSIGHTS:** server 2026-12-01 (injectable `pathApi`)
- **Steps:** 1. §6 contracts + barrel; port in `adapters.ts`. 2. `adapters/clone-files/index.ts`: `list` walks `readdir({ withFileTypes })`, skips `skipDirs` and symlinked dirs, maps with exported `toPosixRelative(root, full, pathApi = path)`; `stat` (no read): ENOENT `missing`; bad path, outside root (realpath), non-regular `unreadable`; over maxBytes `too_large`; `readText`: same + invalid UTF-8 (`TextDecoder` fatal) `unreadable`. 3. `container.cloneFiles` + override. 4. Export `renderProjectContextBlock` from `reviewer-core/src/index.ts`.
- **Acceptance:** - [ ] fields equal spec C-1…C-4 - [ ] `{ path: 'docs/a.md', text: 'x' }` renders `<untrusted source="project-context:docs/a.md">\nx\n</untrusted>`
- **Verify:** `npm --prefix reviewer-core test -- prompt`

#### T2 — Server module `context`
- **Surface:** backend · **AC:** AC-1, AC-2, AC-3, AC-4, AC-6, AC-7, AC-8, AC-12, AC-17, C-1, C-2, C-3, C-4, U-4 (NFR-5, NFR-8)
- **Owns:** `server/src/platform/config.ts`, `server/.env.example`, `server/src/modules/context/` *new*, `server/src/modules/index.ts`
- **Depends on:** T1
- **Skills:** onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod, security
- **INSIGHTS:** —
- **Steps:** 1. `CONTEXT_DISCOVERY_ROOTS` to `AppConfig.contextRoots` (split `;`) + `.env.example` comment. 2. `constants.ts`: default globs, `SKIP_DIRS`, cap 500, `MAX_CHECKOUT_FILE_BYTES`. 3. Pure `helpers.ts`: `resolveRoots`, `compileGlob` (`**`, `*`, `?`, `{a,b}`; dots plain), `isDocumentPath`, `docTypeOf`. 4. `repository.ts`: `getRepoClone`. 5. Service: `synced_at` from `container.repoIntel.getIndexState` (epoch 0 = null); no clone: `clone_available: false`; else, in this order: `list` → AC-3 skips → root match → sort → `stat` checks → slice 500 → only then `readText` (UTF-8) + `renderProjectContextBlock` tokens (≤ 16 parallel) → `total_files` (stat-passing minus failed slice reads; `truncated` = the cap cut files, §12); `used_by: []`. Document route: same checks. No git/GitHub call. 6. Thin `routes.ts`, registered.
- **Acceptance:** - [ ] seeded repo: `clone_available: false` - [ ] `?path=../x.md` 422; deleted file 404 - [ ] only the slice is read - [ ] `compileGlob` pure, exported for H26
- **Verify:** `curl.exe -s http://localhost:3001/repos/<seeded id>/context` shows `"clone_available":false`

#### T3 — Client mirror, hooks, messages
- **Surface:** client · **AC:** C-1, C-2, C-3, C-4, AC-12, AC-17 (NFR-7)
- **Owns:** `client/src/vendor/shared/contracts/context.ts` *new*, `client/src/vendor/shared/index.ts`, `client/src/lib/hooks/context.ts` *new*, `client/src/lib/hooks/core.ts`, `client/src/lib/hooks/index.ts`, `client/messages/en/context.json`
- **Depends on:** T1
- **Skills:** frontend-architecture, react-best-practices, zod
- **INSIGHTS:** client 2026-11-21 (`import type` only)
- **Steps:** 1. Copy the server `contracts/context.ts` verbatim + barrel. 2. Remove `useContextFiles`, `useReindexContext`. 3. `hooks/context.ts`: `useContextListing` (key `["context", repoId]`), `useContextDocument` (`[…, "doc", path]`, no retry on 404), `useRefreshContext` (invalidates the key); barrel. 4. Rewrite `context.json` for T4, no "chunks".
- **Acceptance:** - [ ] copies identical - [ ] removed hooks unreferenced
- **Verify:** `git diff --no-index server/src/vendor/shared/contracts/context.ts client/src/vendor/shared/contracts/context.ts` prints nothing

#### T4 — Project Context page
- **Surface:** client · **AC:** AC-6, AC-8, AC-9, AC-10, AC-11, AC-12, AC-13, AC-14, AC-15, AC-16, AC-17, U-3 (NFR-7)
- **Owns:** `client/src/app/repos/[repoId]/context/` *new*
- **Depends on:** T3
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-11-21 (local type-order const), client 2026-11-30 (`@/app/…` imports)
- **Steps:** 1. Thin `page.tsx` like `conventions/page.tsx`. 2. `_components/ProjectContextView/`: `RepoNotFound`, `Skeleton`, `ErrorState` (Retry = refetch), `EmptyState` (no clone; no documents, with `roots`), notice, list + preview, footer, Refresh; no default selection; `helpers.ts`. 3. Nested `DocumentList/`: group headings, `aria-pressed` rows: name, folder, `Badge` (`tokens.ts:10-13` tones, `other` neutral), tokens. 4. Nested `DocumentPreview/`: hint, loading, 404 + Refresh, `Markdown` from `@devdigest/ui` (raw HTML as text, inert `img`, `safeUrlTransform`); if H10 fails, a wrapper in `DocumentPreview/` with safe react-markdown options. ≤ 200 lines each.
- **Acceptance:** - [ ] each state on its condition - [ ] footer: N files, ≈T tokens, `synced_at` (AC-11) - [ ] AC-10 payload inert (H10) - [ ] no hard-coded string, no `dangerouslySetInnerHTML`
- **Verify:** `pnpm -C client typecheck`; states by H13–H16 unit tests, no manual check

#### T5 — Sidebar + e2e flow
- **Surface:** client, e2e · **AC:** AC-18, AC-13 (NFR-7)
- **Owns:** `client/src/vendor/ui/nav.ts`, `client/src/vendor/ui/shell/types.ts`, `client/src/vendor/ui/shell/Sidebar.tsx`, `client/src/components/app-shell/hooks/useShellContext.ts`, `e2e/specs/08-project-context.flow.json` *new*, `e2e/README.md`
- **Depends on:** T4
- **Skills:** frontend-architecture, react-best-practices
- **INSIGHTS:** —
- **Steps:** 1. NAV Workspace item `context` (`FileText`, `/repos/:repoId/context`) after `pulls`. 2. `ShellContext.navLabel?`; `Sidebar` label = `ctx.navLabel?.(it.key) ?? it.label`. 3. `useShellContext`: `navLabel: (k) => t(\`nav.${k}\`)`. 4. Flow 08, read-only: `{BASE}/`, `/pulls`, click "Project Context", `/context`, not-cloned text. 5. Row in `e2e/README.md`.
- **Acceptance:** - [ ] item in Workspace, active on `/context` - [ ] flow 08 passes
- **Verify:** `npm --prefix e2e run typecheck`; `bash scripts/e2e.sh` (Docker + agent-browser) or by hand

## 9. Verification
- `npm --prefix reviewer-core run typecheck` · `npm --prefix reviewer-core test` · `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · `pnpm -C server exec vitest run .it.test` (Docker)
- `pnpm -C client typecheck` · `pnpm -C client test` · `npm --prefix e2e run typecheck`
- `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs`: 0 errors, ≤ 20 warnings
- NFR-8: `git diff --name-only main -- '*package.json' '*pnpm-lock.yaml' '*package-lock.json'` prints nothing
- Baseline: 9 known Windows server unit failures (INSIGHTS 2026-12-03). Page states: H13–H16 unit; flow 08 only for AC-13, AC-18.

## 10. Handoff
- test-writer (int = `server/test/context.it.test.ts` on temp-dir clones; client tests colocated):
  - **H1** AC-1 · int · spec fixture
  - **H2** AC-2 · unit · unset vs `adr/**/*.md`
  - **H3** AC-3 · int · skipped vs kept folders
  - **H4** AC-4 · int · symlink (skip on EPERM), 3 MiB, non-UTF-8
  - **H5** AC-5 · unit · `path.win32` input
  - **H6** AC-6 · unit · four type cases, neutral badge
  - **H7** AC-7 · int · tokens vs `renderProjectContextBlock`
  - **H8** AC-8 · int + unit · 501 files, notice, only 500 read
  - **H9** AC-9 · unit · order, row parts
  - **H10** AC-10 · unit · preview of `<script>`, `![x](http://e.test/x.png)`, `[a](javascript:alert(1))`: no script/img element, no `javascript:` href
  - **H11** AC-11 · unit · footer: N files, ≈T tokens, `synced_at`, null
  - **H12** AC-12 · int + unit · re-GET, git/GitHub mocks idle
  - **H13** AC-13 · e2e (flow 08) + unit · not-cloned state
  - **H14** AC-14 · unit · empty state, both globs
  - **H15** AC-15 · unit · loading state
  - **H16** AC-16 · unit · error state, 500, Retry
  - **H17** AC-17 · int + unit · 404, not-found
  - **H18** AC-18 · e2e (flow 08) + unit · `navLabel`
  - **H19** NFR-5 · int · timed 500 × 4 KB
  - **H20** NFR-7 · unit · `onError` throws on a missing key
  - **H21** NFR-8 · check · §9 command
  - **H22** C-1 · int · field by field
  - **H23** C-2 · int · field by field
  - **H24** C-3 · unit · schema vs table
  - **H25** C-4 · int · field by field
  - **H26** AC-2 · unit · `compileGlob`: deep `**`, `{a,b}`, `?`, dot folders, `\` paths
- reviewers: `CloneFiles` containment, `path` query, preview, reviewer-core export. plan-verifier: the spec, §2, §13.

## 11. Risks & mitigations
- tiktoken speed (NFR-5): H19 measures; over 3 s, report, never truncate.
- Windows symlink EPERM: H4 skips. CRLF clones shift tokens per OS, same as P2 runs.

## 12. Decisions and recommendations
- **Decisions:**
  - 2026-12-03 — Q: execution mode → A: "Single-agent" → T1…T5
  - 2026-12-03 — Q: `synced_at` source → A: "repo_index_state (Recommended)" → T2
  - 2026-12-03 — Q: sidebar label, NFR-7 → A: "navLabel у ShellContext (Recommended)" → T5
  - 2026-12-03 — Q: token block → A: "renderProjectContextBlock (Recommended)" → T1, T2
  - 2026-12-03 — interpretations, no objection: `;` separator, own glob matcher, `docs/INSIGHTS.md` = `docs`, `total_files` = files passing `stat` minus the files of the 500-slice whose UTF-8 read fails (UTF-8 read only in the slice, files past the cap are never read; without truncation `total_files` = listed documents; `truncated` = the 500 cap cut files; refined 2026-12-03 at the /run-plan 006 checkpoint, B1 — T2 step 5 aligned), footer N = listed (T2, T4); Refresh = re-GET, `Markdown` reused (T3, T4); `CloneFiles` port (T1); EPERM skip (H4); implementer writes flow 08 (T5)
  - 2026-12-03 — cross-review: accepted T2 order, H26, H10, AC-11 footer, state tests; rejected CI mirror check (out of P1)
- Cross-model review: Qwen3.7-Plus — 3 major, 3 minor; прийнято 5, відхилено 1
- **Back to spec-creator:** none

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-1 | T2 | H1 (int) | 8baccaf |
| AC-2 | T2 | H2, H26 (unit) | 8baccaf |
| AC-3 | T1, T2 | H3 (int) | 8baccaf |
| AC-4 | T1, T2 | H4 (int) | 8baccaf |
| AC-5 | T1 | H5 (unit) | 8baccaf |
| AC-6 | T2, T4 | H6 (unit) | 8baccaf |
| AC-7 | T1, T2 | H7 (int) | 8baccaf |
| AC-8 | T2, T4 | H8 (int, unit) | 8baccaf |
| AC-9 | T4 | H9 (unit) | 8baccaf |
| AC-10 | T4 | H10 (unit) | 8baccaf |
| AC-11 | T2, T4 | H11 (unit) | 8baccaf |
| AC-12 | T2, T3, T4 | H12 (int, unit) | 8baccaf |
| AC-13 | T4, T5 | H13 (e2e, unit) | 8baccaf |
| AC-14 | T4 | H14 (unit) | 8baccaf |
| AC-15 | T4 | H15 (unit) | 8baccaf |
| AC-16 | T4 | H16 (unit) | 8baccaf |
| AC-17 | T2, T3, T4 | H17 (int, unit) | 8baccaf |
| AC-18 | T5 | H18 (e2e, unit) | 8baccaf |
| NFR-5 | T2 | H19 (int) | 8baccaf |
| NFR-7 | T3, T4, T5 | H20 (unit) | 8baccaf |
| NFR-8 | T1, T2 | H21 (check) | 8baccaf |
| C-1 | T1, T2, T3 | H22 (int) | 8baccaf, 34e98bd |
| C-2 | T1, T2, T3 | H23 (int) | 8baccaf |
| C-3 | T1, T3 | H24 (unit) | 8baccaf |
| C-4 | T1, T2, T3 | H25 (int) | 8baccaf |
| U-3 | T4 | H10 (via AC-10) | 8baccaf |
| U-4 | T1, T2 | H4 (via AC-4) | 8baccaf |
