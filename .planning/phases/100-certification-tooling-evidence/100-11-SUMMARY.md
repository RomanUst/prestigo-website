---
phase: 100-certification-tooling-evidence
plan: 11
subsystem: security
tags: [gnet, driver, notifications, security, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-test-flag-read.ts (plan 100-09): mayNotifyDriver"
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-test-flag.ts (plan 100-06): isTestBooking"
provides:
  - "The send-time rule in the vehicle-change push (vehicle route)"
  - "The send-time rule in the release notices: the push and the 'trip removed' e-mail (lib/fleet-release-notify.ts)"
  - "The send-time rule in the 'accepted' e-mail (lib/driver-accept-email.ts)"
affects: [100-12, 100-15, 100-26]

estimate:
  tokens: 50000
  tasks: 3
actuals:
  tokens: 5000
  tasks: 3
  commits: 6
commits: 6
plan_head_before: caa8eabc5958139ba07c489104c815314ceaf8e6
plan_head_after: 117ef434f39426e655b3cca72f1f524b669fa5b9

tech-stack:
  added: []
  patterns:
    - "A sender that already holds the booking row adds bookings.is_test (migration 107, live) to its select and passes bookingIsTest; drivers.is_test is read only inside mayNotifyDriver"
    - "A notice blocked by the rule counts as done: it does not make the answer of the sender incomplete"

key-files:
  created: []
  modified:
    - app/api/admin/bookings/[id]/vehicle/route.ts
    - lib/fleet-release-notify.ts
    - lib/driver-accept-email.ts
    - tests/admin-vehicle-change.test.ts
    - tests/fleet-release-notify.test.ts
    - tests/admin-fleet-deactivate.test.ts
    - tests/driver-accept-email.test.ts

key-decisions:
  - "A release notice skipped by the test-driver rule leaves complete true, so a partner event is stamped and no catch-up repeats it"
  - "The accepted e-mail asks the rule before logEmail: a notice that is never sent leaves no e-mail log row"

patterns-established:
  - "Skip line of a guarded sender: tag, booking id, code test_booking_real_driver"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "A vehicle change on a test booking sends no push to a real driver; the change is saved and answered as before"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/admin-vehicle-change.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Switching a vehicle off sends a real driver no push and no e-mail about a test trip; the other trips of the call are told"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/fleet-release-notify.test.ts tests/admin-fleet-deactivate.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "An accepted offer on a test booking e-mails only a test driver; the acceptance itself is unchanged"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/driver-accept-email.test.ts tests/driver-offer.test.ts"
        status: pass
    human_judgment: false

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 11: Send-time guard in three driver senders Summary

**A real driver who is still on a booking that became test now gets no vehicle-change push, no "trip removed" push or e-mail and no "accepted" e-mail; a test driver and every real booking are notified as before.**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-22T15:13:45Z
- **Completed:** 2026-12-22T15:17:07Z
- **Tasks:** 3
- **Files modified:** 7

## Accomplishments

- The vehicle route asks `mayNotifyDriver` inside its `after()` block, before the push. The vehicle is saved, the answer and the GNet update are unchanged (D-04).
- `notifyReleasedDrivers` asks once for each released trip, before both the push and the e-mail. The release and the audit rows are unchanged.
- `sendDriverAcceptedTripEmail` answers `'skipped'` for a blocked notice. The acceptance is not touched.
- Each sender has explicit cases for: test booking with a real driver, test booking with a test driver (D-08), real booking, and a failed flag read (the notice is sent).

## Task Commits

1. **Task 1 (tracer): vehicle-change push** - `b18bb720` (test), `e2bb2814` (security)
2. **Task 2: release notices** - `8722916e` (test), `fcd8f407` (security)
3. **Task 3: accepted e-mail** - `9401958e` (test), `117ef434` (security)

Tracer gate: the Task 1 verify was re-run after its commit (51 of 51 passed) before the expansion tasks.

## Files Created/Modified

- `app/api/admin/bookings/[id]/vehicle/route.ts` - `is_test` in the booking select, the rule before the push.
- `lib/fleet-release-notify.ts` - the rule for each released trip.
- `lib/driver-accept-email.ts` - `is_test` in the booking part of the join, the rule before `logEmail`.

## Test files whose fixtures changed

- `tests/admin-vehicle-change.test.ts` - the double serves the `drivers.is_test` read; four new cases.
- `tests/fleet-release-notify.test.ts` - the double serves both one-column flag reads; new cases.
- `tests/admin-fleet-deactivate.test.ts` - the double serves the `bookings.is_test` read.
- `tests/driver-accept-email.test.ts` - the double serves the `drivers.is_test` read; four new cases.

`tests/driver-offer.test.ts` and `tests/admin-assign-vehicle.test.ts` needed no change. No existing assertion was changed.

## Verification

- 17 test files that touch the three senders (the five of the plan, the partner notices, the cabinet offer, security and isolation tests, the flag tests, `tests/gnet-pickup-tz-confinement.test.ts` and others): 521 of 521 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, all in tests/ and none in a changed file. ESLint clean on the seven changed files.
- The rule call is present in all three source files.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The vehicle-route cases went into another test file**
- **Found during:** Task 1
- **Issue:** The plan names `tests/admin-assign-vehicle.test.ts`, but that file tests the assign route. The vehicle route is tested by `tests/admin-vehicle-change.test.ts`.
- **Fix:** The four cases are in `tests/admin-vehicle-change.test.ts`. The plan's verify command was run as well and passes.
- **Committed in:** `b18bb720`

**Total deviations:** 1 auto-fixed (blocking).
**Impact on plan:** None on the code. No scope change.

## TDD Gate Compliance

Each task has a `test(100-11)` commit before its `security(100-11)` commit (`security` instead of `feat`, as the plan requires). Each RED run failed on assertions.

## Note for plan 100-15

`lib/gnet-partner-notify.ts` builds the office alert with `driverNotified: outcome.driverNotice`. That value says what the partner change asked for, not what was sent. When the release notice is skipped by this plan's rule (test booking, real driver), the alert can still say the driver was told. Plan 100-15 guards that module and should set the value through the rule.

## Provisional owner choices

1. **D-09:** the office is not told in the answer of the vehicle change or the vehicle switch-off that a real driver was not notified; only one server log line records it.
2. **Failed flag read:** the notice is sent.
3. **A blocked notice writes no e-mail log row** (same choice as plan 100-09).

## Issues Encountered

The executor's generic worktree check expects an `agent-*` branch. This run is the sequential one on the pinned tree, so the commits are on `docs/97-context` as in the earlier Phase 100 plans (not a protected branch).

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Senders 3 to 5 carry the rule. None of them depends on migration 118: `bookings.is_test` is live, and a failed `drivers.is_test` read allows the notice.
- The release notices now make one extra read for each released trip.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The seven changed files and the six task commits exist.
