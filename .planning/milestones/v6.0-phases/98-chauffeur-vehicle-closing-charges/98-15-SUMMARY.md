---
phase: 98-chauffeur-vehicle-closing-charges
plan: 15
subsystem: driver-cabinet
tags: [driver-cabinet, fleet, vitest]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: migration 113 (drivers.default_vehicle_id, driver_assignments.released_at) written; lib/fleet.ts and lib/fleet-vehicle.ts from plan 98-04
provides:
  - per-ride plate from the ride's own fleet vehicle (RIDE_SELECT with vehicle_id, fleet_vehicles(plate))
  - You tab vehicle and plate from drivers.default_vehicle_id -> fleet_vehicles
  - offersAcceptedPercent that ignores released assignments
  - cabinet fake DB with fleet_vehicles, assignment vehicle_id / released_at, driver default_vehicle_id
affects: [98-16, 98-17, 98-18]

actuals:
  tokens: 9000
  tasks: 2
  commits: 2
plan_head_before: 356b506ee5102081c790e2d2f8c0246f9402b1c6
plan_head_after: 98044d8e773946b9848865b27b811b0c1d86f0a2

tech-stack:
  added: []
  patterns:
    - "Cabinet readers take vehicle data from the fleet record through a PostgREST embed (object or array normalised), never from drivers free text"
    - "Fake cabinet DB resolves the fleet_vehicles embed per parent table: vehicle_id on an assignment, default_vehicle_id on a driver"

key-files:
  created: []
  modified:
    - lib/driver-cabinet/rides.ts
    - lib/driver-cabinet/profile.ts
    - tests/helpers/fake-driver-cabinet-db.ts
    - tests/driver-cabinet-rides.test.ts
    - tests/driver-cabinet-rides-ui.test.tsx
    - tests/driver-cabinet-offers-ui.test.tsx
    - tests/driver-cabinet-you.test.ts
    - tests/driver-cabinet-you-ui.test.tsx

key-decisions:
  - "DriverRidesSource lost its source-level plate; every ride row carries the plate of its own assignment vehicle, 'Pending' when none"
  - "The released-row guard for the lists needs no new code: a released assignment is status declined and loadDriverRides reads pending and accepted only; stats add .is('released_at', null)"

requirements-completed: [STAT-05]

coverage:
  - id: D1
    description: "Each cabinet ride shows the plate of its own assignment vehicle, Pending without one; no drivers.vehicle_plate read"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/driver-cabinet-rides.test.ts (per-ride plates, no vehicle, RIDE_SELECT pin, no drivers select)"
        status: pass
      - kind: unit
        ref: "tests/driver-cabinet-rides-ui.test.tsx (row shows plate, Pending without vehicle)"
        status: pass
    human_judgment: false
  - id: D2
    description: "You tab prints the default vehicle ('Make Model, Colour') and plate; placeholders with no default"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/driver-cabinet-you.test.ts (default vehicle, no colour, no default, PROFILE_SELECT pin)"
        status: pass
      - kind: unit
        ref: "tests/driver-cabinet-you-ui.test.tsx (vehicle text, muted dash and Pending)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A released assignment disappears from the lists and does not lower offersAcceptedPercent"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/driver-cabinet-rides.test.ts (released row never reaches the list)"
        status: pass
      - kind: unit
        ref: "tests/driver-cabinet-you.test.ts (accepted + declined + declined-released = 50, is released_at filter recorded)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Embeds resolve on the real database: assignments.vehicle_id -> fleet_vehicles and drivers.default_vehicle_id -> fleet_vehicles"
    requirement: STAT-05
    verification: []
    human_judgment: true
    rationale: "The in-memory fake resolves embeds by naming convention; PostgREST resolution against live migration 113 happens at the plan 98-17 live check (no Supabase MCP here)"

duration: 9min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 15: Driver cabinet reads the fleet Summary

**The driver cabinet now shows the plate of each ride's own fleet vehicle, the You tab shows the driver's default vehicle from the fleet record, and rides released by a vehicle switch-off stay out of the lists and out of the accepted-offers percentage.**

## Performance

- **Duration:** about 9 min
- **Completed:** 2026-12-19
- **Tasks:** 2 (1 tracer, 1 auto)
- **Files modified:** 8 (2 lib, 1 test helper, 5 test files)

## Accomplishments

