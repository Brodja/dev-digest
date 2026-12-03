# Plan 006 — Sample feature
Status: approved · Date: 2026-12-04 · Mode: multi-agent · Branch: lab/sample
Spec: SPEC-2026-12-04-sample-feature · Path: [server/specs/2026-12-04-sample-feature.md](../../server/specs/2026-12-04-sample-feature.md) · Spec status at planning: approved (2026-12-04)

## 1. Goal
Fixture for the run-plan script tests. Not a real plan.

## 2. Acceptance criteria (from the spec)
- **AC-1** list samples
- **AC-2** empty state
- **NFR-1** p95 under 200 ms
- **C-1** GET /samples response
- **U-1** sample titles from PR text

## 6. Contracts & data
- `Sample` = { id: string, title: string } in `server/src/vendor/shared/contracts/samples.ts` (*new*)

## 8. Tasks

### Implementer A — backend
#### T1 — Contract and route
- **Surface:** backend · **AC:** AC-1, C-1 (NFR-1)
- **Owns:** `server/src/modules/samples/` (*new*), `server/src/vendor/shared/contracts/samples.ts` (*new*)
- **Depends on:** —
- **Skills:** onion-architecture, fastify-best-practices, zod
- **INSIGHTS:** server/INSIGHTS.md 2026-11-21 — RunBus is in memory only
- **Steps:** 1. Add the contract. 2. Add the route.
- **Acceptance:**
  - [ ] GET /samples returns the contract shape
- **Verify:** `pnpm -C server typecheck` · `pnpm -C server exec vitest run test/samples.test.ts`

#### T2 — Schema
- **Surface:** backend · **AC:** AC-2, U-1
- **Owns:** `server/src/db/schema/samples.ts`
- **Depends on:** T1
- **Skills:** drizzle-orm-patterns, postgresql-table-design
- **INSIGHTS:** —
- **Steps:** 1. Edit the schema. 2. `pnpm -C server db:generate`.
- **Acceptance:** - [ ] migration generated
- **Verify:** `pnpm -C server db:generate`

### Implementer B — client
#### T3 — Samples list
- **Surface:** client · **AC:** AC-1, AC-2
- **Owns:** `client/src/app/samples/**`
- **Depends on:** —
- **Skills:** frontend-architecture, react-best-practices
- **INSIGHTS:** —
- **Steps:** 1. Page. 2. Empty state.
- **Acceptance:** - [ ] the list renders
- **Verify:** `pnpm -C client typecheck`

## 9. Verification
- server: `pnpm -C server typecheck` · `pnpm -C server exec vitest run --exclude '**/*.it.test.ts'`
- client: `pnpm -C client typecheck` · `pnpm -C client test`
- manual: open /samples in the browser and take a screenshot
- manual (stack): `curl -s http://localhost:3001/samples` returns the seeded rows

## 10. Handoff
- test-writer (int = `server/test/samples.it.test.ts`): **H1** → AC-1, C-1 — integration — GET /samples matches the contract; **H2** → AC-2 — unit — empty state text
- test-writer: **H3** → NFR-1 — integration — p95 under 200 ms
- architecture-reviewer / security-reviewer: the route schema
- plan-verifier: the spec (header path), §2 and §13

## 12. Decisions and recommendations
- **Decisions:**
  - 2026-12-04 — Q: execution mode → A: "Multi-agent" → T1…T3
  - 2026-12-04 — Q: empty-state text key → A: "samples.empty" → T3
  - 2026-12-04 — interpretations, no objection: `total_count` counts rows before paging (T1); p95 over 50 requests (H3)
    refined 2026-12-04 at the checkpoint, B1
- Cross-model review: none
- **Back to spec-creator:** none

## 13. Traceability
| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-1 | T1, T3 | H1 | — |
