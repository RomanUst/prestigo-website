---
phase: 100-certification-tooling-evidence
plan: 10
subsystem: security
tags: [gnet, driver, admin-ui, security, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "migration 118 (plan 100-01, not applied): drivers.is_test; the meaning of a live assignment (gnet_current_assignment, migration 116)"
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-test-flag.ts (plan 100-06): TEST_DRIVER_LABEL, TEST_DRIVER_HELPER, DRIVER_SWITCH_REFUSAL, isTestBooking"
provides:
  - "driver create and update routes accept one optional boolean is_test"
  - "A-06 rule in the update route: 422 driver_has_real_trips and 422 driver_has_test_trips"
  - "Test driver switch on the driver form (id driver-is-test) and the Test driver chip in the Drivers table (driver-test-{id})"
affects: [100-16, 100-26, 100-27, 100-28]

estimate:
  tokens: 60000
  tasks: 3
actuals:
  tokens: 5500
  tasks: 3
  commits: 6
commits: 6
plan_head_before: e9439f22e978e3d75589086288cf347573bbbf55
plan_head_after: 5c974b3482c8b36558e7c391d1fb60c648b2b658

tech-stack:
  added: []
  patterns:
    - "A column of an unapplied migration is written only when the request carries it, and the form sends it only when it changed"

key-files:
  created: []
  modified:
    - app/api/admin/drivers/route.ts
    - app/api/admin/drivers/[id]/route.ts
    - components/admin/DriverForm.tsx
    - components/admin/DriversTable.tsx
    - tests/admin-drivers.test.ts
    - tests/admin-driver-cabinet-ui.test.tsx

key-decisions:
  - "A-06 is kept in both directions: the switch cannot go on while the driver holds a live trip that is not test, nor off while he holds a live TEST reservation"
  - "The route reuses pickTripAssignment of lib/fleet.ts, the TypeScript form of gnet_current_assignment, so a live assignment means the same thing as in migration 116"
  - "A failed trip read answers 500 and writes nothing (the gate fails closed)"

patterns-established:
  - "A refusal of the switch is matched by its error code and shown with the shared sentence, not with the server's message text"

requirements-completed: []

coverage:
  - id: D1
    description: "The driver routes accept is_test and refuse a switch that would break the Test driver rule"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/admin-drivers.test.ts#Phase 100 (D-08, A-06): the Test driver flag of the driver routes"
        status: pass
    human_judgment: false
  - id: D2
    description: "The Test driver switch on the driver form, sent only when changed, with the refusal under it"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/admin-driver-cabinet-ui.test.tsx#DriverForm Test driver switch (S7)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The neutral Test driver chip after the name in the Drivers table"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/admin-driver-cabinet-ui.test.tsx#DriversTable Test driver chip (S7)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The look of the switch and the chip in a browser, and the trip read against the real database"
    requirement: CERT-01
    verification: []
    human_judgment: true
    rationale: "No browser and no database in this run; the nested trip read has only run against a test double"

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 10: Test driver switch Summary

**The office can mark a driver as "Test driver" on his form; the driver API refuses the change while it would put a test driver on a real trip or leave a real driver on a TEST reservation, and the Drivers table shows the chip.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T05:43:26Z
- **Completed:** 2026-12-22T05:48:00Z
- **Tasks:** 3
- **Files modified:** 6

## Accomplishments

- `POST /api/admin/drivers` and `PATCH /api/admin/drivers/[id]` accept one optional boolean `is_test`. Existing status codes are unchanged; a non-boolean is a 400 like other invalid fields.
- The update route enforces A-06 before it writes. The whole save is refused, so no other field of the same request is written either.
- The driver form has the switch after Default vehicle (native checkbox, `role="switch"`, helper linked by `aria-describedby`, 44px row), saved with the form's own button.
- The Drivers table shows the grey chip `Test driver` after the name.

## New error codes

| Status | Code | When | Sentence shown |
|---|---|---|---|
| 422 | `driver_has_real_trips` | switch ON while he holds a live assignment on an unfinished booking that is not test | This driver has trips that are not test. Finish or reassign them first. |
| 422 | `driver_has_test_trips` | switch OFF while he holds a live assignment on an unfinished TEST reservation | This driver is on TEST reservations. Reassign them first. |

Both answers carry `message` with the same sentence.

## Deploy order

**The Test driver switch needs migration 118.** Before the apply the drivers list has no `is_test`, the switch shows off, and saves that do not touch it work as before. Turning it on before 118 passes the trip check and then fails with `DB update failed` (500); nothing is written.

The order on deploy day stays: flag the sender first, then the test driver.

## Task Commits

1. **Task 1 (tracer): driver routes** - `cd1801e9` (test), `ff7f317d` (security)
2. **Task 2: switch on the driver form** - `162c6b23` (test), `d8b53eff` (fix)
3. **Task 3: chip in the Drivers table** - `15b6502c` (test), `5c974b34` (fix)

The tracer verify was run again after the route commit (29/29) before the two screen tasks started.

## Provisional owner choices

Built as the plan says; the owner has not confirmed them.

- **D-08:** only a driver marked Test driver takes a test reservation; the mark is a switch on his form.
- **A-06, both directions kept:** ON is refused while he holds a live real trip, OFF while he holds a live TEST reservation.
- **UI choice 9:** the switch is saved with the driver form, with no confirm step. The alternative was a confirm step that lists the driver's open trips.
- **UI choice 1:** the chip uses the grey (`neutral`) family.

## Decisions Made

- The route restates "live assignment" with `pickTripAssignment` of `lib/fleet.ts`, which is the same rule as `gnet_current_assignment` of migration 116 (100-01 summary). One query reads the driver's open rows with each booking and all of that booking's assignments.
- The query filters (his rows, not declined, not released, unfinished bookings) only bound the answer; the rule is applied again in code. Without the bound, years of finished rows could reach the row limit of one answer and hide a live trip.

## Deviations from Plan

None - plan executed as written.

## Notes for later plans

- **100-26:** the trip read (a booking embed with its assignments nested inside) has only run against a test double. After deploy, try the switch on a real driver with an open real trip: it must answer 422, not 500. A 500 means the read failed; nothing is written then. The read uses only live columns, so it can be checked before 118 is applied.
- **100-27 (owner):** a past trip that was never set to completed, cancelled or no-show still counts as open and blocks the switch. If the test driver has such old trips, close or reassign them first.
- **Known limit:** an assignment made between the trip check and the write of the flag is not seen. The send-time guard of plans 100-09 to 100-15 keeps a real driver silent about a test trip, and the assignment trigger of 118 applies to every later assignment.

## Issues Encountered

- The executor protocol allows commits in a linked worktree only on `agent-*` branches. This run was sequential in the pinned checkout on `docs/97-context`, as the orchestrator ordered, so that rule for parallel agents was not applied. The branch is not protected.
- CERT-01 is shared with later plans of the phase, so it is left open in REQUIREMENTS.md.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Verification

- `npx vitest run tests/admin-drivers.test.ts tests/admin-driver-cabinet-ui.test.tsx tests/admin-no-hardcoded-colors.test.ts`: 3 files, 91 tests passed.
- The 14 test files that mention the driver form, the table or the driver routes: 510 tests passed.
- `npx tsc --noEmit`: 25 errors, the base count, all in `tests/`. ESLint on the six changed files: clean.
- Not checked (no browser): the look of the switch and the chip. It is on the deploy-day list of plan 100-27.

## Self-Check: PASSED

The six changed files and the six task commits were checked to exist (see the commit list above).
