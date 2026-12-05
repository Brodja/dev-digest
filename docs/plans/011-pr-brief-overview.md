# Plan 011 - PR Brief, P1b: the brief on the Overview tab (client)
Status: approved · Date: 2026-12-04 · Mode: single-agent · Branch: hw/l05-pr-brief
Spec: SPEC-2026-12-04-pr-brief · Path: [specs/2026-12-04-pr-brief.md](../../specs/2026-12-04-pr-brief.md) · Spec status at planning: approved (2026-12-04)

## 1. Goal
The Overview tab shows the PR Brief of Plan 010: Generate / Regenerate, summary with model, tokens, cost, stale and dropped notes, Risk areas under Intent, Blast radius beside them, Review focus across the width with a click-through to Files changed, and the error states.

## 2. Acceptance criteria (from the spec)
- **AC-32** Generate button while none; **AC-33** one POST, skeletons, buttons disabled; **AC-34** layout; **AC-35** model, tokens, cost; **AC-36** reload shows GET, no POST
- **AC-37** Risk areas; **AC-38** Review focus list; **AC-39** missing inputs, specs used/skipped; **AC-40** stale note; **AC-41** removed-items note
- **AC-42** 409 -> Settings link; **AC-43** other POST error -> Retry, brief kept; **AC-44** GET error -> Retry; **AC-45** focus item -> `?tab=diff&file=&line=`
- **NFR-4** plain text; **NFR-5** client copy = server copy; **NFR-7** (brief section) strings in `brief.json`; **NFR-8** (focus items, "Regenerate brief"); **U-6** (rendering) -> NFR-4

## 3. Out of scope
Spec Non-goals. **Plan 010:** AC-1...AC-9, AC-11, AC-12, AC-18...AC-28, AC-30, AC-31, NFR-1, NFR-6, C-1...C-8, U-1, U-4, U-5, U-6 (server). **Plan 012:** AC-10, AC-13...AC-17, AC-29, AC-46...AC-50, parts of AC-18 and AC-19, NFR-2, NFR-3, NFR-7 (Files changed notices), U-2, U-3, U-7. **Later plan (P2):** AC-51...AC-54 and the NFR-8 part on risk file references (they become controls with AC-54); here they are plain text. `VerdictBanner` untouched.

## 4. Context
`P/` = `client/src/app/repos/[repoId]/pulls/[number]/_components/`, `OT/` = `P/OverviewTab/`.
- `OT/OverviewTab.tsx:16-31` Intent + Blast cards in `s.cards` grid (`OT/styles.ts:4-9`), then Description.
- Template `OT/_components/IntentCard/IntentCard.tsx:56-141` states; `OT/_components/IntentCard/helpers.ts:7-13` error kind by `ApiError.code`; `OT/_components/IntentCard/constants.ts:15` `/settings/models`; `client/src/lib/hooks/intent.ts:12-29` GET `retry: false`, POST `setQueryData`.
- `client/src/components/RunCostBadge/helpers.ts:14-24` `formatCost`: 0.014 -> "$0.014", null -> "—".
- `client/src/lib/providers.tsx:42` global mutation toast; `client/src/lib/mutation-meta.ts:6` `LOCAL_ERROR_TOAST` (client INSIGHTS 2026-11-26).
- `client/messages/en/brief.json:1-19` existing keys (`noRisks` = "No notable risks flagged."); loaded by namespace (`client/src/i18n/request.ts:16-25`); `client/src/test/strict-intl.tsx:22` fails on a missing key.
- `client/src/vendor/shared/contracts/brief.ts:159-165` old `PrBrief`, same file as the server copy before Plan 010; `client/src/lib/types.ts:35` re-export.
- INSIGHTS client 2026-11-21 (type-only imports from `@devdigest/shared`), 2026-12-03 (stub `fetch`, not `vi.mock` of api; `[repoId]` filters match nothing), 2026-11-30 (`@/app/...` imports).

## 5. Architecture fit
| Package | Folder | Layer | Change |
|---|---|---|---|
| client | `vendor/shared/contracts/brief.ts` | vendor | mirror |
| client | `lib/hooks/brief.ts` *new* | lib | GET / POST hooks |
| client | `OT/` + `_components/BriefSummary`, `RiskAreas`, `ReviewFocus` *new* | app | section, layout |

## 6. Contracts & data
- Mirror Plan 010 §6 into `client/src/vendor/shared/contracts/brief.ts` with Edit, byte-identical to the server file (§9 diff).
- `GET /pulls/:id/brief` -> `PrBriefRecord` | 404 `brief_not_generated`; `POST` (no body) -> `PrBriefRecord` | 409 `brief_model_unconfigured` | 502 / 429 / 500. Query key `["pr-brief", prId]`.

