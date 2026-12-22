---
phase: 100-certification-tooling-evidence
plan: 30
subsystem: database
tags: [gap-closure, gnet, supabase, migration, security, renumber]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "the two migration files of plans 100-01 to 100-05 with their text tests and smokes; the merge of origin/main with live migration 120"
provides:
  - "this phase's migrations renumbered to 121 (test flag) and 122 (purge and exchange log), so file order equals apply order 116, 117, 121, 122"
  - "tests/migration-121.test.ts, tests/migration-122.test.ts, 100-02-smoke-121.sql (SMOKE_OK_121), 100-05-smoke-122.sql (SMOKE_OK_122)"
affects: [100-43, 100-31, 100-32, 100-26, 100-27]

actuals:
  tokens: 29345
  tasks: 2
  commits: 2
plan_head_before: 2c6aaa5b585db0f72a16303d85d3cc7acf30dee2
plan_head_after: 2776bcecee2c619bb0f2e8c0732cfff004d27006
commits: 2

tech-stack:
  added: []
  patterns: []

key-files:
  created:
    - supabase/migrations/121_gnet_test_flag.sql
    - supabase/migrations/122_gnet_purge_exchange_log.sql
    - tests/migration-121.test.ts
    - tests/migration-122.test.ts
    - .planning/phases/100-certification-tooling-evidence/100-02-smoke-121.sql
    - .planning/phases/100-certification-tooling-evidence/100-05-smoke-122.sql
  modified:
    - tests/migration-115.test.ts
    - .planning/phases/100-certification-tooling-evidence/100-VALIDATION.md

key-decisions:
  - "Phase 100 migrations are 121 (test flag) and 122 (purge and exchange log), applied in the order 116, 117, 121, 122 after the live 120; working numbers, re-checked on apply day"
  - "Migration 121 must not be applied before plan 100-43 has rebuilt its section 8 from the 120 body"

patterns-established: []

requirements-completed: [CERT-01, CERT-02]

coverage:
  - id: D1
    description: "The two migrations of this phase, their text tests and smokes carry the numbers 121 and 122; no file with an old name is left"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "npx vitest run tests/migration-121.test.ts tests/migration-122.test.ts tests/migration-115.test.ts"
        status: pass
      - kind: other
        ref: "file and token checks of Task 1 (new names present, old names absent, no old number in the six moved files)"
        status: pass
    human_judgment: false
  - id: D2
    description: "No source comment, test, script or apply-day document of this phase names the old numbers"
    requirement: "CERT-02"
    verification:
      - kind: other
        ref: "grep -rnIE '\\b(118|119)\\b' over app/api, components/admin, lib, scripts, tests and migrations 121/122, unrelated paths excluded: 0 lines"
        status: pass
      - kind: unit
        ref: "npx vitest run (the 11 files of Task 2 plus tests/admin-bookings-kpi-decoupling.test.tsx): 578 passed"
        status: pass
    human_judgment: false

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 30: Renumber the Phase 100 migrations to 121 and 122 Summary

**The test-flag and purge migrations moved from 118 / 119 to 121 / 122, with their tests, smokes and every reference, so they now sort after the live migration 120 (CR-01, numbering half).**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-22T18:35:54Z
- **Completed:** 2026-12-22T18:39:34Z
- **Tasks:** 2
- **Files:** 31 (6 moved, 24 edited for one to three lines each, 1 planning document)

## Accomplishments

- File order equals apply order: 116, 117, 121, 122, after the live 120.
- Both smokes now raise `SMOKE_OK_121` / `SMOKE_FAIL_121` and `SMOKE_OK_122` / `SMOKE_FAIL_122`.
- No SQL statement, import, assertion or screen text changed. The list route and the KPI cards behave as before.

## Task Commits

1. **Task 1 (tracer): move migrations, tests and smokes** - `9e396077` (security)
2. **Task 2: every other reference** - `2776bcec` (security)

Tracer gate: verify is automated only and `human_verify_mode` is end-of-phase; it passed, so Task 2 followed without a checkpoint.

## Moved files (git mv, history follows)

