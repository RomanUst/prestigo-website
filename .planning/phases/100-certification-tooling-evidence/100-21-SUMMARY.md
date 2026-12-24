---
phase: 100-certification-tooling-evidence
plan: 21
subsystem: ui
tags: [gnet, driver-trip-sheet, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-test-flag.ts: isTestBooking and DRIVER_SCREEN_TEXT (plan 100-06); the cabinet's mark (plan 100-20)"
  - phase: 87-driver-trip-sheet
    provides: the trip sheet, its expanded details and completed screen, the token response page
provides:
  - "TEST chip in the trip sheet header (token page and cabinet ride)"
  - "'{reference} · TEST' in the Booking row of the trip details and of the completed summary"
  - "'Booking / Test trip' row on the token response page"
  - "static guard: the exchange log and evidence modules are imported by no driver file, no client page and no component outside components/admin"
affects: [100-23, 100-24, 100-27, 100-29]

estimate:
  tokens: 60000
  tasks: 3
actuals:
  tokens: 6961
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 27a790b390880540152798f0bb570b874c8694f3
plan_head_after: eda43e39702f2da97496ab53d6aefb54dca332bf

tech-stack:
  added: []
  patterns:
    - "A test-only style or wrapper is rendered only for a test trip, so any other trip keeps its exact markup"

key-files:
  created:
    - tests/driver-trip-test-mark.test.tsx
  modified:
    - "app/(internal)/driver/trip/[token]/TripScreenForToken.tsx"
    - "app/(internal)/driver/trip/[token]/TripScreen.tsx"
    - "app/(internal)/driver/trip/[token]/TripDetails.tsx"
    - "app/(internal)/driver/trip/[token]/TripCompleted.tsx"
    - "app/(internal)/driver/response/page.tsx"
    - tests/driver-response-page.test.tsx

key-decisions:
  - "The words are imported from lib/gnet-test-flag.ts (DRIVER_SCREEN_TEXT), as the cabinet plan decided"
  - "The trip sheet header gets its column wrapper only on a test trip"
  - "The cancelled view of the token link ('Booking {reference}') is not marked: neither the plan nor the UI contract names it"

patterns-established:
  - "The admin-only scan matches module names, not paths, so later evidence and log files are covered without editing it"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "A test trip shows the chip TEST under the status badge of the trip sheet header; other trips keep their header"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/driver-trip-test-mark.test.tsx#trip sheet header (S9)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The expanded details and the completed summary of a test trip read '{reference} · TEST' in the Booking row"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/driver-trip-test-mark.test.tsx#Booking row of the trip details (S9), Booking row of the completed summary (S9)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The token response page of a test trip starts its grid with 'Booking / Test trip'; other trips have no such row"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/driver-response-page.test.tsx#test trip mark (D-10)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The trip select gains only is_test; phones, notes, partner changes, cash and stop controls are unchanged"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/driver-trip-test-mark.test.tsx#trip sheet loader (S9); tests/driver-trip-screen.test.tsx and tests/driver-trip-cash.test.ts unchanged"
        status: pass
    human_judgment: false
  - id: D5
    description: "No driver file, client page or non-admin component imports the evidence or exchange modules (direct imports)"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/driver-trip-test-mark.test.tsx#the exchange log and the evidence are admin only (T14, D-25)"
        status: pass
    human_judgment: false
  - id: D6
    description: "The chip fits and reads well in the trip sheet header on a phone (360px Android Chrome, iOS home-screen app)"
    verification: []
    human_judgment: true
    rationale: "No browser or phone check in this plan; belongs to the deploy-day list of plan 100-27"

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 21: TEST mark on the trip sheet and the response page Summary

**The driver's trip sheet (header chip, Booking rows) and the token response page now mark a test trip, read from one added column (bookings.is_test), and a static test keeps the exchange log and evidence modules on the admin side.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T15:45:08Z
- **Completed:** 2026-12-22T15:49:46Z
- **Tasks:** 3
- **Files:** 1 created, 6 modified

## Accomplishments

- The trip select reads `bookings.is_test` (live since migration 107, so safe before 118); the trip view carries `isTest`.
- Header: a neutral `TEST` chip (`data-testid="driver-test-mark"`) under the status badge, visible collapsed and expanded, on the token page and the cabinet ride.
- Expanded details and in-session completed summary: the Booking row reads `{reference} · TEST`.
- Response page: `Booking / Test trip` is the first row of the detail grid of a test trip.
- Phone timing, notes, the partner change block, cash and stop controls are not touched.

## Task Commits

1. **Task 1 (tracer): trip sheet header** - `92a932a4` (test), `d25c8237` (fix)
2. **Task 2: Booking rows** - `24630409` (test), `c7981c2b` (fix)
3. **Task 3: response page and static scan** - `68a3ea43` (test), `eda43e39` (fix)

Tracer gate: the Task 1 verify was re-run after its commit (174 of 174 passed) before the expansion tasks.

## Verification

- 58 test files (every `tests/driver-*` file, every test that mentions the changed files, and the colour guard): 1900 of 1900 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in driver files or in the two changed test files.
- ESLint on the five source files and the two test files: clean.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug in the plan's assertion] The select case pins the previous select instead of the cabinet's forbidden patterns**
- **Found during:** Task 1
- **Issue:** the plan asks to assert the trip select against the forbidden patterns of the cabinet loaders (`payment_`, `client_last_name`, ...). The trip select already names `payment_mode`, `payment_state`, `payment_amount_minor`, `payment_currency` and `client_last_name` (Phases 87 and 89), so that assertion can never pass.
- **Fix:** the case removes `, is_test` and requires the exact previous select string, plus no `client_phone`, `client_email`, `deposit`, `amount_eur` or `price`.
- **Files modified:** tests/driver-trip-test-mark.test.tsx
- **Committed in:** `92a932a4`

**Total deviations:** 1 (test wording only). No scope change.

The static scan also refuses the `TEST_SENDER_LABEL` identifier in driver files, so the words cannot arrive through the constant.

## TDD Gate Compliance

Each task has a `test(100-21)` commit before its `fix(100-21)` commit, and each RED run failed on assertions. In RED these passed by design: the "trip that is not test" header case, the not-test rows of Task 2, the not-test page cases and the static scan (a guard for later changes).

## Provisional owner choices

1. **Cancelled trip link:** when a test trip is cancelled, the old trip link still shows "Booking {reference}" without `TEST`. Kept as is (not named by the plan or the UI contract). Alternative: add `· TEST` there too (one more column read in that path is already in place, so it is a small change in `InvalidTripLinkView`).

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- With plan 100-20, all five driver surfaces of D-10 carry the mark.
- Plans 100-23, 100-24 and 100-29: the scan in `tests/driver-trip-test-mark.test.tsx` fails if `GnetEvidenceSection`, `GnetExchangeList`, `GnetExchangeLogPanel`, `lib/gnet-exchange-read` or `lib/gnet-exchange-writer` is imported by a driver file, a page under `app/[locale]` or a component outside `components/admin`.
- Deploy-day check (plan 100-27): the header chip at 360px on Android Chrome and in the iOS home-screen app.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The seven changed files and the six task commits exist; no commit deletes a file.
