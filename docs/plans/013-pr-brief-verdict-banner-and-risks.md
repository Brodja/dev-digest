# Plan 013 - PR Brief, P2: verdict banner, risk expansion, risk file links (client)
Status: approved · Date: 2026-12-05 · Mode: single-agent · Branch: hw/l05-pr-brief
Spec: SPEC-2026-12-04-pr-brief · Path: [specs/2026-12-04-pr-brief.md](../../specs/2026-12-04-pr-brief.md) · Spec status at planning: approved (2026-12-04)

## 1. Goal
With a review, the brief's top block becomes the latest review's verdict banner (verdict, counts, score) holding the brief summary, refresh and details; with none it stays the P1 block. Risks expand to their explanation; a risk file opens Files changed at that file.

## 2. Acceptance criteria (from the spec)
- **AC-51** review exists -> verdict banner on top, brief summary or Generate in it; **AC-52** no review -> AC-34 summary block, no verdict, no score
- **AC-53** risk toggle shows / hides its explanation; **AC-54** risk file ref -> `tab=diff&file=<path>`, no `line`
- **NFR-4** (P2 part: banner summary, explanation, refs) plain text; **NFR-7** (P2 part) strings from message files; **NFR-8** (risk file refs, "Regenerate brief" in the banner); **U-6** (rendering) -> NFR-4

## 3. Out of scope
Spec Non-goals. AC-1...AC-50 are done: **Plan 010** (7445a98) AC-1...AC-9, AC-11, AC-12, AC-18...AC-28, AC-30, AC-31, NFR-1, NFR-6, C-1...C-8, U-1, U-4, U-5, U-6 (server); **Plan 011** (f960fba) AC-32...AC-45, NFR-4, NFR-5, NFR-7, NFR-8 (P1 parts); **Plan 012** (bcc9e62) AC-10, AC-13...AC-17, AC-29, AC-46...AC-50, NFR-2, NFR-3, U-2, U-3, U-7. No contract, server or Files changed change here (C-2 `explanation` is only read; AC-54 reuses AC-46 / AC-49).

## 4. Context
`O/` = `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/`, `R/` = `client/src/app/repos/[repoId]/pulls/[number]/_components/`.
- `client/src/lib/hooks/reviews.ts:52-58` `usePrReviews`, key `["reviews", prId]`, also used by `client/src/app/repos/[repoId]/pulls/[number]/page.tsx:41` and `R/DiffTab/DiffTab.tsx:47` -> no extra request. Order newest first: `server/src/modules/reviews/repository/review.repo.ts:57-66`.
- Latest review = first `kind === "review"` row, as the brief server (`server/src/modules/brief/helpers.ts:76`). Verdict, score always written (`server/src/modules/reviews/run-executor.ts:310-313`, `reviewer-core/src/review/reduce.ts:46-54`), nullable in `server/src/vendor/shared/contracts/review-api.ts:39-41`.
- `R/ReviewRunAccordion/ReviewRunAccordion.tsx:61,152`: findings = `findings.length`, blockers = `CRITICAL` and no `dismissed_at`.
- `R/VerdictBanner/VerdictBanner.tsx:12-57`: blockers text only when > 0 (`:40`), score ring hidden when null (`:50`), labels `prReview.verdict.*` (`client/messages/en/prReview.json:21-27`).
- `O/OverviewTab.tsx:40-60` top block: BriefSummary (record) or Card + BriefStatus (`loading={!prId || brief.isLoading}`); generate failure under it (`:44-46`).
- `O/_components/BriefSummary/BriefSummary.tsx:24-40` stale badge + refresh (`aria-label` "Regenerate brief"); `:48-73` skeleton, or summary, meta, dropped note, BriefInputs.
- `O/_components/RiskAreas/RiskAreas.tsx:33-56` explanation always shown, refs are `<span>`; `O/_components/ReviewFocus/helpers.ts:7-13` `focusHref` merges params; `R/DiffTab/helpers.ts:48-57` `parseFocus`: file only -> `line: null`, unknown file -> notice.
- Seed PR #482: review `request_changes`, score 61 (`server/src/db/seed.ts:137-147`).
- INSIGHTS client: 2026-11-21 (type-only `@devdigest/shared`), 2026-11-30 (`@/app/...`), 2026-12-03 (stub `fetch`; filter vitest by name), 2026-12-05 (Enter on a native button; a namespace loads on `useTranslations`: VerdictBanner needs `prReview` messages).

## 5. Architecture fit
| Package | Folder | Layer | Change |
|---|---|---|---|
| client | `R/VerdictBanner/` | app (route `_components`, now 2 importers in the route) | optional slots |
| client | `O/`, `O/_components/BriefSummary/` + `_components/BriefDetails/` *new* | app | banner variant |
| client | `O/_components/RiskAreas/` + `_components/RiskItem/` *new*, `helpers.ts` *new* | app | toggle, file links |

