---
phase: 98-chauffeur-vehicle-closing-charges
plan: 16
subsystem: ui
tags: [admin, dispatch, fleet, stops, ui, vitest]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: lib/fleet-vehicle.ts attachTripVehicles, lib/fleet.ts labels (98-04); booking_stop_marks table (migration 115, 98-03, live apply is plan 98-17)
provides:
  - trip_vehicle on every row of the bookings list and dispatch routes
  - board card driver line with the assigned car and the amber No vehicle chip
  - bookings list second line (short label, or muted No vehicle) on desktop and mobile
  - read-only Assigned vehicle cell for ended bookings in the detail panel
  - actualArrivedAt / actualLeftAt on stops (times only) and the Actual line in the route section
affects: [98-17, 98-18]

actuals:
  tokens: 7500
  tasks: 3
  commits: 3
plan_head_before: 1bc681b16bf2ef26f3dac888b22750e1937454ae
plan_head_after: 14dea7296ca67f59b671457b9cc64a4108cc3aa5

tech-stack:
  added: []
  patterns:
    - "Enrichment chain stays never-throw: attachTripVehicles wraps the outside of the chain; a failed marks read leaves stops as stored"
    - "Shared predicate lacksVehicle in bookingTypes.ts so the board chip and the list text cannot disagree"
    - "A stop gets mark fields only when a mark exists, so old payloads and old toEqual tests keep their shape"

key-files:
  created:
    - .planning/phases/98-chauffeur-vehicle-closing-charges/deferred-items.md
  modified:
    - app/api/admin/bookings/route.ts
    - app/api/admin/bookings/dispatch/route.ts
    - components/admin/bookingTypes.ts
    - components/admin/dispatch/BoardCard.tsx
    - components/admin/BookingsTable.tsx
    - components/admin/BookingDetailPanel.tsx
    - components/admin/TripRouteSection.tsx
    - lib/booking-stops.ts
    - tests/admin-bookings-dispatch.test.ts
    - tests/dispatch-board.test.tsx
    - tests/booking-detail-panel.test.tsx
    - tests/BookingsTable.test.tsx
    - tests/booking-stops.test.ts
    - tests/trip-route-section.test.tsx

key-decisions:
  - "The No vehicle mark needs trip_vehicle === null (read said no vehicle); a row whose list read carried no trip_vehicle at all (undefined) never shows it"
  - "The list text and the board chip share lacksVehicle, so both skip terminal bookings (a finished trip is not worth a prompt to choose a car)"
  - "The chip is appended last in flagsOf (UI-SPEC: appended), so the 3-shown + +N collapse hides it first when many flags apply; its title still lists it in the +N chip"
  - "Actual stop times are returned as ISO instants and formatted client-side in Prague wall clock with formatPragueTime"

requirements-completed: [STAT-05, STAT-06]

coverage:
  - id: D1
    description: "List and dispatch routes enrich rows with trip_vehicle through attachTripVehicles, after the admin guard, never breaking the list"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/admin-bookings-dispatch.test.ts (assigned vehicle describe: enrichment runs last on stop-enriched rows, no call for a non-admin)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Board card driver line, No vehicle chip (non-terminal, driver, vehicle null), chip cleared when a refetch brings a vehicle"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/dispatch-board.test.tsx (assigned vehicle describe, incl. refetch-after-assignment backstop)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Bookings list second line and Assigned vehicle cell of ended bookings, separate from the Phase 95 Vehicle row"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/BookingsTable.test.tsx (assigned vehicle line, desktop and mobile), tests/booking-detail-panel.test.tsx (Assigned vehicle cell)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Actual stop times in the booking detail for site and partner bookings; marks read selects times only"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/booking-stops.test.ts (select string pinned, failed read leaves stops unchanged), tests/trip-route-section.test.tsx (three line shapes, wait text order, partner)"
        status: pass
      - kind: command
        ref: "! grep -nE 'arrived_lat|left_lat|accuracy' lib/booking-stops.ts"
        status: pass
    human_judgment: false
  - id: D5
    description: "No vehicle next to GNet and Substitution is not clipped at the narrowest board column"
    requirement: STAT-05
    verification: []
    human_judgment: true
    rationale: "UI-SPEC S9 overflow backstop: needs a visual check on deploy day (plan 98-18)"

duration: 11min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 16: Car and actual stop times in the office views Summary

**The dispatch board, the bookings list and the ended-booking detail now name the car of the current assignment (with an amber No vehicle mark for a driver without one), and every stop in the booking detail shows the times the driver tapped at it, read as times only.**

## Performance

- **Duration:** about 11 min
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files:** 14 modified, 1 created (deferred-items.md)

## Accomplishments