- `lib/driver-cabinet/rides.ts`: `RIDE_SELECT` gains `vehicle_id, fleet_vehicles(plate)` on the assignment row (still no forbidden column); `toEntry` computes the plate per row with `plateLabel` (embed normalised from object or array); the `drivers.vehicle_plate` read and `DriverRidesSource.plate` are gone. `RideList.tsx` needed no change: `RideRowView.plate` keeps its shape, so the row still prints the plate and the accessible name still says `plate pending` without one.
- `lib/driver-cabinet/profile.ts`: `PROFILE_SELECT = 'name, phone, email, default_vehicle_id, fleet_vehicles(make, model, color, plate)'`; `vehicleInfo` is `Make Model` plus `, Colour` when present; `plate` goes through `plateLabel`; both are null with no default vehicle, so the You page keeps its dash and `Pending` placeholders (page file unchanged: its labels did not change).
- `getDriverStats` adds `.is('released_at', null)`, so a release (status declined, `released_at` set) is not counted as a declined offer (R12, Pitfall 9). The lists need no new filter: a released row is declined and the loaders read only pending and accepted.
- `tests/helpers/fake-driver-cabinet-db.ts`: new `fleet_vehicles` table, `vehicle_id` / `released_at` on assignment defaults, `default_vehicle_id` on driver defaults (the free-text driver defaults are removed), and the `fleet_vehicles` embed resolves on `vehicle_id` for an assignment and on `default_vehicle_id` for a driver.
- D-08 holds by omission: no control to change the vehicle was added; the You page still says the details are changed by the office.

## Task Commits

1. **Task 1 (tracer): a cabinet ride shows its own car's plate** - `77cb96b9` (feat)
2. **Task 2: You tab default vehicle and stats without released rows** - `98044d8e` (feat)

## Tracer gate

After Task 1 the tracer verify (`npx vitest run tests/driver-cabinet-rides.test.ts tests/driver-cabinet-rides-ui.test.tsx tests/driver-cabinet-offers-ui.test.tsx`, automated only) was green (67 tests); expansion continued. Final run of the plan's five files plus ride-detail, offers, admin-cabinet, session and auth cabinet tests: 265 passed.

## Verification

- Plan verification: rides, rides-ui, you, you-ui and offers-ui test files green.
- `grep -c vehicle_plate lib/driver-cabinet/rides.ts` prints 0; `grep -n "vehicle_info\|vehicle_plate"` over `lib/driver-cabinet/profile.ts` and `rides.ts` prints nothing; `fleet_vehicles(plate)` and `default_vehicle_id` and `.is('released_at', null)` present.
- eslint clean on `lib/driver-cabinet`, the fake DB and the five touched tests; a tsc run filtered to cabinet files reports nothing.

## Deviations from Plan

**1. [Process] Tests written together with the implementation, one commit per task**
- The plan marks both tasks `tdd="true"`; the failing-first state was not committed separately (one commit per task, as the orchestrator asked). Tests assert the new behaviour and the old free-text reads are pinned absent.

**2. [Rule 3 - Blocking] `tests/driver-cabinet-offers-ui.test.tsx` touched**
- Its seed still wrote `vehicle_plate` on a driver; the fake DB no longer defaults that column and the offers path never read it, so the seed was dropped. Not in the plan's `files_modified`; the plan's own verify command runs this file.

**Total deviations:** 1 process note, 1 auto-fixed (test seed). **Impact:** none on the plan's contracts.

## Issues Encountered

None.

## PENDING for the orchestrator

- Live check (plan 98-17, migration 113 live): PostgREST must resolve both embeds, `driver_assignments.vehicle_id -> fleet_vehicles` and `drivers.default_vehicle_id -> fleet_vehicles`. If `drivers` also gets a second foreign key to `fleet_vehicles`, the embed would need a hint (`fleet_vehicles!default_vehicle_id(...)`).
- Out of scope here and left for the plans that own them: the trip sheet (`TripScreenForToken.tsx` still reads `drivers(name, vehicle_info)`; D-11 trip-sheet reader), not in this plan's file list.

## Known Stubs

None.

## Threat Flags

None. T-98-40 holds: release declines the assignment (98-01), so the existing cabinet status filters hide it, and stats exclude released rows.

## Self-Check: PASSED

- All eight modified files present; commits `77cb96b9` and `98044d8e` exist on `docs/97-context`.
- Acceptance criteria re-run: RIDE_SELECT contains `fleet_vehicles(plate)`, no `vehicle_plate` in rides.ts, profile.ts contains `default_vehicle_id` and `.is('released_at', null)`, three-file and five-file test runs pass, grep gate prints nothing.