## 6. Contracts & data
No contract, API, schema or message key change. Client-only shapes:
```ts
// O/helpers.ts
export interface LatestVerdict { verdict: Verdict; score: number | null; findingsCount: number; blockers: number }
export function latestVerdict(reviews: readonly ReviewRecord[] | undefined): LatestVerdict | null
// R/VerdictBanner: new optional props
actions?: ReactNode; children?: ReactNode; showZeroBlockers?: boolean
// O/_components/RiskAreas/helpers.ts
export function riskFileHref(pathname: string, current: { toString(): string }, file: string): string
```

## 8. Tasks
#### T1 - Verdict banner on top of the brief
- **Surface:** client · **AC:** AC-51, AC-52, NFR-4, NFR-7, NFR-8, U-6
- **Owns:** `client/src/app/repos/[repoId]/pulls/[number]/_components/VerdictBanner/VerdictBanner.tsx`, `client/src/app/repos/[repoId]/pulls/[number]/_components/VerdictBanner/styles.ts`, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/OverviewTab.tsx`, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/helpers.ts`, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/BriefSummary/BriefSummary.tsx`, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/BriefSummary/styles.ts`, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/BriefSummary/_components/BriefDetails/` *new*
- **Depends on:** -
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-11-21, 2026-11-30, 2026-12-05 (namespace on call)
- **Steps:** 1. VerdictBanner: optional `actions` (end of the title row), `children` (under the summary, in `s.main`), `showZeroBlockers` (blockers text also at 0); without them today's output. 2. `latestVerdict`: first row with `kind === "review"`; none, or its `verdict` null -> null; else verdict, score, `findings.length`, blockers = `severity === "CRITICAL" && !dismissed_at`. 3. `BriefDetails` *new*: the meta row (provider/model, tokens, cost), dropped note and BriefInputs, moved out of BriefSummary; both variants render it. 4. BriefSummary optional `verdict?: LatestVerdict | null`: null -> today's Card; set -> `VerdictBanner` with `showZeroBlockers`, `summary={pending ? null : brief.summary}`, `actions` = today's stale badge + refresh, children = skeleton (pending) or BriefDetails. 5. OverviewTab: `reviews = usePrReviews(prId)`, `latestVerdict(reviews.data)` (failed GET -> null). Top block: `!prId || brief.isLoading || reviews.isLoading` -> today's Card with BriefStatus loading; verdict + record -> BriefSummary with `verdict`; verdict, no record -> VerdictBanner (`summary={null}`, `showZeroBlockers`) with BriefStatus as children; no verdict -> today's P1 block. Generate failure stays under it; no text for a failed reviews GET. 6. Text only; import `@/app/repos/[repoId]/pulls/[number]/_components/VerdictBanner`.
- **Acceptance:** - [ ] `VerdictBanner.test.tsx`, `BriefSummary.test.tsx`, `OverviewTab.test.tsx` green without edits - [ ] no string literal in new JSX
- **Verify:** `pnpm -C client exec vitest run VerdictBanner BriefSummary OverviewTab`

#### T2 - Risk explanation toggle and file links
- **Surface:** client · **AC:** AC-53, AC-54, NFR-4, NFR-7, NFR-8, U-6
- **Owns:** `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/RiskAreas/RiskAreas.tsx`, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/RiskAreas/styles.ts`, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/RiskAreas/helpers.ts` *new*, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/RiskAreas/_components/RiskItem/` *new*, `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/RiskAreas/RiskAreas.test.tsx`
- **Depends on:** - (runs after T1, single-agent)
- **Skills:** frontend-architecture, react-best-practices, next-best-practices, security
- **INSIGHTS:** client 2026-11-21, 2026-12-05 (Enter on a native button)
- **Steps:** 1. `riskFileHref`: copy of the current params, `tab=diff`, `file=<path>`, `line` deleted (one left by a focus click must not carry over), other params kept. 2. RiskItem *new* (`risk`, `onOpenFile`): own `open` state, false at first; severity icon as today; the title inside `<button type="button" aria-expanded aria-controls>` with a chevron (`aria-hidden`); the explanation `<p id>` rendered only while open; each `file_refs` path a `<button type="button">` whose text is the path -> `onOpenFile(path)`. 3. RiskAreas: `useRouter`, `usePathname`, `useSearchParams`; `onOpenFile` = `router.push(riskFileHref(...))`; list of RiskItem; empty and pending states unchanged. 4. `RiskAreas.test.tsx`: add the `next/navigation` mock of `ReviewFocus.test.tsx:10-14` (`useRouter` throws with no app router) and, in the NFR-4 case, click the toggle before asserting the explanation (AC-53 hides it until expanded); nothing else. 5. Text only; Enter from the native button (no keydown handler).
- **Acceptance:** - [ ] `RiskAreas.test.tsx` green after step 4 - [ ] still one `img` per risk (AC-37 test)
- **Verify:** `pnpm -C client exec vitest run RiskAreas`

