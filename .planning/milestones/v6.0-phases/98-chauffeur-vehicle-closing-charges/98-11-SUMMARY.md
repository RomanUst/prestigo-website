---
phase: 98-chauffeur-vehicle-closing-charges
plan: 11
subsystem: ui
tags: [assignment, fleet, admin, ui, vitest]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: assign / vehicle / assignment routes with vehicles (98-07), lib/fleet.ts class rule and labels (98-04), GET /api/admin/fleet and fleet-ui styles (98-10)
provides:
  - AssignDriverDialog (assign / change driver / change vehicle in one Modal)
  - "Driver and vehicle" section with vehicle row, Upgrade / No vehicle chips, Change vehicle / Choose vehicle
  - change-history labels vehicle, fleet_release, gnet_close_correct
affects: [98-12, 98-13, 98-14, 98-17]

actuals:
  tokens: 36000
  tasks: 3
  commits: 2
plan_head_before: deab0b89ff393856796ae858535bcfd581c1d47c
plan_head_after: 26a8de5e1b1dc807c36970572f5981da2de46f03

tech-stack:
  added: []
  patterns:
    - "The dialog body holds all form state and is mounted only while the Modal is open, so every opening starts clean; the outer component keeps only the pending flag that blocks dismissal"
    - "The picker and the server share lib/fleet.ts (orderVehiclesForBooking, isVehicleAllowedForBooking, isUpgrade); a nine-pair parity test is the backstop"

key-files:
  created:
    - components/admin/AssignDriverDialog.tsx
    - tests/assign-driver-dialog.test.tsx
  modified:
    - components/admin/DriverAssignmentSection.tsx
    - components/admin/BookingChangeHistory.tsx
    - tests/DriverAssignmentSection.test.tsx
    - tests/booking-change-history.test.tsx
    - tests/booking-detail-panel.test.tsx
    - tests/admin-driver-cabinet-ui.test.tsx

key-decisions:
  - "Vehicle choice is derived, not stored, until the office touches it: untouched it follows D-09 (Keep the current vehicle when changing driver, else the driver's default when usable, else Choose another for a partner / No vehicle yet for a site booking); a chosen default that stops being usable after a driver change falls back to that automatic choice"
  - "The section loads the assignment, the drivers and the fleet in parallel with independent error handling; the dialog gets a loading flag and keeps its primary disabled until all three are read"
  - "Change vehicle never calls onAssigned (status cannot move); assign and change driver call it with the status the route reports, defaulting to 'assigned'"
  - "In Change vehicle mode the select is the only vehicle control; clearing the vehicle on a site booking is not offered (not in the UI-SPEC)"

requirements-completed: [STAT-05, STAT-07]

coverage:
  - id: D1
    description: "Assign dialog: default preselected, partner rules, site 'No vehicle yet', refusal sentences, pending guard"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/assign-driver-dialog.test.tsx (assign mode, partner booking, loading/errors/submit)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Picker offers exactly what the server rule accepts for all nine class pairs"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/assign-driver-dialog.test.tsx ('class parity' it.each over 9 pairs)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Change driver always asks about the vehicle; Change vehicle PATCHes /vehicle and never calls /assign"
    requirement: STAT-07
    verification:
      - kind: unit
        ref: "tests/assign-driver-dialog.test.tsx (change driver, change vehicle), tests/DriverAssignmentSection.test.tsx (vehicle row and change modes)"
        status: pass
    human_judgment: false
  - id: D4
    description: "History reads Vehicle, Driver and vehicle removed, Corrected close"
    requirement: STAT-07
    verification:
      - kind: unit
        ref: "tests/booking-change-history.test.tsx"
        status: pass
    human_judgment: false
  - id: D5
    description: "Look and spacing of the dialog and the vehicle row in the real admin (light and dark)"
    requirement: STAT-05
    verification: []
    human_judgment: true
    rationale: "Theme-token layout was not opened in a browser in this run; the UI-SPEC visual contract is checked only through DOM tests"

duration: 25min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 11: Assignment dialog and Driver and vehicle section Summary

**One dialog assigns a driver with a car, changes the driver while always asking about the car, or changes the car alone, and offers only vehicles the server's upgrade-only class rule accepts; the booking section now reads "Driver and vehicle" and shows the car with Upgrade / No vehicle marks.**

## Performance

- **Duration:** about 25 min
- **Completed:** 2026-12-19
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files created:** 2, modified: 6

## Accomplishments