## 8. Tasks
#### T1 - Mirror and hooks
- **Surface:** client · **AC:** AC-36, AC-33, NFR-5
- **Owns:** `client/src/vendor/shared/contracts/brief.ts`, `client/src/lib/hooks/brief.ts` *new*
- **Depends on:** - (needs Plan 010 merged)
- **Skills:** zod, frontend-architecture, react-best-practices
- **INSIGHTS:** client 2026-11-21, 2026-11-26 (LOCAL_ERROR_TOAST); server 2026-12-03 (Edit, UTF-8)
- **Steps:** 1. Copy the server `contracts/brief.ts` changes (Plan 010 §6). 2. `usePrBrief(prId)`: GET, `enabled: !!prId`, `retry: false`. 3. `useGenerateBrief(prId)`: POST, `onSuccess` `setQueryData`, `meta: LOCAL_ERROR_TOAST` (the section shows errors).
- **Acceptance:** - [ ] copies identical - [ ] no POST outside the mutation
- **Verify:** `git diff --no-index server/src/vendor/shared/contracts/brief.ts client/src/vendor/shared/contracts/brief.ts`

#### T2 - Summary block
- **Surface:** client · **AC:** AC-35, AC-39, AC-40, AC-41, NFR-4, NFR-7, NFR-8
- **Owns:** `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/BriefSummary/` *new*, `client/messages/en/brief.json`
- **Depends on:** T1
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-12-03 (pass pre-formatted strings into placeholders)
- **Steps:** 1. Props: brief, `pending`, `onRegenerate`. 2. Summary as text; meta: `provider/model`, `formatKTokens(in)→formatKTokens(out)` (helpers: < 1 000 as is, else one decimal + "K", ".0" dropped: 8 200 -> "8.2K"), `formatCost(cost_usd)`. 3. Refresh button, `aria-label` "Regenerate brief", disabled while `pending`. 4. `stale` -> "Brief generated for an older commit {sha}" (`head_sha.slice(0, 7)`) next to it. 5. N = `dropped.risks + dropped.review_focus`; N > 0 -> "{n} item(s) removed: file not in this PR or its blast radius". 6. `_components/BriefInputs/`: missing inputs `input: reason`, specs used `path · tokens`, skipped `path: reason`. 7. Text only: no `dangerouslySetInnerHTML`, no Markdown.
- **Acceptance:** - [ ] every string from `brief.json` - [ ] {0, 0} -> no note
- **Verify:** `pnpm -C client exec vitest run BriefSummary --passWithNoTests`

#### T3 - Risk areas and Review focus
- **Surface:** client · **AC:** AC-37, AC-38, AC-45, NFR-4, NFR-7, NFR-8, U-6
- **Owns:** `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/RiskAreas/` *new*, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/ReviewFocus/` *new*, `client/messages/en/brief.json`
- **Depends on:** T1
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** -
- **Steps:** 1. RiskAreas: per risk one icon coloured by severity (high `var(--crit)`, medium `var(--warn)`, low `var(--text-muted)`), title, `file_refs` as text; none -> `noRisks`. 2. ReviewFocus: title "Review focus — read these first" + count; per item a `<button type="button">` reading `file:line — reason` (`file — reason` when line 0), stored order; none -> "No review focus items remain.". 3. Activate (click, Enter) -> ``router.push(`${usePathname()}?${sp}`)``, `sp` = a copy of `useSearchParams()` with `tab=diff`, `file`, `line` set: merged into the current params, others kept (as `setParam`, `client/src/app/repos/[repoId]/pulls/[number]/page.tsx:75-80`). 4. Text only.
- **Acceptance:** - [ ] button name holds file and line (not 0) - [ ] one push per activation
- **Verify:** `pnpm -C client exec vitest run RiskAreas ReviewFocus --passWithNoTests`

#### T4 - Overview layout and states
- **Surface:** client · **AC:** AC-32, AC-33, AC-34, AC-36, AC-42, AC-43, AC-44, NFR-7
- **Owns:** `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/OverviewTab.tsx`, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/styles.ts`, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/helpers.ts` *new*, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/BriefStatus/` *new*, `client/messages/en/brief.json`
- **Depends on:** T2, T3
- **Skills:** frontend-architecture, react-best-practices, next-best-practices
- **INSIGHTS:** client 2026-11-30 (error code strings must match the server)
- **Steps:** 1. `briefErrorKind(err)`: `brief_not_generated` -> none, `brief_model_unconfigured` -> unconfigured, else error. 2. `BriefStatus`: none -> "Generate brief" button; GET error -> message + Retry (`refetch`); POST 409 -> "The Risk Brief model has no API key" + link `/settings/models`; other POST error -> message (`error.message` as text) + Retry (same POST). 3. Layout: brief section first (status, or summary); then grid: left IntentCard + RiskAreas, right BlastRadiusCard; ReviewFocus full width; Description as today. No brief -> grid with the two cards. 4. Pending -> Skeletons in place of summary, Risk areas, Review focus; both buttons disabled; a shown brief stays on a POST error. 5. No POST on mount.
- **Acceptance:** - [ ] DOM order = AC-34, also with intent GET 404 - [ ] 409 shows no Retry
- **Verify:** `pnpm -C client exec vitest run OverviewTab`