- Both list routes wrap the existing enrichment chain with `attachTripVehicles(...)` after the admin guard. Rows carry `trip_vehicle` (the fleet row of the current assignment or `null`); a failed read gives `null` and never a 500.
- `components/admin/bookingTypes.ts`: `AdminTripVehicle`, `AdminBooking.trip_vehicle`, `AdminBookingStop.actualArrivedAt/actualLeftAt`, and the shared `lacksVehicle` + `NO_VEHICLE_HELPER`.
- Board card: driver line reads `{Driver} · {Model} · {PLATE}` with a vehicle, `{Driver} · {Class label}` without; amber chip `data-testid="board-no-vehicle-{id}"` with title `Vehicle not chosen. Open the booking and choose one.` for non-terminal bookings with a driver and no vehicle. Appended last in `flagsOf`.
- Bookings list: muted second line under the class label (`trip-vehicle-line-{id}`), on desktop for site and partner rows and on the mobile card; no new chip.
- Detail panel: terminal bookings get the read-only `Assigned vehicle` cell (full label, or muted `-`); the Phase 95 partner `Vehicle` row is untouched.
- `attachStops` makes one extra `booking_stop_marks` query (only for bookings that have stops) selecting `booking_id, stop_position, arrived_at, left_at`; marked stops get `actualArrivedAt/actualLeftAt`; a failed read leaves stops as stored and logs a fixed line with no id. `TripRouteSection` renders `Actual: at the stop 10:50, left 11:10 (20 min)` or `..., not marked leaving`, below the prepaid wait text for site stops, and on partner stops that keep their waiting text hidden.

## Task Commits

1. **Task 1 (tracer): board card names the car** - `279b2348` (feat)
2. **Task 2: list second line and Assigned vehicle cell** - `51c20ae7` (feat)
3. **Task 3: actual stop times in the booking detail** - `14dea729` (feat)

## Tracer gate

After Task 1 the tracer verify (`tests/admin-bookings-dispatch.test.ts tests/dispatch-board.test.tsx tests/admin-no-hardcoded-colors.test.ts`, automated only, 120 tests) passed; expansion continued. Plan-level verification (six files) 277 tests green.

## Deviations from Plan

**1. [Process] List tests live in tests/BookingsTable.test.tsx**
- The plan lists `tests/booking-detail-panel.test.tsx` for the list render case but allows "the existing list test if one renders BookingsTable". `tests/BookingsTable.test.tsx` is that file and was extended (four cases). Committed with Task 2.

**2. [Rule 1 - interpretation] List "No vehicle" text skips terminal bookings**
- The plan text for the list says "driver set without vehicle"; the UI-SPEC board rule excludes terminal bookings. The list uses the same predicate (`lacksVehicle`) so completed or cancelled history, which includes every pre-Phase-98 assignment, is not littered with `No vehicle`. The ended booking still shows `-` in the Assigned vehicle cell.

**3. [Process] `tests/BookingsTable.test.tsx` has two failures that predate this plan** - see Issues Encountered; logged to `deferred-items.md`, not fixed (out of scope).

**Total deviations:** 1 interpretation, 2 process notes. **Impact:** none on the plan's contracts.

## Issues Encountered

- `tests/BookingsTable.test.tsx`: "cancel dialog for a card_hold booking releases the hold and charges nothing (variant D)" and "cancel dialog for a card booking already paid by card (captured) announces a full refund (88-REVIEW T4)" fail with `Found multiple elements with the role "status"`. Verified to fail the same way with `BookingsTable.tsx` and `BookingDetailPanel.tsx` at their committed HEAD versions, so they are not caused by this plan. Logged in `.planning/phases/98-chauffeur-vehicle-closing-charges/deferred-items.md`. The other 119 tests in that file pass, including the four new ones.

## PENDING for the orchestrator

- Nothing needs the live database for this plan. `booking_stop_marks` is read through the service client; until migration 115 is live (plan 98-17) the marks read fails, logs the fixed line and leaves stops unchanged, so the lists keep working.
- Deploy-day visual check (98-18): S9 overflow of `No vehicle` next to `GNet` and `Substitution` at the narrowest board column (the 3-shown + `+N` collapse applies).

## Known Stubs

None.

## Threat Flags

None. T-98-41 (stop-mark coordinates in list responses) is mitigated: the marks select string is pinned by a test and `! grep -nE "arrived_lat|left_lat|accuracy" lib/booking-stops.ts` prints nothing. T-98-42 (enrichment failure breaking the board) is mitigated: `attachTripVehicles` and the marks read never throw.

## Self-Check: PASSED

- All 14 modified files and deferred-items.md present; commits `279b2348`, `51c20ae7`, `14dea729` exist on `docs/97-context`.
- Acceptance greps: `attachTripVehicles(` in both routes, `trip_vehicle?:` and `board-no-vehicle-` present, `Assigned vehicle` in BookingDetailPanel.tsx, `No vehicle` in BookingsTable.tsx, `booking_stop_marks` in lib/booking-stops.ts, `Actual: at the stop` in TripRouteSection.tsx.
- Plan-level verification: six test files, 277 tests passed; eslint clean on touched files; filtered tsc shows no error in touched files.