| Was | Is |
|---|---|
| `supabase/migrations/118_gnet_test_flag.sql` | `supabase/migrations/121_gnet_test_flag.sql` |
| `supabase/migrations/119_gnet_purge_exchange_log.sql` | `supabase/migrations/122_gnet_purge_exchange_log.sql` |
| `tests/migration-118.test.ts` | `tests/migration-121.test.ts` |
| `tests/migration-119.test.ts` | `tests/migration-122.test.ts` |
| `100-02-smoke-118.sql` | `100-02-smoke-121.sql` |
| `100-05-smoke-119.sql` | `100-05-smoke-122.sql` |

## Changed lines per file (added / removed)

| File | Lines |
|---|---|
| `100-02-smoke-121.sql` | 38 / 38 |
| `100-05-smoke-122.sql` | 47 / 47 |
| `100-VALIDATION.md` | 28 / 28 |
| `121_gnet_test_flag.sql` (header only) | 5 / 4 |
| `122_gnet_purge_exchange_log.sql` (header and one section comment) | 4 / 4 |
| `tests/migration-121.test.ts` | 29 / 29 |
| `tests/migration-122.test.ts` | 72 / 72 |
| `tests/migration-115.test.ts` | 3 / 3 |
| `app/api/admin/bookings/[id]/assign/route.ts` | 3 / 3 |
| `components/admin/DriverForm.tsx`, `lib/gnet-test-flag-read.ts` | 2 / 2 each |
| `app/api/admin/bookings/route.ts`, `app/api/admin/drivers/route.ts`, `app/api/admin/drivers/[id]/route.ts`, `app/api/admin/gnet/partners/[id]/test/route.ts` | 1 / 1 each |
| `components/admin/AssignDriverDialog.tsx`, `components/admin/DriverAssignmentSection.tsx`, `components/admin/bookingTypes.ts` | 1 / 1 each |
| `lib/erasure-store.ts`, `lib/gnet-admin-schemas.ts`, `lib/gnet-exchange-log.ts`, `scripts/gnet-test-purge.sh` | 1 / 1 each |
| `tests/admin-bookings`, `admin-assign-gnet`, `admin-gnet-partner-test`, `admin-stats-main`, `assign-driver-dialog`, `DriverAssignmentSection`, `erasure`, `gnet-booking-info`, `gnet-test-flag-read` | 1 / 1 each |

## Renumbering

The SUMMARY and PLAN files of plans 100-01 to 100-29 still name 118 and 119 on purpose: they are history. Wherever they say 118 or 119, read 121 or 122. 100-REVIEW-DISPOSITION.md states this once. Migrations 116, 117 and every file numbered 120 or lower were not edited.

## Interim state

Section 8 of migration 121 still holds the 089-based body of `admin_search_bookings`. The tree is green in that state. Plan 100-43 rebuilds it from the 120 body before anything is applied. Migration 121 must not be applied before plan 100-43 is done.

## Verification

- `tests/migration-121`, `122`, `115`, `116`, `117` and `admin-search-bookings-pickup-time-sort`: 6 files, 312 tests passed.
- Every test file that mentions `stats_trips`, `erasure_anonymise_person` or `admin_search_bookings` (without the baseline load failure): 22 files, 830 tests passed.
- The files of Task 2 plus the KPI decoupling test: 12 files, 578 tests passed.
- `npx tsc --noEmit`: 25 errors (baseline). ESLint on the changed TypeScript files: no errors. `bash -n scripts/gnet-test-purge.sh`: ok.
- **Nothing was run against a database.** No SQL was executed anywhere.

## Decisions Made

None beyond the plan.

## Deviations from Plan

None - plan executed as written. One formatting detail: two header comment lines of migration 121 were re-wrapped, because the longer apply-order and "not edited" sentences passed the file's line width.

## Issues Encountered

The first negative check of Task 2, run with the system `/usr/bin/grep`, counts 3 instead of 0. The three hits are "Binary file ... matches" for `lib/quotes/pdf-fonts/NotoSansArabic.ttf`, `NotoSansSC.ttf` and `NotoSansTC.ttf` (font bytes from plan 92-05, not migration numbers). With `-I` (skip binary files) the count is 0. A later plan that reuses this check should add `-I`.

## Provisional owner choices

- 121 and 122 are working numbers (disposition G-1). They are re-checked against production and origin/main on apply day (plan 100-26). To reverse: rename again before the apply.
- No new sentence on screen.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for plan 100-43 (rebuild section 8 of migration 121 from the 120 body, with the tests that would have caught the defect).

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The six moved files and this summary exist; commits 9e396077 and 2776bcec exist.
