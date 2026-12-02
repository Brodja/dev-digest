# Plan 005 — Blast Radius
Status: approved · Date: 2026-12-01 · Spec: `D:\AI Course\Завдання\L04\L04-homework.md` · Branch: hw/l04-blast-radius

## 1. Goal
Overview shows what else the diff touches: changed symbols, callers `file:line` (GitHub links), endpoints and crons; MCP `get_blast_radius` returns the same map. Source: the prebuilt repo-intel index, no LLM.

## 2. Requirements
P — критерій ДЗ, Д — рішення користувача.
- **R1** `GET /pulls/:id/blast` у `m/blast/`, файли з `pr_files`, один `getBlastRadius`, 404 — P1, Д1
- **R2** Мапінг §6.2 без LLM — P1, P2
- **R3** Відповідь валідує контракт; `degraded`/`reason` дослівно — P2
- **R4** Лог `blast.computed` — P2, Д2
- **R5** `file:line` → цей рядок у GitHub — P1, Д4
- **R6** Блок §6.5: позначка індексу, Resync, ліміт із відповіді, `blast.json` — P1, P3, Д3, Д5 · **R7** Згортання, Tree/Graph (SVG) — P3
- **R8** MCP §6.4 через `DevDigestApi` — P1, P2, Д6
- **R9** Тести §10 — P2 · **R10** Демо T6 — P1, Д7
- **R11** POSIX paths in the graph (Windows) → after resync non-zero edges, `decl_file`, ranks — Q3 · **R12** Caller cap per symbol — Q1

## 3. Out of scope
Prior PRs · LLM summary · new deps, migrations · repo-intel changes (except Q1, Q3) · e2e.

