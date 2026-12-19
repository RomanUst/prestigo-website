---
phase: 98-chauffeur-vehicle-closing-charges
plan: 07
subsystem: api
tags: [assignment, fleet, gnet, api, security, vitest]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: migration 113 (driver_assignments.vehicle_id, drivers.default_vehicle_id, released_at), lib/fleet.ts class rule and labels, lib/fleet-vehicle.ts loadCurrentAssignment, push engine reading the vehicle fresh (98-05)
provides:
  - POST assign with vehicle_id (default pre-fill, class rule, partner rules, update push after a release)
  - PATCH /api/admin/bookings/[id]/vehicle (in-place vehicle change with GNet update and driver push)
  - GET assignment with vehicle_id, embedded fleet vehicle and booking class/source/status/driver
  - driver create/update with default_vehicle_id; vehicle_info and vehicle_plate no longer written
affects: [98-08, 98-11, 98-12, 98-13, 98-14, 98-15, 98-16, 98-17]

actuals:
  tokens: 17900
  tasks: 3
  commits: 3
plan_head_before: 64f75221f8e874611f115a470995b65df1cd8d73
plan_head_after: e5ca0b98723380c5cd4646d1c9ab29aa13034d33

tech-stack:
  added: []
  patterns:
    - "The assign route is the single writer of a new assignment; a vehicle-only change updates the newest assignment row in place and never inserts"
    - "A default vehicle is a convenience (dropped silently when switched off or too low a class); an id the office chose is refused with a 422 code"

key-files:
  created:
    - app/api/admin/bookings/[id]/vehicle/route.ts
    - tests/admin-assign-vehicle.test.ts
    - tests/admin-vehicle-change.test.ts
  modified:
    - app/api/admin/bookings/[id]/assign/route.ts
    - app/api/admin/bookings/[id]/assignment/route.ts
    - app/api/admin/drivers/route.ts
    - app/api/admin/drivers/[id]/route.ts
    - tests/admin-assign-gnet.test.ts
    - tests/admin-assignment.test.ts
    - tests/admin-drivers.test.ts
    - tests/driver-cabinet-assign-email.test.ts

key-decisions:
  - "An absent vehicle_id takes the driver's default only when it is active and allowed for the booked class; an unusable default falls back to no vehicle (partner then answers vehicle_required, site books with null)"
  - "Order of refusals in assign: closed booking, vehicle_not_found, vehicle_inactive, vehicle_class_not_allowed, vehicle_required, driver_phone_missing"
  - "Vehicle route: the partner null refusal runs before the unchanged check, so a partner trip with a legacy empty vehicle cannot be 'confirmed' as unchanged by sending null"
  - "The post-release GNet update is planned inside the first-assign branch only when a delivered or sending ASSIGNED status row exists; a failing ledger read is logged and never fails the assignment"

requirements-completed: [STAT-04, STAT-05, STAT-07]

coverage:
  - id: D1
    description: "Assign with a vehicle: default pre-fill, class rule, partner needs vehicle and driver phone, same-insert write"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/admin-assign-vehicle.test.ts (25 cases)"
        status: pass
      - kind: unit
        ref: "tests/admin-assign-gnet.test.ts, tests/admin-assignment.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Partner driver without a phone is refused before any insert"
    requirement: STAT-04
    verification:
      - kind: unit
        ref: "tests/admin-assign-vehicle.test.ts (driver_phone_missing: empty, spaces, null)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Vehicle change in place with GNet update and driver push; no insert; audit row"
    requirement: STAT-07
    verification:
      - kind: unit
        ref: "tests/admin-vehicle-change.test.ts (22 cases, insert counter asserted zero in every case)"
        status: pass
    human_judgment: false
  - id: D4
    description: "No driver route can change the trip vehicle"
    requirement: STAT-07
    verification:
      - kind: command
        ref: "! grep -rln vehicle_id app/api/driver (prints nothing)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Assignment read shape for the dialog; driver cards point at a default vehicle"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/admin-assignment.test.ts (Test 7b), tests/admin-drivers.test.ts (default_vehicle_id cases)"
        status: pass
    human_judgment: false
  - id: D6
    description: "A vehicle change reaches GNet and the driver after ASSIGNED was delivered, end to end"
    requirement: STAT-07
    verification: []
    human_judgment: true
    rationale: "The routes are tested at the push seam; the ledger planning is covered by 98-05 over a ledger double. The live proof (real GNet sandbox call, real web push) happens in plan 98-17"

