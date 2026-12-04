# Spec: Sample feature
Spec ID: SPEC-2026-12-04-sample-feature
Status: approved
Supersedes: —
Date: 2026-12-04 · Packages: server, client · Sources: fixture for the run-plan script tests

## Acceptance criteria (EARS)
- **AC-1** (US-1) WHEN the user opens the samples page, the system shall list every sample by title.
  *Verify:* integration — GET /samples returns every seeded sample
- **AC-2** (US-1) WHILE no sample exists, the system shall show "No samples yet".
  *Verify:* unit — the empty state renders the text
- ~~AC-3~~ removed 2026-12-04 — merged into AC-1

## Edge cases
- **EC-1** a title longer than 200 characters → AC-1
- **EC-2** the DB is down → AC-2

## Non-functional requirements
- **NFR-1** performance: GET /samples answers in under 200 ms at p95 for 1 000 samples.
  *Verify:* integration — timing test on a seeded DB

## Contracts (data shapes)
| ID | Shape | Surface | Field | Type | Required | Meaning |
|----|-------|---------|-------|------|----------|---------|
| C-1 | samples response | API | samples | Sample[] | yes | every sample |
| C-1 | samples response | API | total_count | number | yes | count before paging |
| — | SampleRow | internal | id | string | yes | example only |

## Untrusted inputs
- **U-1** sample titles — PR text — shown as plain text, never as HTML, capped at 200 characters — AC-1

## Open questions
none

## Clarifications
- 2026-12-04 — Q: paging? → A: not now → Non-goal