## 4. Context
`m/`=`server/src/modules/`, `RI/`=`m/repo-intel/`, `OT/`=`client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/`, `M/`=`mcp-server/`.
- Фасад `RI/service.ts:220`: persistent при full|partial (`:320`), інакше `degraded: true, reason: 'no_data'` (`:228-234`); без `factsByFile` при 0 символів (`:338`); self-file: fallback `:273`, persistent — import-ребра (`RI/repository.ts:406-424`); `BFS_DEPTH` лише в `:686`.
- `getIndexState` (`:189-205`) без рядка дає `lastIndexedSha: ''`; індекс — HEAD дефолтної гілки клону (`RI/pipeline/full.ts:96`), тож `head_sha` (`client/src/lib/github-urls.ts:22`) не годиться.
- Патерн `m/smart-diff/service.ts:6-20`, `routes.ts:13-19`; `m/reviews/repository.ts:31-40`; невалідна відповідь → 500 (`server/src/app.ts:144-147`); gate рахує type-імпорти (`.claude/skills/onion-architecture/depcruise.config.cjs:105-112,126`), база 0/20.
- INSIGHTS: client 11-21 `import type`, 11-30 `@/`; server 11-26 `pr_files` після `GET /pulls/:id`, 11-27 8 падінь Windows; mcp 12-01 `listTools`.
- Q3 (DB, 12-01): `file_edges` = 0, `decl_file` NULL in all 11 109 `references`. `toRel` (`server/src/adapters/depgraph/index.ts:109`) → `\`, `RI/pipeline/walk.ts:119` → `/`; `decl_file` joins `file_edges` (`RI/repository.ts:400-424`); same `relative` in `server/src/adapters/codeindex/ripgrep.ts:86-134` (fallback); literal NUL at `depgraph/index.ts:93`.

## 5. Architecture fit
| Package | Де | Шар |
|---|---|---|
| server | `vendor/shared/contracts/{brief,review-api}.ts` (+ client) | ports |
| server | `m/blast/*` *new*, `m/index.ts`, `server/src/platform/container.ts` | application, transport, root |
| server | `server/src/adapters/{depgraph/index,codeindex/ripgrep}.ts`, `RI/service.ts` | adapters, application |
| mcp-server | `M/src/{api,domain,tools}` | infra, application, transport |
| client | `client/src/lib/hooks/blast.ts`, `OT/_components/BlastRadiusCard/` | hook, `_components` |

Blast читає лише `container.reviewRepo`/`container.repoIntel` (структурні deps), без repository; ліміт — `container.blastLimits`.

## 6. Contracts & data
**6.1** Server, потім ті самі рядки в client; `BlastRadius`, `PrBrief` без змін.
```ts
// brief.ts
BlastDegradedReason = z.enum(['flag_off','index_failed','index_partial','repo_too_large','no_data'])
BlastIndexStatus = z.enum(['full','partial','degraded','failed'])
BlastCounts = z.object({ symbols, callers, endpoints, crons }) // int
// review-api.ts
BlastRadiusResponse = BlastRadius.extend({
  counts: BlastCounts, degraded: z.boolean(), reason: BlastDegradedReason.nullable(),
  index_status: BlastIndexStatus, blob_ref: z.string().min(1),
  max_callers: z.number().int().positive(), callers_truncated: z.boolean(),
})
```
Why: own response type (like `SmartDiffResponse`) leaves `PrBrief` intact; all required; `reason` nullable (facade omits it); enums = `RI/types.ts:25,27-32`.

**6.2 Mapping** (`m/blast/helpers.ts`, pure)
1. Group by `viaSymbol`; drop callers from the symbol's declaring file.
2. Caller → `{ name: symbol, file, line }`, rank ↓, file, line. Groups with ≥1 caller: max rank ↓, callers ↓, symbol.
3. Group endpoints/crons = deduped ∪ of `factsByFile` of its files; no `factsByFile` → `[]`.
4. `counts`: symbols, Σ callers, unique endpoints/crons; `summary` = `"{s} changed symbol(s), {c} caller(s), {e} endpoint(s), {k} cron(s)"` + `"; index degraded: {reason}"`.
5. `source` = degraded ? `fallback` : `index`; `callers_truncated` = index && some group has `max_callers` callers.
6. `blob_ref` = index && `lastIndexedSha` ? sha : `repo.defaultBranch`.

**6.3 API:** 200; no callers → `downstream: []`, `degraded: false`; degraded → `degraded: true` + `reason`; 404 `NotFoundError`; 422 non-uuid. Log `req.log.info({ prId, changedFiles, symbols, callers, durationMs, source, degraded, reason }, 'blast.computed')`.

**6.4 MCP:** `BlastView = BlastRadiusResponse & { omitted: { changed_symbols, downstream, callers } }`; у порядку сервера ≤30 символів, ≤20 груп, ≤10 callers у групі; `counts` повні. Опис: стаб без «Not implemented…» + `Reads the prebuilt repo index (no model call); degraded/reason mark an incomplete index.`

**6.5 UI:** grid `1fr 1fr` (IntentCard | BlastRadiusCard); `SectionLabel icon="Workflow"` + Tree/Graph. Stats Code / CornerDownRight / Globe / Clock. `incompleteReason` = degraded ? `reason ?? 'no_data'` : partial ? `index_partial` : null → `Badge` warn + Resync. Collapsible groups: callers — `MonoLink` to `githubBlobUrl(repoFullName, blob_ref, file, line)`, Globe chips, crons apart (Clock). States: skeleton, Retry, `emptyDegraded`, `noDownstream`, `truncated`. Graph — SVG as in `blast.jsx`.

## 7. Data flow
UI, MCP → `GET /pulls/:id/blast` → `BlastService` → `container.reviewRepo` + `container.repoIntel`.

## 8. Tasks
T2·0 (Q3) → resync → **stop for the user's ok** → T1 → T2 → T3 → T4 → T5 → architecture-reviewer ∥ plan-verifier → T6. No commits.

### Implementer A — server + MCP

#### T1 — Контракти
- **Surface:** backend, client · **Req:** R3 · **Depends:** — · **Skills:** zod, security · **INSIGHTS:** client 2026-11-21
- **Owns:** `{server,client}/src/vendor/shared/contracts/{brief,review-api}.ts`
- **Steps:** 1. §6.1 у server (схема й тип одним ім'ям). 2. Ті самі рядки в client.
- **Acceptance:** - [ ] diff лише додає, копії однакові · **Verify:** `pnpm -C server typecheck` · `pnpm -C client typecheck`

#### T2 — Фікс індексу (Q3, Q1) і модуль `blast`
- **Surface:** backend · **Req:** R1–R5, R11, R12 · **Depends:** T1 (крім кроку 0) · **Skills:** onion-architecture, fastify-best-practices, zod, security · **INSIGHTS:** server 2026-11-26
- **Owns:** `server/src/adapters/{depgraph/index,codeindex/ripgrep}.ts`, `RI/{service,constants,pipeline/incremental}.ts`, `server/INSIGHTS.md` (main session), `m/blast/{helpers,service,routes}.ts` *new*, `m/index.ts`, `server/src/platform/container.ts`
- **Steps:** 0. **Q3 first:** `toRel` → POSIX, pure, injected `pathApi` (test via `path.win32`); NUL at `:93` → escape `'\0'` (file becomes text; edit via shell); check the `decl_file` path (§4) and `ripgrep.ts` for the same flaw — fix. 0b. File absent at HEAD = deletion (skip + rows cleared), not `parseDegraded` (`RI/pipeline/incremental.ts:153-162`; sticky `partial` at `:245`); `INDEXER_VERSION` 2 → 3 forces a full reindex of Windows-built graphs; reason in `server/INSIGHTS.md`. **Stop:** main session resyncs → `status: full` + DB counters. 1. Q1: `RI/service.ts:386` — `MAX_CALLERS_PER_SYMBOL` per `viaSymbol`, rank order kept. 2. Getter `blastLimits` = `{ maxCallers: MAX_CALLERS_PER_SYMBOL }`. 3. `helpers.ts`: `mapBlast` §6.2. 4. `service.ts`: `BlastDeps` {reviewRepo: getPull/getRepo/getPrFiles; repoIntel: getBlastRadius/getIndexState; blastLimits}; getPull або `NotFoundError` → файли → `getBlastRadius` рівно раз ∥ getIndexState → лог. 5. `routes.ts`: `{ params: IdParams, response: { 200: BlastRadiusResponse } }`. 6. `m/index.ts` += `blast`.
- **Acceptance:** - [ ] after resync `file_edges`, `decl_file IS NOT NULL`, `count(DISTINCT rank)` > 1 - [ ] `m/blast/*` не імпортує `m/repo-intel/*`, `m/reviews/*`, `llm` - [ ] gate 0/20
- **Verify:** `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` · gate §9

#### T3 — MCP `get_blast_radius`
- **Surface:** mcp-server · **Req:** R8 · **Depends:** T1 · **Skills:** typescript-expert, zod, onion-architecture, security · **INSIGHTS:** mcp 2026-12-01
- **Owns:** `M/src/{api/{port,http},domain/{blast *new*,budget,constants},tools/{get-blast-radius,schemas},server}.ts`, `M/{docs/tools,README}.md`
- **Steps:** 1. `getBlast(prId, opts?)` у `api/port.ts:18-27`, http, `domain/budget.ts:30-45`. 2. `MAX_BLAST_{SYMBOLS,GROUPS,CALLERS}` = 30/20/10. 3. `domain/blast.ts`: `formatBlast`; `readBlast`: resolveRepo → resolvePull → прогрів як `domain/run-review.ts:52-59` → `getBlast`. 4. `tools/schemas.ts:85-113`: `GetBlastRadiusOut` = `BlastView`. 5. Інструмент з описом §6.4, вхід і annotations без змін; `server.ts`. 6. `docs/tools.md`, `README.md:22`.
- **Acceptance:** - [ ] `domain/` без SDK і `fetch` - [ ] Inspector: 5 інструментів, `readOnlyHint: true`
- **Verify:** `pnpm -C mcp-server typecheck` · `pnpm -C mcp-server test`

### Implementer B — client

#### T4 — Хук і блок
- **Surface:** client · **Req:** R5–R7 · **Depends:** T1, T2 · **Skills:** frontend-architecture, react-best-practices, next-best-practices, security · **INSIGHTS:** client 2026-11-21, 2026-11-30
- **Owns:** `client/src/lib/hooks/{blast.ts *new*,index.ts}`, `OT/{OverviewTab.tsx,styles.ts}`, `OT/_components/BlastRadiusCard/**` *new*, `client/src/app/repos/[repoId]/pulls/[number]/page.tsx`, `client/messages/en/blast.json`
- **Steps:** 1. `useBlastRadius(prId)`, `blastKey`; barrel. 2. `page.tsx:149` += `repoId`, `repoFullName`; grid в `OT/OverviewTab.tsx:13-24`. 3. `BlastRadiusCard/` за §6.5 і `IntentCard.tsx:77-80`: `helpers.ts` (`incompleteReason`, `callerHref`, `layoutGraph`), `_components/{BlastSummary,BlastTree,BlastGraph}/`; Resync — `useResyncRepoIntel` (`client/src/lib/hooks/repo-intel.ts:41-49`) + `refetch`. 4. `blast.json` += ключі §6.5 і `title`, `loading`, `error`, `incomplete`, `reason.*`, `resync`, `resyncQueued`, `graph.legend.*`.
- **Acceptance:** - [ ] shared лише `import type`; CSS-змінні; без UI-рядків і `20`; ≤200 рядків - [ ] клік → `blob/<blob_ref>/<file>#L<line>`
- **Verify:** `pnpm -C client typecheck` · `pnpm -C client test`

### test-writer

#### T5 — Тести §10
- **Surface:** server, mcp-server, client · **Req:** R9 · **Depends:** T2–T4 · **Skills:** react-testing-library, zod, security
- **Owns:** `server/test/{depgraph-paths,repo-intel-blast-cap}.test.ts`, `server/test/blast{-helpers,-service,.it}.test.ts`, `M/test/{blast.test,helpers,tools.test}.ts`, `OT/_components/BlastRadiusCard/{helpers.test.ts,BlastRadiusCard.test.tsx}`
- **Acceptance:** - [ ] кожен пункт §10; bite check · **Verify:** §9

### Main session + user

#### T6 — Демо
- **Req:** R10 · **Depends:** T5, рев'ю · **Owns:** гілки `demo/l04-blast-target`, `demo/l04-blast-leaf` (не мерджити), опис PR
- **Steps:** 0. Resync before demo → `status: full`. 1. target: `getContext` (`m/_shared/context.ts`) or `rowsToSettings` (`m/settings/helpers.ts:10`) — pick by an index query (≥2 callers, ≥1 endpoint); leaf: a comment in `server/src/server.ts`; PRs in the fork, import. 2. Video 1–7 (leaf → `noDownstream`, `acme/payments-api` #482 → `no_data` + Resync). 3. PR → main with the subagent roles; `/engineering-insights`.
- **Acceptance:** - [ ] ≥2 callers і ≥1 endpoint - [ ] MCP = UI - [ ] PR відкрито · **Verify:** чеклист

## 9. Verification
- `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'` (база: 8 падінь Windows) · `pnpm -C server exec vitest run .it.test` (Docker)
- `pnpm -C server exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/depcruise.config.cjs` → 0 errors, 20 warnings
- `pnpm -C mcp-server typecheck` · `pnpm -C mcp-server test` · `pnpm -C client typecheck` · `pnpm -C client test`
- Порожні: `git diff --stat main -- server/src/db/migrations '*package.json' '*lock*'`, `git grep -n llm -- server/src/modules/blast`

## 10. Handoff
- **test-writer, server.** `depgraph-paths`: `toRel` with `path.win32` and a `\` path → POSIX (bites on Linux CI). `repo-intel-blast-cap`: ≤ `MAX_CALLERS_PER_SYMBOL` per symbol, not per PR. Incremental: deleted file → skipped, status stays `full`; unreadable file → `parseDegraded`. `blast-helpers` (обов'язковий): кожне правило §6.2 (зокрема self-file) + `BlastRadiusResponse.parse`. `blast-service` (фейки): невідомий PR → `NotFoundError`; `getBlastRadius` 1× зі шляхами `pr_files`; лог §6.3. `blast.it` (seed #482, фейк `overrides.repoIntel`, як `smart-diff.it.test.ts:30-48`): 200, 404, 422, 0 LLM, `line: 'x'` → 500.
- **test-writer, mcp.** `getBlast` у `fakeApi` (`M/test/helpers.ts:26-35`); замінити `tools.test.ts:79-84`; `blast.test.ts`: порядок викликів з прогрівом; невідомий PR → `Valid:`/`Next:`; обрізання + `omitted`; `listTools` → `callTool` проходить outputSchema; `readOnlyHint`.
- **test-writer, client** (fetch mocked): `helpers.test.ts` — `incompleteReason`, `callerHref` (blob_ref, не head sha), `layoutGraph`; `BlastRadiusCard.test.tsx` — лічильники, згортання, href, крони окремо, `noDownstream`, Resync (POST, потім GET), `truncated`, Graph, Retry.
- **architecture-reviewer** (+ security items, no separate agent): §5, mirror, MCP `domain/`; paths and symbols are untrusted: React text, `href` only via `githubBlobUrl`, MCP output is data.
- **plan-verifier:** §2, §13, вивід §9.

## 11. Risks & mitigations
- Counters still zero after the Q3 fix → stop, separate repo-intel plan.
- New PR files are not in the index; on fallback lines may shift.
- Empty `pr_files` → `no_data`: block renders after PR detail (`page.tsx:110-133`), MCP warms up.

## 12. Open questions
Resolved 12-01: Q1 cap per PR (`RI/service.ts:386`) → T2·1; Q2 endpoints only from route files (`server/src/adapters/codeindex/extract.ts:182-195`) → T6; Q3 → T2·0.

## 13. Traceability
| Req | Tasks | Acceptance |
|---|---|---|
| R1–R4, R11, R12 | T1, T2, T5 | server tests, log, DB counters |
| R5–R7 | T2, T4, T5 | card test, browser |
| R8 | T1, T3, T5 | Inspector, mcp test |
| R9, R10 | T5, T6 | §9, checklist |