duration: 12min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 07: Assignment API with vehicles Summary

**The assign route now writes a server-validated vehicle in the same insert (default pre-fill, upgrade-only class rule, partner trips need a vehicle and a driver phone), a new PATCH route swaps the car of a running trip in place with a GNet update and a driver push, and the assignment read and driver cards know about fleet vehicles.**

## Performance

- **Duration:** about 12 min
- **Completed:** 2026-12-19
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files created:** 3, modified: 8

## Accomplishments

- `POST /api/admin/bookings/[id]/assign` takes `{driver_id, vehicle_id?: uuid | null}` (400 on schema failure, as before). The driver is read with `phone, default_vehicle_id`. After the closed-booking gate the vehicle is resolved (absent key = default, explicit null = none), read from `fleet_vehicles` and checked with `isVehicleAllowedForBooking` against `bookings.vehicle_class`. Codes: `vehicle_not_found`, `vehicle_inactive`, `vehicle_class_not_allowed` (explicit id only), `vehicle_required` (partner without a usable vehicle), `driver_phone_missing` (partner, phone empty/whitespace/null). The insert is `{booking_id, driver_id, vehicle_id}`; the response assignment gains `vehicle_id`.
- First assign of a partner booking: when the ledger already holds a delivered or sending ASSIGNED status row (booking came back after a D-05 release) the route also schedules `pushGnetForTransition({kind:'update', status:'assigned', logTag:'[assign:gnet-after-release]'})`. The reassign branch is unchanged apart from the vehicle on the new row and keeps its single `[assign:gnet-reassign]` update.
- `PATCH /api/admin/bookings/[id]/vehicle` (new, nodejs, force-dynamic, strict body `{vehicle_id: uuid | null}`, 2 KB cap): refuses closed bookings (`booking_closed`), no current assignment (`no_assignment`), partner null (`vehicle_required`), then answers `200 {ok, unchanged:true}` for the vehicle already set, otherwise the not-found / inactive / class refusals. The change is one `UPDATE driver_assignments SET vehicle_id ... WHERE id = current assignment`, never an insert (the driver's accept state and offer email are untouched). An audit row `{field:'vehicle', old/new = vehicleShortLabel or '-', operator_id}` is written (failure logged, never fails the answer). Partner: `after()` update push `[vehicle:gnet-update]` with the booking's own status. New vehicle set: `sendDriverPush` `{title 'Vehicle changed', body '{ref}: {Make} {Model}, {PLATE}. Open the trip to check.', url '/driver/rides', tag 'vehicle-changed-{bookingId}'}`. No driver email.
- `GET /api/admin/bookings/[id]/assignment` returns the newest row with `vehicle_id` and the embedded `fleet_vehicles(...)`, plus `booking: {vehicle_class, booking_source, status, driver_id}`.
- Driver create/update routes: `default_vehicle_id: uuid | null` (unknown 422 `vehicle_not_found`, switched off 422 `vehicle_inactive`, null clears); `vehicle_info` and `vehicle_plate` are gone from schemas and writes (a body that still carries them has them stripped).

## Task Commits

1. **Task 1 (tracer): assign with a vehicle, partner rules, post-release update** - `00e91448` (security)
2. **Task 2: change the vehicle of a running trip in place** - `87d4e245` (security)
3. **Task 3: assignment read with vehicle; driver API default vehicle** - `e5ca0b98` (security)

## Tracer gate

After Task 1 the tracer verify (`npx vitest run tests/admin-assign-vehicle.test.ts tests/admin-assign-gnet.test.ts tests/admin-assignment.test.ts tests/driver-cabinet-assign-email.test.ts`, automated only) was green (87 tests); expansion continued.

## Verification

- `npx vitest run` on the seven route test files (the six named by the plan plus `tests/admin-bookings-status-gates.test.ts`, which imports the assign route): 140 passed.
- `npx eslint --quiet` on the three routes, `app/api/admin/drivers` and the four touched test files: clean.
- Filtered `tsc --noEmit` (grep on the touched paths): no errors.
- Acceptance greps: assign route holds `vehicle_required`, `driver_phone_missing`, `vehicle_class_not_allowed`, `vehicle_inactive`, `'[assign:gnet-after-release]'`; vehicle route holds `'[vehicle:gnet-update]'` and `'Vehicle changed'`; `grep -nE 'vehicle_info|vehicle_plate'` on both driver routes prints nothing; `grep -rln vehicle_id app/api/driver` prints nothing; assignment select contains `fleet_vehicles(`.

## Deviations from Plan

**1. [Rule 3 - Blocking] `tests/driver-cabinet-assign-email.test.ts` expectation**
- **Found during:** Task 1 verify
- **Issue:** the plan's verify command runs this file, and one case compared the assign response `assignment` object exactly; it now also carries `vehicle_id`.
- **Fix:** the expectation gained `vehicle_id: null` (a site booking without a vehicle). File was not in `files_modified`.
- **Commit:** `00e91448`

**2. [Rule 1 - Test harness] `makeFullAssignMock` in `tests/admin-assignment.test.ts` made table-based**
- The helper dispatched on call order; the assign route now also reads `fleet_vehicles` and the `gnet_status_pushes` ledger for partner first-assign, which shifted the order. Same semantics, keyed by table. Tests A, B, E, F (site, call-order based, no vehicle) are untouched.

**3. [Scope note] Old driver CRUD plate tests replaced**
- The DCAB-03 `vehicle_plate` tests in `tests/admin-drivers.test.ts` asserted behaviour the plan removes (D-02); they were replaced by default-vehicle tests plus two "free-text columns never written" tests.

**Total deviations:** 1 blocking (one test expectation), 2 test-harness/scope notes. **Impact:** none on the contracts.

## Issues Encountered

None.

## PENDING for the orchestrator

- The admin UI still sends `vehicle_info` / `vehicle_plate` from `components/admin/DriverForm.tsx` and `DriversTable.tsx`. The routes now strip them silently (no error), so nothing breaks, but the form fields do nothing until the UI plans (98-11 and later) replace them with a default-vehicle picker. A PATCH body carrying only the old keys yields an empty update (legacy behaviour for an empty body).
- Live proof that a vehicle change reaches GNet (`[vehicle:gnet-update]`) and the driver (web push) belongs to plan 98-17 (needs migrations 113-115 live and the GNet sandbox). No Supabase MCP here, nothing needed for this plan.

## Known Stubs

None.

## Threat Flags

None. T-98-18 (class and active rules enforced on the server in assign, vehicle and driver routes, a test per refusal), T-98-19 (only `/api/admin` routes write `vehicle_id`, grep gate on `app/api/driver` prints nothing), T-98-20 (existing middleware Origin check under `/api/admin`), T-98-21 (audit row field `vehicle` with `operator_id`) are all covered.

## Self-Check: PASSED

- Created files present: `app/api/admin/bookings/[id]/vehicle/route.ts`, `tests/admin-assign-vehicle.test.ts`, `tests/admin-vehicle-change.test.ts`.
- Commits `00e91448`, `87d4e245`, `e5ca0b98` exist on `docs/97-context`; measured `commits: 3` from the plan ledger (`64f75221..e5ca0b98`).
