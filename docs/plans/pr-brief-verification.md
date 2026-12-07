# PR Brief — verification report (Plans 010–013)

Spec: SPEC-2026-12-04-pr-brief · [specs/2026-12-04-pr-brief.md](../../specs/2026-12-04-pr-brief.md) · Branch: `hw/l05-pr-brief` · Date: 2026-12-05

Sources: the final plan-verifier rows of each `/run-plan` run (`.run-plan/NNN/summary.md`, git-ignored, so this file
keeps them), the §13 matrices of the four plans, and the user's report of the manual (stack) checks (2026-12-05).
Statuses are the verifier's; the test paths were checked to exist at `7c5a359`. Nothing here was re-run for this report.

Path shorthands: server tests are in `server/test/`; `PR/` = `client/src/app/repos/[repoId]/pulls/[number]/_components/`,
`OV/` = `PR/OverviewTab/`, `FileCard/` = `client/src/components/diff-viewer/FileCard/`. H numbers restart in every plan,
so they are written `010/H1`.

## Result

| Plan | Scope | Feat commit | plan-verifier (final) | Fix rounds | Open findings at end of run | Manual (stack) | Final |
|------|-------|-------------|-----------------------|------------|-----------------------------|----------------|-------|
| [010](010-pr-brief-api.md) | P1a — Brief API (server) | `7445a98` | PASS 84 · PARTIAL 0 · MISSING 0 · MANUAL 0 | 1 / 2 | 0 | AC-1, AC-2, AC-6, AC-7 pending → closed by the user | PASS |
| [011](011-pr-brief-overview.md) | P1b — brief on the Overview tab (client) | `f960fba` | PASS 47 · PARTIAL 0 · MISSING 0 · MANUAL 2 | 1 / 2 | 1 (A1 WARNING) → closed in `000ebd0` | AC-32, AC-34, AC-36, AC-45 → passed live | PASS |
| [012](012-pr-brief-input-and-deep-link.md) | P1c — full input under the budget (server) + deep link (client) | `bcc9e62` | PASS 47 · PARTIAL 0 · MISSING 0 · MANUAL 0 | 1 / 2 | 0 | AC-13 (PR #14), AC-14 / NFR-2 / NFR-3 (PR #3), AC-47, AC-49, AC-50 → passed | PASS |
| [013](013-pr-brief-verdict-banner-and-risks.md) | P2 — verdict banner, risk expand, risk file links (client) | `b050266` | PASS 17 · PARTIAL 4 (= MANUAL) · MISSING 0 | 0 / 2 | 0 | AC-51…AC-54 → passed live | PASS |

- **AC-1…AC-54: 54 / 54 PASS.** No run ended with a MISSING row; every PARTIAL / MANUAL row was a §9 manual (stack)
  check, and all of them are closed by the user's report.
- The verifier's PASS counts include task rows and H items, not only spec IDs (010: 38 spec IDs + 12 task rows + 34 H items).
- Fix rounds: 3 used of 8 allowed (one each in 010, 011, 012). Run 011 ended `INCOMPLETE` only because of the open
  finding A1, which the cleanup commit `000ebd0` closed.

## Plan 010 — Brief API (server)

- **Verifier:** PASS 84 · PARTIAL 0 · MISSING 0 · MANUAL 0. It judged the 38 spec IDs the plan covers (24 AC · NFR-1,
  NFR-6 · C-1…C-8 · U-1, U-4, U-5, U-6); the rest were deferred by plan §3 to 011, 012 and P2 (no plan gap found).
- **Fix round 1 (of 2):** one cause in `server/src/modules/brief/service.ts` — the OpenAI and Anthropic adapters'
  `ExternalServiceError` passed through as `external_service_error` instead of 502 `brief_bad_output`, and
  `details.raw` (the model's raw answer) reached the HTTP response. Fix: the `/failed schema validation/` match runs
  first, other `AppError`s are rebuilt without `details`. AC-20 and U-6 went PARTIAL → PASS; closed A1, V:AC-20,
  V:U-6, V:H14, B1, N1, N2. Delta: 165 passed / 0 failed, architecture-reviewer CLEAN, plan-verifier PASS 84.
- **Checks (final §9):** server typecheck 0 errors · vitest 68 files · 790 passed · 9 failed (all OLD) · 5 skipped ·
  depcruise 0 errors / 20 warnings (≤ 20 allowed) · NFR-6: no migration, `package.json` or lockfile diff against `main`.
- **Manual (stack):** pending at the end of the run — AC-1 / AC-6 (`POST` then `GET` → same body and `generated_at`),
  AC-2 / AC-7 (`GET` on a new PR → 404 `brief_not_generated`; after a new commit → `stale: true`). Closed by the
  user's report that all manual checks passed; these four were not named one by one. The live Overview checks
  (AC-32 no brief, AC-36 reload with `GET` only, AC-40 stale label) run through the same endpoints.

## Plan 011 — the brief on the Overview tab (client)

- **Verifier:** PASS 47 · PARTIAL 0 · MISSING 0 · MANUAL 2 (AC-34, AC-36). Owns AC-32…AC-45, NFR-4, NFR-5, NFR-7,
  NFR-8, U-6 and the client mirror of C-1…C-7.
- **Fix round 1 (of 2):** A2 — the `BriefFailure` type moved into `OV/helpers.ts`, `BriefStatus/helpers.ts` deleted
  (architecture delta: A2 gone, no cycle); H18 — Enter covered with `fireEvent.keyDown` (no `user-event`, no
  `package.json` change). Round 2 not needed.
- **After the run:** A1 (WARNING, `MODELS_SETTINGS_HREF` duplicated in `BriefStatus` and `IntentCard`, outside the
  plan's Owns) closed in `000ebd0` — one constant in `OV/constants.ts`, used by both.
- **Checks (final §9):** client typecheck 0 errors · vitest 72 files · 422 passed · 0 failed (baseline 64 files ·
  373 passed) · NFR-5: `git diff --no-index` of the two `contracts/brief.ts` copies empty · NFR-6 empty.
- **Manual (stack), passed live (user):** AC-32 / AC-34 — Generate brief → summary, Risk areas under Intent, Blast
  radius on the right, Review focus, against `hw-design-1-overview.png`; AC-36 — reload shows the brief with `GET`
  only; AC-45 — a focus click opens `?tab=diff&file=…&line=…`, Back returns to Overview. Enter on a focus item in a
  real browser is checked live only (jsdom cannot show the Enter → click conversion).

## Plan 012 — full input under the budget (server) + Files changed deep link (client)

- **Verifier:** PASS 47 · PARTIAL 0 · MISSING 0 · MANUAL 0. Owns AC-10, AC-13…AC-17, the rest of AC-18 / AC-19,
  AC-29, AC-46…AC-50, NFR-2, NFR-3, NFR-7, U-2, U-3, U-7. Two implementers in parallel (A server, B client).
- **Fix round 1 (of 2):** A1 (WARNING) — `BriefService.readSpecs` copied the "documents of the enabled agents" rule;
  replaced by one resolver, `ContextService.pathsOfEnabledAgents` (`context/service.ts`). Delta: architecture-reviewer
  CLEAN, plan-verifier PASS 29 of 29 re-judged rows.
- **After the run (`000ebd0`):** `byAgent` / `uniquePaths` (dead since the fix) removed from `brief/helpers.ts`; their
  AC-14 tests moved to `context-service.test.ts` and now exercise `pathsOfEnabledAgents`, plus the no-agent case;
  plan §4 / §6 name the resolver.
- **Checks (final §9):** server typecheck 0 errors · vitest 70 files · 859 passed · 9 failed (all OLD) · 5 skipped ·
  client typecheck 0 errors · vitest 76 files · 447 passed · 0 failed · depcruise 0 errors / 20 warnings · NFR-6 empty.
- **Manual (stack), passed (user):** AC-13 on PR #14 — the linked issue from the first `#N` of the description;
  PR #3 — `specs_used` lists both documents (AC-14), `brief.prompt` total 6 213 ≤ 8 000 (NFR-2), one `brief.prompt`
  and one `brief.generated`, attempts 1 (NFR-3); AC-47 — a click on `routes.ts:153` opens the file, scrolls to the
  line and highlights it for 2 s; AC-49 — `?file=<foreign path>` shows "File not in this PR's diff"; AC-50 —
  `line=abc` acts as no line.

## Plan 013 — P2: verdict banner, risk expansion, risk file links (client)

- **Verifier:** PASS 17 (NFR-4, NFR-7, NFR-8, U-6, T1, T1.1, T1.2, T2, T2.1, T2.2, H1–H7) · PARTIAL 4 · MISSING 0.
  The 4 PARTIAL rows are AC-51…AC-54; the only gap of each was its §9 manual check, so the run counted them MANUAL.
- **Fix rounds:** 0 / 2 — architecture-reviewer CLEAN (CRITICAL 0 · WARNING 0), no open findings.
- **Checks (final §9):** client typecheck 0 errors · vitest 82 files · 500 passed · 0 failed (baseline 76 files ·
  447 passed) · NFR-6 empty · depcruise not run (backend unchanged).
- **Manual (stack), passed live (user):** AC-51 — seed PR #482 with no brief: verdict, score 61 and "Generate brief";
  after generation the banner with the counts, the summary, refresh, model / tokens / cost, against `hw-criteria-1.png`;
  AC-52 — a PR with no review shows the P1 summary block with no verdict and no score; AC-53 — a risk expands and
  collapses; AC-54 — a risk's file opens Files changed without `line`, a blast-only file shows "File not in this PR's
  diff".

## Manual checks closed by the user (2026-12-05)

| Check | IDs | Plan | Where | Result |
|-------|-----|------|-------|--------|
| `POST` then `GET` → same body and `generated_at`; `GET` on a new PR → 404; `stale: true` after a new commit | AC-1, AC-6, AC-2, AC-7 | 010 | dev stack, curl | passed — covered by "all manual checks passed", not named one by one |
| Linked issue from the first `#N` | AC-13 | 012 | PR #14 | passed |
| Documents, budget, log records | AC-14, NFR-2, NFR-3 | 012 | PR #3, API log | passed — both documents used, 6 213 ≤ 8 000 tokens, one `brief.generated` |
| Overview with the brief: layout, reload, errors, focus click | AC-32…AC-45 | 011 | browser | passed live |
| Files changed deep link | AC-46…AC-50 | 012 | browser | passed live; AC-47 highlight 2 s on `routes.ts:153` |
| Verdict banner, no-review fallback, risk expand, risk file links | AC-51…AC-54 | 013 | browser, PR #482 | passed live |

## Traceability: AC-1…AC-54 → plan → test → commit

Verifier = the plan-verifier's status at the end of the run; Manual = the user's check, where the plan had one.

| AC | Plan | Tasks | Tests (H item) | Verifier | Manual | Commit |
|----|------|-------|----------------|----------|--------|--------|
| AC-1 | 010 | T4, T5 | `brief.it.test.ts` (010/H1) | PASS | ✓ (user) | `7445a98` |
| AC-2 | 010 | T4, T5 | `brief.it.test.ts` (010/H2) | PASS | ✓ (user) | `7445a98` |
| AC-3 | 010 | T4, T5 | `brief.it.test.ts` (010/H3) | PASS | — | `7445a98` |
| AC-4 | 010 | T4 | `brief.it.test.ts` (010/H4) | PASS | — | `7445a98` |
| AC-5 | 010 | T4 | `brief.it.test.ts` (010/H5) | PASS | — | `7445a98` |
| AC-6 | 010 | T4 | `brief.it.test.ts` (010/H6) | PASS | ✓ (user) | `7445a98` |
| AC-7 | 010 | T4 | `brief.it.test.ts` (010/H7) | PASS | ✓ (user) | `7445a98` |
| AC-8 | 010 | T4 | `brief.it.test.ts` (010/H8) | PASS | — | `7445a98` |
| AC-9 | 010 | T5 | `brief.it.test.ts` (010/H9) | PASS | — | `7445a98` |
| AC-10 | 012 | T1, T2 | `brief-input.it.test.ts` (012/H1) | PASS | — | `bcc9e62` |
| AC-11 | 010 | T2, T3 | `brief-helpers.test.ts` (010/H10) | PASS | — | `7445a98` |
| AC-12 | 010 | T3, T4 | `brief.it.test.ts` (010/H11) | PASS | — | `7445a98` |
| AC-13 | 012 | T1 | `brief-input.it.test.ts` (012/H2); `#N` helper in `brief-budget.test.ts` | PASS | ✓ PR #14 | `bcc9e62` |
| AC-14 | 012 | T1 | `brief-input.it.test.ts` (012/H3); list order in `context-service.test.ts` (`pathsOfEnabledAgents`, since `000ebd0`) | PASS (fix round 1, A1) | ✓ PR #3 | `bcc9e62`, `000ebd0` |
| AC-15 | 012 | T1 | `brief-input.it.test.ts` (012/H4) — missing / too_large / unreadable / no clone on a real clone | PASS | — | `bcc9e62` |
| AC-16 | 012 | T2 | `brief-budget.test.ts` (012/H5) | PASS | — | `bcc9e62` |
| AC-17 | 012 | T2 | `brief-budget.test.ts` (012/H6) | PASS | — | `bcc9e62` |
| AC-18 | 010 + 012 | 010: T2, T3 · 012: T1, T2 | `brief-helpers.test.ts`, `brief.it.test.ts` (010/H12); `brief-budget.test.ts`, `brief-input.it.test.ts` (012/H7) | PASS | — | `7445a98`, `bcc9e62` |
| AC-19 | 010 + 012 | 010: T3 · 012: T1, T2 | `brief-helpers.test.ts` (010/H13); `brief-budget.test.ts` (012/H8) | PASS | — | `7445a98`, `bcc9e62` |
| AC-20 | 010 | T4 | `brief.it.test.ts` (010/H14) | PASS (PARTIAL → fixed in round 1) | — | `7445a98` |
| AC-21 | 010 | T2 | `brief-helpers.test.ts` (010/H15) | PASS | — | `7445a98` |
| AC-22 | 010 | T2 | `brief-helpers.test.ts` (010/H16) | PASS | — | `7445a98` |
| AC-23 | 010 | T2 | `brief-helpers.test.ts` (010/H17) | PASS | — | `7445a98` |
| AC-24 | 010 | T2 | `brief-helpers.test.ts` (010/H18) | PASS | — | `7445a98` |
| AC-25 | 010 | T2 | `brief-helpers.test.ts` (010/H19) | PASS | — | `7445a98` |
| AC-26 | 010 | T2 | `brief-helpers.test.ts` (010/H20) | PASS | — | `7445a98` |
| AC-27 | 010 | T4 | `brief.it.test.ts` (010/H21) | PASS | — | `7445a98` |
| AC-28 | 010 | T4 | `brief.it.test.ts` (010/H22) | PASS | — | `7445a98` |
| AC-29 | 012 | T1 | `brief-input.it.test.ts` (012/H9) | PASS | — | `bcc9e62` |
| AC-30 | 010 | T4 | `brief.it.test.ts` (010/H23) | PASS | — | `7445a98` |
| AC-31 | 010 | T4 | `brief.it.test.ts` (010/H24) | PASS | — | `7445a98` |
| AC-32 | 011 | T4 | `OV/OverviewTab.test.tsx`, `OV/helpers.test.ts` (011/H1) | PASS | ✓ live | `f960fba` |
| AC-33 | 011 | T1, T4 | `OV/OverviewTab.test.tsx` (011/H2) | PASS | ✓ live | `f960fba` |
| AC-34 | 011 | T4 | `OV/OverviewTab.test.tsx` — DOM order, intent 200 / 404 / 500 (011/H3) | MANUAL → PASS | ✓ live, vs `hw-design-1-overview.png` | `f960fba` |
| AC-35 | 011 | T2 | `OV/_components/BriefSummary/BriefSummary.test.tsx`, `…/BriefSummary/helpers.test.ts` (011/H4) | PASS | ✓ live | `f960fba` |
| AC-36 | 011 | T1, T4 | `OV/OverviewTab.test.tsx` — one `GET`, no `POST` (011/H5) | MANUAL → PASS | ✓ live, reload → `GET` only | `f960fba` |
| AC-37 | 011 | T3 | `OV/_components/RiskAreas/RiskAreas.test.tsx` (011/H6) | PASS | ✓ live | `f960fba` |
| AC-38 | 011 | T3 | `OV/_components/ReviewFocus/ReviewFocus.test.tsx`, `OV/OverviewTab.test.tsx` (011/H7) | PASS | ✓ live | `f960fba` |
| AC-39 | 011 | T2 | `BriefSummary.test.tsx` (011/H8) | PASS | ✓ live | `f960fba` |
| AC-40 | 011 | T2 | `BriefSummary.test.tsx` (011/H9) | PASS | ✓ live | `f960fba` |
| AC-41 | 011 | T2 | `BriefSummary.test.tsx`, `BriefSummary/helpers.test.ts` (011/H10) | PASS | ✓ live | `f960fba` |
| AC-42 | 011 | T4 | `OV/OverviewTab.test.tsx`, `OV/helpers.test.ts` — 409 → Settings link, no Retry (011/H11) | PASS | ✓ live | `f960fba`, `000ebd0` (shared href) |
| AC-43 | 011 | T4 | `OV/OverviewTab.test.tsx` — 502 keeps the brief, Retry → second `POST` (011/H12) | PASS | ✓ live | `f960fba` |
| AC-44 | 011 | T4 | `OV/OverviewTab.test.tsx` — 500 → Retry → second `GET` (011/H13) | PASS | ✓ live | `f960fba` |
| AC-45 | 011 | T3 | `ReviewFocus.test.tsx`, `ReviewFocus/helpers.test.ts` (011/H14) | PASS | ✓ live, Back → Overview | `f960fba` |
| AC-46 | 012 | T3, T4 | `FileCard/FileCard.focus.test.tsx`, `PR/DiffTab/DiffTab.focus.test.tsx`, `PR/DiffTab/_components/RoleGroup/RoleGroup.focus.test.tsx` (012/H12) | PASS | ✓ live | `bcc9e62` |
| AC-47 | 012 | T3 | `FileCard/FileCard.focus.test.tsx` — 1999 / 2000 ms boundary (012/H13) | PASS | ✓ live, 2 s highlight on `routes.ts:153` | `bcc9e62` |
| AC-48 | 012 | T3 | `FileCard.focus.test.tsx`, `DiffTab.focus.test.tsx` (012/H14) | PASS | ✓ live | `bcc9e62` |
| AC-49 | 012 | T4 | `DiffTab.focus.test.tsx`, `PR/DiffTab/helpers.focus.test.ts` (012/H15) | PASS | ✓ live | `bcc9e62` |
| AC-50 | 012 | T4 | `DiffTab.focus.test.tsx`, `helpers.focus.test.ts` — `line=0` → 0 (012/H16) | PASS | ✓ live, `line=abc` ignored | `bcc9e62` |
| AC-51 | 013 | T1 | `OV/OverviewTab.verdict.test.tsx`, `OV/_components/BriefSummary/BriefSummary.verdict.test.tsx`, `OV/helpers.verdict.test.ts`, `PR/VerdictBanner/VerdictBanner.brief.test.tsx` (013/H1) | MANUAL → PASS | ✓ live, PR #482 vs `hw-criteria-1.png` | `b050266` |
| AC-52 | 013 | T1 | `OV/OverviewTab.verdict.test.tsx` — empty list / 500 / network error / loading; `OV/helpers.verdict.test.ts` (013/H2) | MANUAL → PASS | ✓ live, PR with no review | `b050266` |
| AC-53 | 013 | T2 | `OV/_components/RiskAreas/RiskAreas.test.tsx` — toggle, `aria-expanded` (013/H3) | MANUAL → PASS | ✓ live | `b050266` |
| AC-54 | 013 | T2 | `RiskAreas.test.tsx`, `OV/_components/RiskAreas/helpers.test.ts`, `PR/DiffTab/DiffTab.riskLink.test.tsx` (013/H4) | MANUAL → PASS | ✓ live, blast-only file → notice | `b050266` |

### Other spec IDs (NFR, C, U)

| ID | Plan | Tests / checks | Verifier | Commit |
|----|------|----------------|----------|--------|
| NFR-1 | 010 | `brief.it.test.ts` (010/H25) — stub call counts for `POST` 1, `GET` 0 | PASS | `7445a98` |
| NFR-2 | 012 | `brief-budget.test.ts`, `brief-input.it.test.ts` (012/H10); live PR #3: 6 213 ≤ 8 000 | PASS | `bcc9e62` |
| NFR-3 | 012 | `brief-input.it.test.ts` (012/H11); live PR #3: one `brief.prompt`, one `brief.generated` | PASS | `bcc9e62` |
| NFR-4 | 011, 013 | 011/H15 — literal `<img onerror>` and `**bold**` in 4 test files; 013/H5 — `RiskAreas.test.tsx`, `OverviewTab.verdict.test.tsx` | PASS | `f960fba`, `b050266` |
| NFR-5 | 011 | `client/src/test/brief-contract.test.ts` (011/H16); §9 diff of the two contract copies empty | PASS | `f960fba` |
| NFR-6 | 010 (re-checked in 011, 012, 013) | 010/H26 — `git diff --name-only main` on migrations, `package.json`, lockfiles prints nothing | PASS | all four |
| NFR-7 | 011, 012, 013 | 011/H17 (`StrictIntl`); 012/H17 (`FileCard.focus`, `DiffTab.focus`); 013/H6 (`client/src/test/sentinel-intl.ts`) | PASS | `f960fba`, `bcc9e62`, `b050266` |
| NFR-8 | 011, 013 | 011/H18 — focus items, Enter via `fireEvent.keyDown`; 013/H7 — risk file refs and toggles are native buttons | PASS | `f960fba`, `b050266` |
| C-1…C-7 | 010 (server), 011 (client copy) | `brief.it.test.ts`, `brief-contracts.test.ts` (010/H27–H33); `client/src/test/brief-contract.test.ts` (011/H16) | PASS | `7445a98`, `f960fba` |
| C-8 | 010 | `brief.it.test.ts` (010/H34) | PASS | `7445a98` |
| U-1, U-4, U-5 | 010 | via AC-19 — `brief-helpers.test.ts` (010/H13) | PASS | `7445a98` |
| U-2, U-3 | 012 | via AC-19 — `brief-budget.test.ts` (012/H8); U-3 also `brief-input.it.test.ts` (012/H4, `../outside.md` → unreadable) | PASS | `bcc9e62` |
| U-6 | 010, 011, 013 | via AC-20 (010/H14, fixed in round 1), NFR-4 (011/H15, 013/H5) | PASS | `7445a98`, `f960fba`, `b050266` |
| U-7 | 012 | via AC-49 — `DiffTab.focus.test.tsx` (012/H15), `<b>` / `<img>` in `file` shown as text | PASS | `bcc9e62` |

## Commits

| Commit | What |
|--------|------|
| `5940b18` | spec SPEC-2026-12-04-pr-brief (approved) |
| `34c2463` | Plans 010–012 (approved) |
| `7445a98` · `a01338a` | P1a feat · 010 §13 Commit column |
| `f960fba` · `ad6d669` | P1b feat · 011 §13 Commit column |
| `bcc9e62` · `5ca387d` | P1c feat · 012 §13 Commit column |
| `0e946a0` | Plan 013 (approved) |
| `b050266` · `2d9835f` | P2 feat · 013 §13 Commit column |
| `000ebd0` | cleanup — closes 011 A1 (shared `MODELS_SETTINGS_HREF`), removes the dead `byAgent` / `uniquePaths`, plan 012 §4 / §6 text |
| `7c5a359` | retros and cost report ([docs/retros/pr-brief-cost.md](../retros/pr-brief-cost.md)) |

## Left open (no AC depends on them)

- **Tests not written** (named by the test-writers and the verifier): no test pins "no adapter `details` in a brief
  error response" (010; evidenced by code reading); the `page.tsx` wiring of `search.get("file")` / `search.get("line")`
  into `DiffTab`, `line=5.0`, `line=007`, a number past the safe integer, an empty `file=`, and a `line` that exists only
  as an old-side line (012); the exact cut sizes in `brief-budget.test.ts` assume the "smallest cut that fits" reading
  of AC-16 (012).
- **Spec gap:** the "latest review" reading (first `kind="review"` row; a newest row without a verdict gives no banner)
  is pinned only by `OV/helpers.verdict.test.ts`; the spec leaves that case open (013).
- **Code left as is:** the per-agent copies of the document-list rule in `server/src/modules/agents/service.ts` and
  `server/src/modules/reviews/run-executor.ts` (012, unchanged since); near-duplicates blocker count
  (`OV/helpers.ts` ≈ `ReviewRunAccordion.tsx`) and `riskFileHref` ≈ `focusHref` (013).
- **Baseline:** the 9 OLD server vitest failures (POSIX-only tests and the `contained-read` symlink test on Windows)
  were the same before and after every run.
- **Not reviewed by the pipeline:** security — model-output file paths in `router.push` among others; run
  `/pr-self-review` before the PR. Then doc-writer, and spec `Status: implemented` after the merge.
