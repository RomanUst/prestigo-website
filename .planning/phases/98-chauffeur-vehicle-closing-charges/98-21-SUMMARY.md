---
phase: 98-chauffeur-vehicle-closing-charges
plan: 21
subsystem: fleet-assignment
tags: [gap-closure, fleet, assignment, calendar]
status: complete

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: pickCurrentAssignment (R11), loadCurrentAssignment, migration 113 fleet_deactivate_vehicle (live)
provides:
  - pickTripAssignment(rows, bookingDriverId) in lib/fleet.ts - one rule for the trip's current assignment without relying on bookings.driver_id
  - loadCurrentAssignment finds the assignment of a pending or unpaid booking (Change vehicle no longer answers 422 no_assignment) (WR-02)
  - the office calendar event takes the Driver line and the Car line from one current row (WR-04)
affects: [98-VERIFICATION gap 3 / truth 9, gap 4 / truth 6]

requirements-completed: [STAT-05, STAT-07]

actuals:
  tokens: 4600
  tasks: 2
  commits: 2
plan_head_before: a049136458d6e4e4bf92d0943ce96b76677ca355
plan_head_after: 4610f09eef7b7e5ac9650eef0f9e2f08abdd3cd4

tech-stack:
  added: []
  patterns:
    - "pickTripAssignment: with a booking driver it is pickCurrentAssignment; without one it is the newest row of the booking, and only when that row is itself live (never 'the newest live row', because a switch-off releases only the newest live row and an older row of an earlier driver would come back)"
    - "The tie rule (created_at instant, raw string, id) lives in one internal function shared by both pickers"

key-files:
  created: []
  modified:
    - lib/fleet.ts
    - lib/fleet-vehicle.ts
    - lib/google-calendar.ts
    - tests/fleet-rule.test.ts
    - tests/fleet-vehicle.test.ts
    - tests/google-calendar-sync.test.ts

key-decisions:
  - "No SQL change and no write of bookings.driver_id for pending/unpaid bookings: it would open the driver trip sheet, the cabinet ride list and the GNet chauffeur block for unconfirmed bookings"
  - "loadCurrentVehicles and attachTripVehicles stay keyed on bookings.driver_id on purpose: the board and list read 'Not assigned' for a booking without a driver, so no car or No vehicle chip appears there"
  - "lib/gnet-push.ts untouched: loadPushDetails still returns before loadCurrentAssignment when bookings.driver_id is empty, so nothing new reaches GNet"
---

# Phase 98 Plan 21: One current-assignment rule for Change vehicle and the calendar (WR-02, WR-04)

The office can now change the vehicle of a pending or unpaid booking that was assigned through the assign route, and the office calendar always names the driver and the car of one and the same assignment.

## What was done

- **Task 1 (tracer), commit 35caf644:** `pickTripAssignment` added to `lib/fleet.ts` (JSDoc explains why the newest row must itself be live). The comparison is factored into `isNewerAssignment`, shared with `pickCurrentAssignment` (behaviour unchanged). `loadCurrentAssignment` no longer returns early without `bookings.driver_id`: it always reads the booking's assignments (one query, same error messages) and picks through `pickTripAssignment`. Comment added on `loadCurrentVehicles` stating the board and list intentionally stay keyed on `bookings.driver_id`. Tests first: a `pickTripAssignment` describe (equals pickCurrentAssignment with a driver; driverless pending row found; released newest row does not bring back an older live row; declined newest row gives null; empty / null rows; tie rule) and, in `tests/fleet-vehicle.test.ts`, the case that pinned the early return replaced by: driverless pending row found with its vehicle, driverless released newest row (with an older live row) gives null, driverless no rows gives null.
- **Task 2, commit 4610f09e:** `syncBookingToCalendar` computes one `pickTripAssignment(assignments, row.driver_id)` row; the driver line is `{name} (accepted)` / `{name} (awaiting acceptance)` from that row and the Car line from its embedded fleet vehicle. The separate first-accepted / first-pending lookups and the `getAcceptedDriver` import are removed. The select string is unchanged. Tests: driver change (Boris pending with S-Class, no Petr, no E-Class), same with Boris accepted, switch-off (older live row A, newest B declined and released, no booking driver: `Driver: not assigned`, no Car, no Petr), declined current driver (`Driver: not assigned`, no Boris, no Car), driverless booking whose only row is live (Boris with his car).

## Verification

- `npx vitest run tests/fleet-rule.test.ts tests/fleet-vehicle.test.ts tests/admin-vehicle-change.test.ts tests/gnet-push.test.ts tests/gnet-push-engine.test.ts` - 5 files, 202 passed.
- `npx vitest run tests/google-calendar-sync.test.ts tests/fleet-rule.test.ts` - 2 files, 91 passed.
- Wider run of every test that touches the changed modules (`tests/fleet-rule`, `fleet-vehicle`, `admin-vehicle-change`, `gnet-push`, `gnet-push-engine`, `google-calendar-sync`, `assign-driver-dialog`, `booking-status-parity`, `admin-bookings-dispatch`, `fleet-wire`, `email`) - 11 files, 394 passed.
- `npx eslint --quiet lib/google-calendar.ts lib/fleet.ts lib/fleet-vehicle.ts tests/fleet-rule.test.ts tests/fleet-vehicle.test.ts tests/google-calendar-sync.test.ts` - clean.
- `npx tsc --noEmit 2>&1 | grep -cE "^(app|lib|components)/"` - 0.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Plan wording vs. code] Calendar description with no current driver reads "Driver: not assigned", not "no Driver line"**
- **Found during:** Task 2 (tests first)
- **Issue:** the plan's behaviour block says "no 'Driver:' line" after a switch-off and for a declined driver. `buildCalendarEvent` always prints `Driver: not assigned` when no driver name is given (existing behaviour, not changed by this plan).
- **Fix:** the two tests assert `Driver: not assigned`, the absence of the removed driver's name and the absence of a Car line, which is the intent of the plan (neither the released nor an older driver is named).
- **Files modified:** tests/google-calendar-sync.test.ts
- **Commit:** 4610f09e

No test outside the plan's list needed a fixture change (grepped `tests/` for `loadCurrentAssignment`, `pickCurrentAssignment`, `syncBookingToCalendar`, `getAcceptedDriver`; the 11-file run above is green).

Behaviour note: the calendar Driver line used to come from any accepted row of the booking; it now comes from the current assignment only. In the normal single-driver case the result is identical.

## Known Stubs

None.

## Threat Flags

None. T-98-52 (stale row fallback), T-98-53 (GNet block for unconfirmed booking: `lib/gnet-push.ts` untouched, gnet-push tests green) and T-98-54 (calendar naming a removed driver) are mitigated by the unit cases above.

## Left open (not in this plan)

IN-01, IN-02, IN-03, IN-05 (needs migration 116), every human / deploy-day check, robot checks FI-13..FI-16. No migration added; migrations 111-115 untouched. Nothing PENDING for the orchestrator (no live-DB step in this plan).

## Self-Check: PASSED

- lib/fleet.ts contains `export function pickTripAssignment` (1), lib/fleet-vehicle.ts and lib/google-calendar.ts use it.
- Commits 35caf644 and 4610f09e exist on docs/97-context; `commits: 2` measured from the ledger base a0491364...
