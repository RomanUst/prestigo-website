---
phase: 100-certification-tooling-evidence
plan: 17
subsystem: ui
tags: [gnet, admin-ui, admin-api, test-flag, security, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-02: admin_search_bookings with p_test (migration 118, file only)"
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-06: lib/gnet-test-flag.ts (isTestBooking, parseTestFilter, the words)"
provides:
  - "components/admin/gnet/GnetTestBadge.tsx: the one TEST chip for the list, the board and the booking header"
  - "GET /api/admin/bookings?test=hide|only, mapped to p_test, with one retry without it before migration 118"
  - "Bookings list: the chip in the reference cell and mobile card, the Test bookings filter and its empty state"
  - "KPI cards Today and This week ask with test=hide"
  - "AdminBooking.is_test"
affects: [100-18, 100-19, 100-27]

estimate:
  tokens: 75000
  tasks: 3
actuals:
  tokens: 9327
  tasks: 3
  commits: 7
commits: 7
plan_head_before: e9ede768a925a01edbc0ff2751509447de326b84
plan_head_after: 54b02ca7effd2d0dd61d3bf72fb19379fd7922d1

tech-stack:
  added: []
  patterns:
    - "A new SQL argument is sent only for non-default values, with one retry without it while the migration is not applied"

key-files:
  created:
    - components/admin/gnet/GnetTestBadge.tsx
    - tests/gnet-test-badge.test.tsx
    - tests/bookings-test-filter.test.tsx
  modified:
    - app/api/admin/bookings/route.ts
    - components/admin/BookingsTable.tsx
    - components/admin/BookingsWorkspace.tsx
    - components/admin/bookingTypes.ts
    - tests/admin-bookings.test.ts
    - tests/admin-bookings-kpi-decoupling.test.tsx

key-decisions:
  - "GnetTestBadge takes booking, testId and an optional style; the 8px left margin is the list's default, other places override it"
  - "test=hide reaches the URL of both KPI requests before limit=100, so the helpers that recognise them by their ending still work"

patterns-established:
  - "The 32px chips of the list filter bar take their look from filterChipStyle(isActive)"

requirements-completed: []

coverage:
  - id: D1
    description: "TEST chip beside the reference in the list row and the mobile card, after the GNet badge, never in the Status cell"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/bookings-test-filter.test.tsx (T1, T2, T3); tests/gnet-test-badge.test.tsx"
        status: pass
    human_judgment: true
    rationale: "Styles are asserted in jsdom only; the chip at 1280px and 375px has not been seen in a browser."
  - id: D2
    description: "The list route passes p_test only for hide and only, and retries once without it when the function is not found"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/admin-bookings.test.ts#GET /api/admin/bookings — the test filter"
        status: pass
    human_judgment: true
    rationale: "The database is a test double; that PostgREST answers PGRST202 for the unknown argument is not checked live."
  - id: D3
    description: "Test bookings filter: With test, Hide test, Only test, with page reset, unchanged address and its own empty state"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/bookings-test-filter.test.tsx (T4, T5, T6)"
        status: pass
    human_judgment: true
    rationale: "Wrapping of the filter bar with the new group needs a browser."
  - id: D4
    description: "Both KPI requests carry test=hide whatever the list filter is"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/admin-bookings-kpi-decoupling.test.tsx#both KPI fetches always carry test=hide (T7)"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 17: TEST mark and filter in the bookings list Summary

**The bookings list marks test reservations with a grey TEST chip, can hide or isolate them in SQL through `test=hide|only`, and the two KPI cards never count them.**

## Performance

- **Duration:** about 6 min
- **Started:** 2026-12-22T15:36:38Z
- **Completed:** 2026-12-22T15:42Z
- **Tasks:** 3
- **Files:** 3 created, 6 modified

## Accomplishments

- One shared `GnetTestBadge`, used beside the reference in the desktop row and the mobile card.
- The list route sends `p_test` only for `hide` and `only`; the default call keeps its nine arguments.
- Three chips `With test` / `Hide test` / `Only test`, the `No test bookings` empty state, and `test=hide` on both KPI requests.

## Task Commits

1. **Task 1 (tracer): chip** - `75a8ec93` (test), `ac3de470` (fix)
2. **Task 2: route parameter** - `63cb566b` (test), `cd287378` (security)
3. **Task 3: filter, empty state, KPI cards** - `9092e1ec` (test), `054bcd26` (fix), `54b02ca7` (fix: a comment naming the group, for the plan's artifact check)

Tracer gate: the Task 1 verify was re-run after its commit (36 of 36 passed) before Tasks 2 and 3.

## For plans 100-18 and 100-19

- `GnetTestBadge({ booking, testId, style? })`. It renders nothing unless `booking.is_test === true`.
- The wrapper has `marginLeft: '8px'`. On the board's own row and in the panel header pass `style={{ marginLeft: 0 }}` (the header also needs `flexShrink: 0`).
- `AdminBooking` now has `is_test?: boolean`.

## Deploy order

The Hide test / Only test chips need migration 118 (before it they show unfiltered data; the KPI cards fall back to counting test rows); nothing on the bookings page fails without it. Until the apply, each such request costs two database calls and logs `[admin/bookings] p_test unavailable code=...`.

## Decisions Made

See `key-decisions`. The shared chip style also replaced the identical inline styles of the Future/Past/All, Date Range and trip-type chips; nothing changes on screen.

## Provisional owner choices

Built as the plan says; the owner has not confirmed them.

1. **D-13:** test reservations stay visible in the list by default.
2. **UI choice 1:** the `TEST` chip is grey (neutral family).
3. **UI choice 2:** wording `With test` / `Hide test` / `Only test`, starting on `With test`.
4. **UI choice 3:** the filter belongs to the list only; Board and Calendar always show test reservations.
5. **UI choice 4:** the cards Today and This week never count test reservations.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `AdminBooking` had no `is_test` field**
- **Found during:** Task 1
- **Issue:** the file list of the plan does not name `components/admin/bookingTypes.ts`, but the row type needs the field the chip reads.
- **Fix:** added `is_test?: boolean`. The list rows already carry it after migration 118 (`select b.*`).
- **Committed in:** `ac3de470`

**Total deviations:** 1 auto-fixed. No scope change.

## TDD Gate Compliance

Each task has a `test(100-17)` commit before its implementation commit. The implementation commits are `fix` and `security`, as the plan asks, not `feat`. The RED run of Task 1 used a throwaway component that returned nothing and was never committed, so the failures were assertion failures.

## Verification

- Last scoped run (12 files that import or cover the changed modules): 573 passed, 2 failed. The two failures are the known cancel-dialog cases of `tests/BookingsTable.test.tsx`; that file was not edited.
- After the closing comment edit: the filter, chip and colour-guard tests again, 41 of 41.
- Route: 11 test files that import the list route, 300 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none new. ESLint on the changed files: clean. No price or secret added.
- Not checked (no dev server for executors): the chip and the filter bar at 1280px and 375px - deploy-day list of plan 100-27.

## Requirements

`CERT-01` is not marked complete: sibling plans that declare it are still open (`requirements.ready-ids`: 0 of 1).

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Threats

T-100-76 (allow-list of two words) and T-100-77 (key only for hide and only, one retry, no retry for other errors) are mitigated and tested. T-100-78: the colour guard passes. No new surface outside the threat model.

## Self-Check: PASSED

The three created files and the seven commits exist.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*