## 9. Verification
- `pnpm -C client typecheck` · `pnpm -C client test`
- NFR-5: `git diff --no-index server/src/vendor/shared/contracts/brief.ts client/src/vendor/shared/contracts/brief.ts` prints nothing
- NFR-6 (Plan 010): `git diff --name-only main -- '*package.json' '*pnpm-lock.yaml' '*package-lock.json'` prints nothing
- manual (stack): `./scripts/dev.sh`, Plan 010 merged; Risk Brief = openai/gpt-4.1 by default: add an OpenAI key or set Settings -> Feature Models -> Risk Brief to openrouter `deepseek/deepseek-v4-flash`
- manual (stack): AC-32, AC-34 - browser: PR Overview -> "Generate brief" -> summary, Risk areas under Intent, Blast radius right, Review focus; screenshot vs hw-design-1-overview.png
- manual (stack): AC-36 - browser: reload -> brief shown, Network tab has GET only (video)
- manual (stack): AC-45 - browser: click a focus item -> URL `?tab=diff&file=...&line=...`, Back -> Overview

## 10. Handoff
- test-writer (client, colocated `*.test.tsx`; `strict-intl` provider; stub `fetch`; mock `next/navigation`; each item = its spec Verify):
  - **H1** AC-32 · unit; **H2** AC-33 · unit · one POST, skeletons, both buttons disabled; **H3** AC-34 · unit · DOM order with a brief, also when the intent GET answers 404 (same brief layout)
  - **H4** AC-35 · unit · "$0.014", "8.2K→1.3K", null -> "—"; **H5** AC-36 · unit · one GET, no POST
  - **H6** AC-37 · unit · three severities -> colours; empty -> text; **H7** AC-38 · unit · lines 12 and 0; empty -> text
  - **H8** AC-39 · unit; **H9** AC-40 · unit; **H10** AC-41 · unit · {1, 2} -> "3 item(s) removed: ..."; {0, 0} -> none
  - **H11** AC-42 · unit; **H12** AC-43 · unit · 502 keeps the brief, Retry -> second POST; **H13** AC-44 · unit · 500 -> Retry -> second GET
  - **H14** AC-45 · unit · push `?tab=diff&file=src%2Fconfig.ts&line=12`; an existing other param is kept
  - **H15** NFR-4 · unit · `<img src=x onerror=alert(1)>` and `**bold**` as text (U-6)
  - **H16** NFR-5 · unit `client/src/test/brief-contract.test.ts` *new* · one fixture parses with both copies (server copy by relative import), the shape walk of both `PrBriefRecord` equal; §9 diff
  - **H17** NFR-7 · unit · section renders under `strict-intl`; **H18** NFR-8 · unit · `getByRole('button', { name })` for items and "Regenerate brief"; Enter activates
- architecture-reviewer: placement (`OT/_components/`), no API call outside `lib/hooks`. security-reviewer: model text and paths as text (NFR-4). plan-verifier: spec, §2, §13.

## 11. Risks & mitigations
- Error codes are strings shared with Plan 010 `BRIEF_ERR`; H11-H13 pin them.
- Contract copies drift: §9 byte diff.

## 12. Decisions and recommendations
- **Decisions:**
  - 2026-12-04 - Q: split -> A: "3 плани (Recommended)": this plan = Overview (client)
  - 2026-12-04 - Q: mode -> A: "Змішаний (Recommended)": 011 single-agent -> T1...T4
  - 2026-12-04 - Q: focus navigation -> A: "router.push (Recommended)": Back returns to Overview, reload keeps file and line -> T3, H14
  - 2026-12-04 - Cross-model review: Qwen3.7-Plus — 3 major, 6 minor; 6 accepted, 3 rejected -> T3 (params merged), H3, H14
- **Back to spec-creator:** AC-41 shows "<N> item(s) removed: file not in this PR or its blast radius" for both counts, but AC-22 drops a Review focus item "whose file is not a changed file of the PR", blast-only files included, so the "or its blast radius" wording is off for such items. Planned as written; the wording is the author's call.

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-32 | T4 | H1 (unit) | f960fba |
| AC-33 | T1, T4 | H2 (unit) | f960fba |
| AC-34 | T4 | H3 (unit); manual (stack) screenshot | f960fba |
| AC-35 | T2 | H4 (unit) | f960fba |
| AC-36 | T1, T4 | H5 (unit); manual (stack) video | f960fba |
| AC-37 | T3 | H6 (unit) | f960fba |
| AC-38 | T3 | H7 (unit) | f960fba |
| AC-39 | T2 | H8 (unit) | f960fba |
| AC-40 | T2 | H9 (unit) | f960fba |
| AC-41 | T2 | H10 (unit) | f960fba |
| AC-42 | T4 | H11 (unit) | f960fba |
| AC-43 | T4 | H12 (unit) | f960fba |
| AC-44 | T4 | H13 (unit) | f960fba |
| AC-45 | T3 | H14 (unit) | f960fba |
| NFR-4 | T2, T3 | H15 (unit) | f960fba |
| NFR-5 | T1 | H16 (unit, check) | f960fba |
| NFR-7 | T2, T3, T4 | H17 (unit) | f960fba |
| NFR-8 | T2, T3 | H18 (unit) | f960fba |
| U-6 | T3 | H15 (via NFR-4) | f960fba |