## 9. Verification
- `pnpm -C client typecheck` · `pnpm -C client test`
- NFR-6 (Plan 010): `git diff --name-only main -- '*package.json' '*pnpm-lock.yaml' '*package-lock.json'` prints nothing
- Baseline: OLD Windows unit failures (`checks.mjs baseline`).
- manual (stack): `./scripts/dev.sh`; seed PR #482 (`acme/payments-api`, review `request_changes`, 61); Risk Brief model as in Plan 011 §9
- manual (stack): AC-51 - browser: PR #482 Overview, no brief -> verdict, 61, "Generate brief"; generate -> banner with counts, summary, refresh, model/tokens/cost; screenshot vs hw-criteria-1.png
- manual (stack): AC-52 - browser: a PR with no review -> P1 summary block, no verdict, no score
- manual (stack): AC-53, AC-54 - browser: expand a risk, click its file -> Files changed, file open, URL without `line`; a blast-only file -> "File not in this PR's diff"

## 10. Handoff
- test-writer (client, colocated; `strict-intl` with `brief` + `prReview`; stub `fetch` incl. `GET /pulls/p1/reviews`; mock `next/navigation`; each item = its spec Verify):
  - **H1** AC-51 · unit (`OverviewTab.test.tsx`) · review `request_changes`, 61, 3 findings (1 undismissed CRITICAL) + a brief -> "Request changes", "3 findings · 1 blockers", 61, the brief summary, "Regenerate brief", model/tokens/cost, stale and dropped notes and inputs lists inside the banner; 0 blockers -> "· 0 blockers"; newest review wins; no brief -> verdict, 61, "Generate brief"
  - **H2** AC-52 · unit · reviews `[]` -> no verdict label, no "PR SCORE"; reviews GET 500 -> same block, no extra error text; reviews pending -> "Loading the brief"
  - **H3** AC-53 · unit (`RiskAreas.test.tsx`) · collapsed at first; toggle -> explanation visible, `aria-expanded` true; again -> hidden
  - **H4** AC-54 · unit · ref click -> push `?tab=diff&file=src%2Fserver.ts`, no `line` even from `?line=12`, other params kept; DiffTab with a blast-only `file`, no `line` -> AC-49 notice
  - **H5** NFR-4 · unit · `<img src=x onerror=alert(1)>` and `**bold**` in the banner summary, an expanded explanation and a ref path render as text (U-6)
  - **H6** NFR-7 · unit · banner and RiskAreas render under `strict-intl`
  - **H7** NFR-8 · unit · `getByRole('button', { name: 'src/server.ts' })` per ref; toggle by the risk title; "Regenerate brief" in the banner; Enter per INSIGHTS 2026-12-05
- architecture-reviewer: VerdictBanner stays in the route's `_components/`; no API call outside `lib/hooks`. security-reviewer: model text and paths as text (NFR-4). plan-verifier: spec, §2, §13.

## 11. Risks & mitigations
- The VerdictBanner change leaks into the Agent runs tab: props optional, default output unchanged; `VerdictBanner.test.tsx` pins it.
- `useRouter` in RiskAreas breaks its tests: T2 step 4.
- Top block jumps while reviews load: skeleton (Decision 4).

## 12. Decisions and recommendations
- **Decisions:**
  - 2026-12-05 - Q: mode -> A: "Single-agent (Recommended)": one implementer, T1 then T2
  - 2026-12-05 - Q: AC-39 / AC-41 when a review exists -> A: "У банер (Recommended)": inside the banner under the summary, one BriefDetails block for both variants -> T1, H1
  - 2026-12-05 - Q: zero blockers -> A: "Завжди обидва (Recommended)": the brief banner always shows both counts, "· 0 blockers" too, via `showZeroBlockers`; Agent runs tab unchanged -> T1, H1
  - 2026-12-05 - Q: reviews GET loading / failed -> A: "Скелетон, при помилці AC-52 (Recommended)": brief loading skeleton while loading; on error the AC-52 block, no extra text -> T1, H2
  - 2026-12-05 - Q: cross-model review of 013? -> A: user approved 013 without one: P3 client cosmetics only, 4 ACs; the Qwen3.7-Plus review already covered 010-012 (34c2463)
  - Planner: reuse `VerdictBanner` (named in the spec's Problem; its `prReview` labels are not new strings, NFR-7); `usePrReviews` (shared key); latest = newest `kind='review'` row; counts as on Agent runs; no new message key (toggle name = risk title, ref name = path) -> T1, T2
- **Back to spec-creator:** AC-51 ("verdict banner of the PR's latest review (verdict, findings and blocker counts, PR score)") does not say what to show when that review's `verdict` or `score` is null (allowed by `review-api.ts:39-41`, never written by the executor). The plan shows the AC-52 block for a null verdict and hides the score ring for a null score (VerdictBanner `:50`); unreachable today, the author's call.

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-51 | T1 | H1 (unit); manual (stack) screenshot | b050266 |
| AC-52 | T1 | H2 (unit); manual (stack) | b050266 |
| AC-53 | T2 | H3 (unit); manual (stack) | b050266 |
| AC-54 | T2 | H4 (unit); manual (stack) | b050266 |
| NFR-4 | T1, T2 | H5 (unit) | b050266 |
| NFR-7 | T1, T2 | H6 (unit) | b050266 |
| NFR-8 | T1, T2 | H7 (unit) | b050266 |
| U-6 | T1, T2 | H5 (via NFR-4) | b050266 |