- `AssignDriverDialog` (`components/admin/AssignDriverDialog.tsx`): modes `assign`, `change_driver`, `change_vehicle`; driver select (current driver left out in Change driver, partner drivers without a phone disabled with ` (no phone number)`), cabinet line, vehicle fieldset with the radios `Keep the current vehicle (...)`, `Use {name}'s default vehicle (...)` (disabled with the three muted reasons), `Choose another vehicle`, `No vehicle yet` (site only), grouped native select (`{Class} (same class)` then `Upgrade to {Class}`), rule helper per booked class, neutral upgrade line with the partner waiting sentence, change-vehicle helpers, `No active vehicle fits this booking class.` with the Fleet link, refusal-code sentences, `inFlight` ref, dismissal blocked while saving, pending labels `Assigning...` / `Saving...`.
- Assign and Change driver POST `/api/admin/bookings/{id}/assign` with `{driver_id, vehicle_id}` (explicit; null for none; the kept vehicle id for Keep). Change vehicle PATCHes `/api/admin/bookings/{id}/vehicle` with `{vehicle_id}` and never touches the assign route, so the driver's accept state stays.
- `DriverAssignmentSection`: label `Driver and vehicle`; `Not assigned` + `Assign driver` (outline accent); `Reassign` became `Change driver` (neutral outline); vehicle row with full label, neutral `Upgrade` chip, `Change vehicle`; or amber `No vehicle` chip + `Vehicle not chosen.` + `Choose vehicle`; partner trip without vehicle shows `GNet has no vehicle details for this trip. Choose a vehicle to send them.` The three reads (assignment, drivers, fleet) run in parallel; `Copy Trip Link` and the badges are untouched.
- `BookingChangeHistory`: `vehicle: 'Vehicle'`, `fleet_release: 'Driver and vehicle removed'`, `gnet_close_correct: 'Corrected close'`.

## Task Commits

1. **Task 1 (tracer) and Task 2: dialog with all three modes, section with vehicle row** - `03763bc4`
2. **Task 3: change-history labels** - `26a8de5e`

## Tracer gate

The tracer verify (`npx vitest run tests/assign-driver-dialog.test.tsx tests/DriverAssignmentSection.test.tsx tests/admin-no-hardcoded-colors.test.ts`, automated only) was green before the expansion work was committed (42 + 21 + guard).

## Verification

- `npx vitest run` on `assign-driver-dialog`, `DriverAssignmentSection`, `booking-change-history`, `admin-no-hardcoded-colors`, `booking-detail-panel`, `admin-driver-cabinet-ui`, `use-booking-moves`: 252 passed.
- `npx eslint --quiet` on the three components and five test files: clean.
- Filtered `tsc --noEmit` (grep on the touched files): no errors.
- Acceptance greps: dialog imports `orderVehiclesForBooking` and `isVehicleAllowedForBooking` and holds `A partner booking cannot be assigned without a vehicle.`; section holds `Driver and vehicle`, `Change driver`, `Change vehicle`, `Choose vehicle`, the GNet helper line and no `Reassign`; history holds `fleet_release: 'Driver and vehicle removed'`; no `€` in either component.

## Deviations from Plan

**1. [Process] Tasks 1 and 2 committed together**
- The dialog is one component with three modes and the section needs `Change driver` (Task 1) and the vehicle row (Task 2) in the same render, so both were built and tested in one pass; one commit `03763bc4` carries both tasks. The tracer gate was still run before expansion.

**2. [Rule 3 - Blocking] Two callers' tests moved to the dialog flow**
- **Found during:** full run of the section's callers
- **Issue:** `tests/booking-detail-panel.test.tsx` (panel-driven assignment, WR-06) and `tests/admin-driver-cabinet-ui.test.tsx` (cabinet hint, D-18) drove the removed inline driver select.
- **Fix:** both now open the Assign driver dialog and use its driver select; assertions unchanged (status reported by the server, cabinet hint copy). Neither file is in `files_modified`.
- **Commit:** `03763bc4`

**3. [Scope note] `open` prop and `loading` prop added to the dialog**
- The plan's prop list has neither. `open` lets `Modal` return focus to the trigger on close (its effect keys on `isOpen` going false); `loading` carries the "Loading..." and disabled-primary contract of UI S5.

**Total deviations:** 1 blocking (two caller tests), 2 notes. **Impact:** none on the contracts.

## Issues Encountered

None.

## PENDING for the orchestrator

- Visual check in the admin browser (light and dark theme) of the dialog, the radio rows and the vehicle row at 375px and desktop. No preview server was started in this run.
- The Phase 98 driver-card plan must replace the free-text vehicle fields in `DriverForm` / `DriversTable` (98-07 PENDING item, unchanged here); until then default vehicles can only be set through the API.

## Known Stubs

None.

## Threat Flags

None. T-98-32 (picker and server share `lib/fleet.ts`; nine-pair parity test), T-98-33 (vehicle labels and driver names are React text only, no raw HTML sink) are covered.

## Self-Check: PASSED

- Files present: `components/admin/AssignDriverDialog.tsx`, `tests/assign-driver-dialog.test.tsx`, this SUMMARY.
- Commits `03763bc4` and `26a8de5e` exist on `docs/97-context`; measured `commits: 2` from the plan ledger (`deab0b89..26a8de5e`).
