---
phase: 100-certification-tooling-evidence
plan: 37
subsystem: api
tags: [gap-closure, gnet, admin-api, test-flag, security, zod]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-31 (gnet_partner_restore_real, test_total, the two new preview keys in migration 121)"
provides:
  - "GET /api/admin/bookings filters the page itself when the database cannot, and answers testFilterFallback: true"
  - "POST /api/admin/gnet/partners/[id]/test accepts { restore: true }; the switch answers testTotal; the preview answers reservationsToRestore and withTestDriverCount"
  - "PATCH /api/admin/drivers/[id] reads the driver's trips again after it wrote is_test and writes the old value back"
affects: [100-40, 100-42, 100-26, 100-27]

actuals:
  tokens: 5500
  tasks: 3
  commits: 6
plan_head_before: 5ae02227bb5e7456ce85d6ae8b738a71a2a11294
plan_head_after: 219ceeada07c19a7226edff3ce3f06af201124f6
commits: 6

tech-stack:
  added: []
  patterns:
    - "A check and a write that are two statements are followed by the same check again, with a write-back"

key-files:
  created: []
  modified:
    - app/api/admin/bookings/route.ts
    - app/api/admin/gnet/partners/[id]/test/route.ts
    - lib/gnet-admin-schemas.ts
    - app/api/admin/drivers/[id]/route.ts
    - components/admin/gnet/GnetPartnerForm.tsx
    - tests/admin-bookings.test.ts
    - tests/admin-gnet-partner-test.test.ts
    - tests/admin-drivers.test.ts

key-decisions:
  - "In the fallback of the test filter the page rows are filtered by the stored is_test and the totals are not; the answer says so with testFilterFallback (provisional owner choice)"
  - "The restore is reachable only through POST { restore: true } of the partner test route, with the operator id of the session (provisional owner choice)"
  - "The Test driver switch reads the trips again after the write and takes the old value to be the opposite of the sent one"

patterns-established: []

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "The list never shows a row the test chip excludes, and the answer says when the database could not filter; a failed RPC logs its code only"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/admin-bookings.test.ts#GET /api/admin/bookings — the test filter"
        status: pass
    human_judgment: false
  - id: D2
    description: "Guarded restore of a sender's reservations, true test total on the switch, two new preview counts"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partner-test.test.ts#POST /api/admin/gnet/partners/[id]/test { restore: true } (WR-02)"
        status: pass
      - kind: unit
        ref: "tests/admin-gnet-partner-test.test.ts#POST /api/admin/gnet/partners/[id]/test (switch)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A Test driver flag that the trips forbid after the write is written back and refused"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/admin-drivers.test.ts#Phase 100 (D-08, A-06): the Test driver flag of the driver routes"
        status: pass
    human_judgment: false
  - id: D4
    description: "The three routes against the real database and migration 121"
    requirement: "CERT-01"
    verification: []
    human_judgment: true
    rationale: "No database here: every call was tested against a double. The live apply and its checks are plan 100-26."

duration: 8min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 37: Truthful admin answers for the test flag Summary

**The bookings list now honours the test filter in its fallback and says so, a wrongly marked sender can be restored through a guarded route, the switch answers the true test total, and the Test driver switch re-checks the trips after it wrote (SWR-04, SIN-08, SIN-09, one line of SIN-11, route half of WR-02).**

**No database and no browser were used.** Migration 121 is applied nowhere; every database call was tested against a double.

## Performance

- **Duration:** about 8 min
- **Started:** 2026-12-22T19:16Z (approximate)
- **Completed:** 2026-12-22T19:24Z
- **Tasks:** 3
- **Files modified:** 8

## Task Commits

1. **Task 1 (tracer): test filter fallback** - `207502d6` (test, 7 cases red), `1e92a406` (security)
2. **Task 2: restore and true totals** - `303f84a8` (test, 19 cases red), `5888ea2d` (security)
3. **Task 3: second read of the driver switch** - `cc337fd2` (test, 5 cases red), `219ceead` (security)

Tracer gate: the verify of Task 1 is automated only and `human_verify_mode` is end-of-phase; it passed, so Task 2 followed without a checkpoint. The GREEN commits use `security(100-37):` as the plan says, not `feat`.

