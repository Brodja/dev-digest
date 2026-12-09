---
name: unit-testing
description: "Rules for ordinary hermetic unit tests (*.test.ts) in DevDigest — server/test, reviewer-core/test, mcp-server/test and plain client helpers: a fixed clock, cleanup after every test, doubles only at I/O boundaries, the LLM through a fake provider (MockLLMProvider), no snapshots of dynamic output, and a comment stating the expected behaviour before every assertion. Use whenever you write, extend or review a *.test.ts here, even a quick test for one small function. Not for *.it.test.ts on a real Postgres, React component tests (react-testing-library) or e2e flows."
---

# Unit testing — DevDigest

A unit test here is hermetic: no network, no keys, no real model, no shared state, same result on Windows
and in CI, today and next year. The test strategy is in [TESTING.md](../../../TESTING.md) ("typological,
not exhaustive": one happy path plus the edge that matters). The rules below are how each test is written.

## Where tests go and how to run them

| Code under test | Test file | Run one file (from the repo root, never `cd`) |
|-----------------|-----------|-----------------------------------------------|
| server, hermetic | `server/test/<topic>.test.ts` | `pnpm -C server exec vitest run test/<topic>.test.ts` |
| reviewer-core | `reviewer-core/test/<topic>.test.ts` | `npm --prefix reviewer-core test -- test/<topic>.test.ts` |
| mcp-server | `mcp-server/test/<topic>.test.ts` | `pnpm -C mcp-server exec vitest run test/<topic>.test.ts` |
| client helper (no JSX) | colocated `helpers.test.ts` | `pnpm -C client exec vitest run <file>` |

A test that needs Postgres is a `*.it.test.ts` with `test/helpers/pg.ts` — out of scope here. Server and
reviewer-core tests are not typechecked (`tsconfig` includes only `src/`), so read the real signature
before you call a function.

## The rules

### 1. A comment with the expected behaviour before every assertion

Put a `// Expected: …` line directly above each `expect(…)` — every one, including
`await expect(…).rejects`. Say what should happen and why, in terms of the contract, not the matcher:

```ts
// Expected: only f1 survives — line 999 intersects no hunk, so grounding drops it.
expect(outcome.review.findings.map((f) => f.id)).toEqual(['f1']);
// Expected: the dropped finding is reported, not silently lost.
expect(outcome.dropped).toHaveLength(1);
```

Why: when the test goes red, the comment tells the reader whether the code or the test is wrong, and
writing it first forces the expected value to come from the contract instead of from running the code.

### 2. A fixed clock

Code that reads `Date.now()`, `new Date()`, `setTimeout`, `setInterval` or sleeps gets a fixed clock, in
this order of preference:

1. **An injected clock** when the code takes one — mcp-server passes `now`/`sleep`; use `fakeClock()` from
   `mcp-server/test/helpers.ts` (sleep advances `now`, no real waiting).
2. **Fake timers** otherwise: `vi.useFakeTimers()` plus `vi.setSystemTime(new Date('2026-01-15T12:00:00Z'))`
   in `beforeEach`, `vi.useRealTimers()` in `afterEach` (precedent
   `client/src/components/diff-viewer/FileCard/FileCard.focus.test.tsx`). Move time with
   `vi.advanceTimersByTime(Async)`.

Use an ISO instant with `Z`, and write expected values as literals derived from that instant — never
compute them from `Date.now()` inside the test, and never sleep for real. Why: a test that reads the
real clock passes at 23:59 and fails at 00:00, and Windows and CI run in different time zones.

### 3. Cleanup after every test

Undo everything a test changes outside its own locals, in `afterEach` — not at the end of the test body,
which never runs once an assertion throws:

- temp dirs: `fs.mkdtempSync(path.join(os.tmpdir(), '<topic>-'))` in `beforeEach`, then
  `fs.rmSync(tmp, { recursive: true, force: true })` (precedent `server/test/context-service.test.ts`);
  never write into the repo;
- timers `vi.useRealTimers()`, spies `vi.restoreAllMocks()`, stubs `vi.unstubAllEnvs()` /
  `vi.unstubAllGlobals()`, patched prototypes deleted;
- a Fastify app from `buildApp` → `await app.close()`.

Why: vitest runs files in parallel and the tests of a file share module state; a leaked fake clock or spy
makes the next test fail depending on order.

### 4. Doubles only at I/O boundaries

Replace only what leaves the process — the LLM, GitHub, git, `fetch`, the DB, the clock — and replace it
through the port the code already takes: `container` overrides with the doubles in
`server/src/adapters/mocks.ts` (`MockLLMProvider`, `MockGitClient`, `MockGitHubClient`,
`MockWebFetchClient`, `MockSecretsProvider`, …). Never mock the subject under test, its pure helpers
(`helpers.ts`, `reduce.ts`), Zod schemas or `node:path`. For the filesystem prefer a real temp dir (rule 3)
to `vi.mock('node:fs')`: it exercises the real write. `vi.mock` of a module is the last resort for a
boundary with no seam — say why in a comment. Server tests already load `test/setup/hermetic-env.ts`,
which keeps real keys and `server/.env` out. Why: a mock of internal code freezes the implementation, so
the test stays green while the behaviour breaks.

### 5. The LLM through a fake provider

Never call a real model. In server/ and reviewer-core/ use
`new MockLLMProvider('openai', { structured: fixture })` from `server/src/adapters/mocks.ts`
(reviewer-core imports it as `../../server/src/adapters/mocks.js`, precedent `reviewer-core/test/run.test.ts`):

- the fixture must pass the request's Zod schema — the mock throws `fixture failed schema` otherwise;
- several structured calls in one flow → `structuredBySchema: { <schemaName>: fixture }`;
- what was sent → assert on `llm.calls` (`method`, `req`).

When the code takes a narrower structural port, or you must capture a field the mock ignores (e.g.
`sessionId`), write a small typed fake that implements only what is called and records its calls
(precedent `recorder: LLMProvider` in `reviewer-core/test/run.test.ts`). Don't `vi.mock('openai')` or
stub `fetch` to fake a model. Assert on what the code does with the answer (parsing, grounding, scoring,
what it skips), not on the model's prose.

### 6. No snapshots of dynamic output

No `toMatchSnapshot` / `toMatchInlineSnapshot` for output that holds time, ids (`randomUUID`), token
counts, costs, durations, absolute paths, Map/Set/DB ordering or model text. Assert the fields that
matter explicitly: `toEqual` on the picked fields, `toMatchObject`, `expect.any(String)` for an id.
Why: a snapshot gets re-baselined with `-u` without being read, which is exactly how a regression is
accepted, and the dynamic parts churn it on every run. The repo has no snapshot tests; keep it that way.

### 7. Behaviour, from the contract

- Assert what a caller observes: return values, thrown errors, calls that cross a port. Push each test to
  the lowest level that still observes the behaviour.
- Expected values come from the spec, the contract (Zod schema, API table) or a hand computation —
  never from running the code and pasting what it returned.
- A new test that fails on documented behaviour may be a bug: leave it red and report it. Never `skip`,
  `.only`, `it.fails` or `todo` it, and never loosen or re-baseline an existing test.

## Before you finish

- [ ] every `expect` has a `// Expected: …` line directly above it;
- [ ] no real clock, no real sleep; fake timers or temp dirs are undone in `afterEach`;
- [ ] doubles only at I/O ports; the LLM is `MockLLMProvider` or a typed fake;
- [ ] no snapshot of dynamic output;
- [ ] the file runs green.
