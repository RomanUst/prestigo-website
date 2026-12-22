---
phase: 100-certification-tooling-evidence
plan: 20
subsystem: ui
tags: [gnet, driver-cabinet, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-test-flag.ts: isTestBooking and DRIVER_SCREEN_TEXT (plan 100-06)"
  - phase: 94-driver-cabinet
    provides: offers, rides and closed ride screens with explicit column gates
provides:
  - "isTest on OfferView, RideRowView and RideSummary, read from bookings.is_test"
  - "TEST mark on the driver's offer card, ride row (with the name prefix) and closed ride summary"
affects: [100-21, 100-27]

estimate:
  tokens: 60000
  tasks: 3
actuals:
  tokens: 3449
  tasks: 3
  commits: 6
commits: 6
plan_head_before: b5088d4155374f3921d7886d540befa6216f519e
plan_head_after: 355c1fa77b7106df86a89ec4ed66c72d1c02f66a

tech-stack:
  added: []
  patterns:
    - "Driver view types carry the test flag as an optional boolean; a missing field means not test"

key-files:
  created:
    - tests/driver-test-mark.test.tsx
  modified:
    - lib/driver-cabinet/offers.ts
    - lib/driver-cabinet/rides.ts
    - lib/driver-cabinet/ride-detail.ts
    - components/driver/OfferCard.tsx
    - components/driver/RideList.tsx
    - components/driver/ClosedRideView.tsx
    - tests/driver-cabinet-rides.test.ts
    - tests/driver-cabinet-offers.test.ts

key-decisions:
  - "The mark's words are imported from lib/gnet-test-flag.ts (DRIVER_SCREEN_TEXT), not kept as local constants; the isolation scan accepts the import"
  - "The 'Test trip, ' name prefix is added by the ride row component; the loader's accessibleName stays the trip itself"
  - "The ride row's badge line gets flex-wrap and gap only on a test ride, so a ride that is not test keeps its exact markup"

patterns-established:
  - "tests/driver-test-mark.test.tsx fails if a driver file imports an admin component other than StatusBadge, or anything named evidence or exchange"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "A test ride row shows the TEST chip and its link name starts with 'Test trip, '; other rows are unchanged"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/driver-test-mark.test.tsx#ride row (S9)"
        status: pass
      - kind: unit
        ref: "tests/driver-cabinet-rides.test.ts#selects bookings.is_test and maps it to isTest"
        status: pass
    human_judgment: false
  - id: D2
    description: "A test offer card shows the TEST chip above the day label; nothing else on the card changes"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/driver-test-mark.test.tsx#offer card (S9)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The closed summary of a test ride reads '{reference} · TEST' in its Booking row"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/driver-test-mark.test.tsx#closed ride summary (S9)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The loader selects name no money, contact or last-name column, and no admin evidence or exchange component reaches a driver file"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/driver-cabinet-rides.test.ts, tests/driver-cabinet-offers.test.ts, tests/driver-cabinet-security.test.ts, tests/driver-test-mark.test.tsx"
        status: pass
    human_judgment: false
  - id: D5
    description: "The chip fits and reads well on a phone (360px Android Chrome, iOS home-screen app)"
    verification: []
    human_judgment: true
    rationale: "No phone and no browser check in this plan; on the deploy-day list of plan 100-27"

duration: 3min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 20: TEST mark in the driver cabinet Summary

**The driver's offer card, ride row and closed ride summary now mark a test trip, read from one added column (bookings.is_test) in three loaders.**

## Performance

- **Duration:** about 3 min
- **Started:** 2026-12-22T06:06:10Z
- **Completed:** 2026-12-22T06:08:49Z
- **Tasks:** 3
- **Files:** 1 created, 8 modified

## Accomplishments

- The three cabinet loaders select `bookings.is_test` (live since migration 107, so safe before 118) and expose it as `isTest`.
- Offer card: a neutral `TEST` chip on its own line above the day label.
- Ride row: the chip in the badge line, and the link name starts with `Test trip, `.
- Closed ride summary (completed, cancelled, no-show): the Booking row reads `{reference} · TEST`.
- Phone timing, note visibility, list order, emails and pushes are not touched.

## Task Commits

1. **Task 1 (tracer): ride row** - `8d6ca3f9` (test), `6ec155b1` (fix)
2. **Task 2: offer card** - `ea1cfe86` (test), `ff77622b` (fix)
3. **Task 3: closed ride summary** - `8efb6f09` (test), `355c1fa7` (fix)

Tracer gate: the Task 1 verify was re-run after its commit (56 of 56 passed) before the expansion tasks.

## Verification

- All 14 test files that mention the changed modules or components: 297 of 297 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in driver files.
- ESLint on the changed source files and the new test: clean.

## Label constants

Imported from `lib/gnet-test-flag.ts` (`DRIVER_SCREEN_TEXT`, and `isTestBooking` in the loaders). The module has no imports, and `tests/driver-cabinet-isolation.test.ts` passes with it.

## Decisions Made

See `key-decisions`. The UI contract says the badge line becomes a wrapping flex line; the plan says a ride that is not test has exactly today's markup. Both hold because the two extra style properties are set only on a test ride.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] One existing exact-shape expectation gained the new field**
- **Found during:** Task 2
- **Issue:** the plan expects existing tests to stay unchanged and also expects `isTest` to be `false` when the column is missing. `tests/driver-cabinet-offers.test.ts` compares the whole offer object with `toEqual`, which does not accept an extra `false` field.
- **Fix:** added `isTest: false` to that expected object (one line). The three UI tests the plan names pass unchanged.
- **Files modified:** tests/driver-cabinet-offers.test.ts
- **Committed in:** `ea1cfe86`

**Total deviations:** 1 auto-fixed (1 blocking). No scope change.

## TDD Gate Compliance

Each task has a `test(100-20)` commit before its `fix(100-20)` commit, and each RED run failed on assertions. The import-scan case of Task 3 passed in RED by design (it guards against a later change).

## Provisional owner choices

1. **UI choice 11:** the mark is on the driver screens that show the trip; driver emails and pushes get no new word. Alternative: also put `TEST` into the test driver's emails and pushes.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- A live test ride opened from the list or from the trip link shows the trip sheet and the token response page, which this plan does not touch: plan 100-21 marks them. Until then only the three surfaces above carry the mark.
- `RideSummary.isTest` keeps the field name plan 100-21 expects.
- Deploy-day check (plan 100-27): the chip at 360px on Android Chrome and in the iOS home-screen app.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The nine changed files and the six task commits exist; no commit deletes a file.