## Answer shapes as built (for plans 100-40 and 100-42)

**GET /api/admin/bookings** - `{ bookings, total, page, limit }`, plus `testFilterFallback: true` only when the call with `p_test` answered PGRST202 or 42883. Then `bookings` holds only the wanted rows of the page, while `total` and the paging count every booking (a page can be short or empty). There is no sign on screen yet (100-42).

**GET /api/admin/gnet/partners/[id]/test** - `{ isServiceRecord, isTest, reservationsTotal, reservationsToMark, withRealDriverCount, withRealDriver[], reservationsToRestore, withTestDriverCount }`

**POST `{ is_test }`** - 200 `{ status: 'on' | 'off', marked, testTotal }`; 422 `{ error: 'service_record' }`; 404; 500.

**POST `{ restore: true }`** - 200 `{ status: 'restored', restored }`; 409 `{ error: 'still_test' }`; 409 `{ error: 'test_driver_assigned', withTestDriver }`; 422 `{ error: 'service_record' }`; 404; 500 `{ error: 'DB update failed' }` (also before the apply: nothing changed).

Any other body (both keys, `restore: false`, an extra key, `{}`) is 422; text that is not JSON is 400. All answers carry `Cache-Control: no-store` (the list route is unchanged in its headers).

**PATCH /api/admin/drivers/[id]** - no new answer. A write-back answers the same 422 `driver_has_real_trips` / `driver_has_test_trips` as the first check; `DriverForm.tsx` handles it and was not changed. A failed write-back is 500 `{ error: 'DB update failed' }`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The partner form had to fill the two new preview fields**
- **Found during:** Task 2 (type check)
- **Issue:** `GnetPartnerForm.tsx` builds a `GnetPartnerTestPreview` object by hand; with the two new interface fields the type check grew from 25 to 26 errors.
- **Fix:** the form maps `reservationsToRestore` and `withTestDriverCount` (0 when absent). Nothing new is shown; plan 100-40 owns the screen.
- **Files modified:** components/admin/gnet/GnetPartnerForm.tsx (two lines, not in the plan's file list)
- **Verification:** 25 errors again; the partner page tests pass.
- **Committed in:** `5888ea2d`

**Total deviations:** 1 auto-fixed (blocking). No scope change.

## Verification

- Task 1: 6 files, 231 tests; the other importers of the bookings route, 9 files, 146 tests. All passed.
- Task 2: 5 files, 297 tests passed.
- Task 3: 4 files, 106 tests passed.
- `npx tsc --noEmit`: 25 errors (baseline, all under tests/). ESLint on the four source files and the changed form: clean.
- `verify` skill during Task 2: PASS for types, lint, related tests and invariants; no i18n in scope; browser check skipped (nothing visible changed, and the screens need an admin session and migration 121).
- The full suite was not run here (the orchestrator runs it between waves).

## Provisional owner choices

- **The restore is reachable from the admin** (recommended option, see plan 100-31). To reverse: drop the restore body from the schema and the route before the apply.
- **In the fallback the page rows are filtered and the totals are not.**
- No new sentence on screen.

## Declared limits

- **Driver switch:** an assignment that commits after the second read is still possible. The window is now a few milliseconds; the trigger of migration 121 covers one of its two directions.
- **Old value:** the write-back takes it to be the opposite of the sent one, which holds because the form sends the switch only when it changed. A stale form that sends the value already stored, crossed with a new trip in the same moment, would write the opposite.
- **Failed second read:** the saved value stays and the only trace is one log line. **Failed write-back:** 500, and the forbidden value stays stored until someone switches it back.
- **SIN-11 is closed for one line only:** the log lines of the assign route and of the calendar writer still print database text, and so does the stops-read line of the list route.
- **KPI cards in the fallback:** they read the rows of one page (limit 100), now without test rows.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for plan 100-40 (restore button, `testTotal`, the two counts) and 100-42 (the sign for `testFilterFallback`).

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The changed files and this summary exist; commits 207502d6, 1e92a406, 303f84a8, 5888ea2d, cc337fd2 and 219ceead exist.
