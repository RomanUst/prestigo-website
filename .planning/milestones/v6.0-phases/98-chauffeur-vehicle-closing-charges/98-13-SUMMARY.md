---
phase: 98-chauffeur-vehicle-closing-charges
plan: 13
subsystem: ui
tags: [driver, trip-sheet, stops, geolocation, ui]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: lib/fleet.ts labels and fleet vehicle readers (98-04); stop_mark progress route, lib/stop-marks.ts, geolocation=(self) header (98-09)
provides:
  - driver trip sheet (token page and cabinet ride) reads the assignment's own fleet vehicle instead of free text
  - StopMarks block with arrive / leave taps and position capture
  - loader read of the saved stop marks (times and has-position flags only) while the booking is on board
affects: [98-16, 98-17, 98-18]

actuals:
  tokens: 21000
  tasks: 3
  commits: 3
plan_head_before: 311af0691c9ace5a2cc23e5c7a9788b74e8a7ede
plan_head_after: 6a40cad0

tech-stack:
  added: []
  patterns:
    - "One loader for the token page and the cabinet: the embedded fleet row may arrive as an object or a one-element array and is normalised once (tripVehicle)"
    - "The row changes only after the server answered: the mark time shown is the server's, formatted in the Prague wall clock; saved state merges with refreshed server props by progress"
    - "A position never decides whether a mark is saved: refused, timed-out, absent or hung (12 s hard cap) geolocation sends the mark without geo"

key-files:
  created:
    - app/(internal)/driver/trip/[token]/StopMarks.tsx
    - tests/stop-marks-ui.test.tsx
  modified:
    - app/(internal)/driver/trip/[token]/TripScreenForToken.tsx
    - app/(internal)/driver/trip/[token]/TripScreen.tsx
    - app/(internal)/driver/trip/[token]/TripDetails.tsx
    - tests/driver-trip.test.ts
    - tests/driver-trip-screen.test.tsx
    - tests/driver-cabinet-ride-detail.test.tsx

key-decisions:
  - "TRIP_SELECT puts 'drivers(name), vehicle_id, fleet_vehicles(make, model, color, plate)' at the end, so the cabinet's tripSelect() replacement (anchored on 'tour_description), ') still works unchanged"
  - "The structured prop is trip.vehicle { make, model, colour, plate } | null (DriverVehicle, exported from TripDetails.tsx); the loader returns null when the row has no make, model and plate at all"
  - "The collapsed vehicle line sits in the left column directly under the pickup date (the hourly line's slot is a separate full-width line below the header; the date column is where the UI-SPEC puts it 'under the pickup date')"
  - "A 409 from the progress route also refreshes the server view (the trip moved on, for example the status left on_board), besides showing the save error"
  - "The 8 s getCurrentPosition timeout starts only after the permission prompt is answered in most browsers, so a 12 s hard cap resolves a forgotten prompt to 'no position' and the mark is sent without geo"

requirements-completed: []

coverage:
  - id: D1
    description: "The trip sheet loader selects the assignment's vehicle_id and fleet_vehicles(make, model, color, plate) and drivers(name) only; no free-text driver vehicle column; no amount_eur; the token page still selects no driver_price_czk"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/driver-trip.test.ts, tests/driver-trip-screen.test.tsx (Phase 98 loader describe)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The driver sees the trip's vehicle: collapsed line '{Make} {Model} · {PLATE}', expanded Vehicle row '{Make} {Model}, {Colour}' and plate, or 'Not chosen yet. Ask the office.'; no control to change it"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/driver-trip-screen.test.tsx, tests/driver-trip.test.ts, tests/driver-cabinet-ride-detail.test.tsx"
        status: pass
    human_judgment: false
  - id: D3
    description: "Stops block only while on_board with at least one stop, one button per stop at a time, position requested with {enableHighAccuracy, timeout 8000, maximumAge 0}, mark posted as {action:'stop_mark', stop, event, geo?} with no time, Saving... state with second taps ignored, save error and 429 lines, Saved without position., no money or coordinates on screen"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/stop-marks-ui.test.tsx (25 cases)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Token page and cabinet ride render the same vehicle line and the same Stops block from one loader; saved marks are read only while on_board"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/driver-trip-screen.test.tsx (Phase 98 (98-13) describe)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Location permission states on a real phone (Android Chrome, iOS home-screen app: denied notice, ask hint, marks still saved, iOS may ask again on each launch) and a long vehicle label wrapping on the driver sheet"
    requirement: STAT-06
    verification: []
    human_judgment: true
    rationale: "Needs a device and a render check; planned for deploy day (98-18). The stand-in tests prove the states and the wrapping classes, not the browser prompt."

duration: 22min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 13: Driver sheet vehicle and stop marks Summary

**The driver's trip sheet, on the token page and in the cabinet, now shows the car the office put on that trip (read from the fleet record, display only) and, while the passenger is on board, gives the driver an "At the stop" / "Left the stop" button per stop that saves the server's time and, when the phone allows it, the position.**

## Accomplishments

- **Vehicle (D-02, D-08, D-11):** `TRIP_SELECT` now ends `drivers(name), vehicle_id, fleet_vehicles(make, model, color, plate)`; the free-text driver column is gone from the loader, the screen and the details. A structured `trip.vehicle` prop replaces the old string prop. The collapsed line `{Make} {Model} · {PLATE}` sits under the pickup date; the expanded `Vehicle` row shows `{Make} {Model}, {Colour}` and the plate (weight 500, tabular); with no vehicle the row reads `Not chosen yet. Ask the office.` and the collapsed line is absent. There is no control to change it. An office change reaches an open sheet within the existing 30-second refresh.
- **Stops block (D-15, D-16):** `StopMarks.tsx` renders under the address list only while `view.status === 'on_board'` and the trip has stops, for site and partner bookings alike. Each stop row has one button at a time (`At the stop` with MapPin, then `Left the stop` with Navigation, then `At the stop {HH:MM} to {HH:MM}` with Check). A tap asks the phone position with `{enableHighAccuracy: true, timeout: 8000, maximumAge: 0}`, then posts `{action: 'stop_mark', stop, event, geo?}`. The row changes only after the server answered and shows the server time in the Prague wall clock.
- **Position states:** permission `denied` replaces the hint with the amber location notice; `prompt` or an unsupported query shows the ask hint; `granted` shows the default hint. A missing, refused, timed-out or hung position sends the mark without geo, and the row shows `Saved without position.`.
- **Errors:** a failed request re-enables the button with the role-alert line; 429 shows `Too many taps. Wait a moment and try again.`; a 409 or an `invalid_token` also refreshes the server view.
- **Loader wiring:** `TripScreenForToken` reads the saved marks with `loadStopMarksForDriver` only when the booking is `on_board` and has stops, and passes them as `initialStopMarks`; otherwise nothing is read.

## Task Commits

1. **Task 1 (tracer): the sheet shows the fleet vehicle** - `c4a850fc` (feat)
2. **Task 2: the Stops block with arrive / leave taps and position capture** - `d29fb362` (feat)
3. **Task 3: sheet regression sweep for the cabinet ride detail** - `6a40cad0` (test)

## Tracer gate

The tracer `<verify>` (`npx vitest run tests/driver-trip.test.ts tests/driver-trip-screen.test.tsx tests/driver-cabinet-ride-detail.test.tsx`, automated only, plus the grep gate for the old column and prop) was green (269 tests) after Task 1. Logged: "Tracer verified end-to-end - expanding".

## Verification run

- `npx vitest run tests/driver-trip.test.ts tests/driver-trip-screen.test.tsx tests/stop-marks-ui.test.tsx tests/driver-cabinet-ride-detail.test.tsx tests/admin-no-hardcoded-colors.test.ts tests/driver-trip-cash.test.ts tests/driver-stop-marks.test.ts` - 419 passed.
- `npx eslint --quiet "app/(internal)/driver/trip/[token]"` and the touched test files - clean.
- `npx tsc --noEmit` output filtered to the touched files - no errors.
- Grep gate: no `vehicle_info` or `vehicleInfo` in the three trip files (the cabinet You tab keeps its own profile field name, which belongs to plan 98-15, not this one).
- Threat checks: T-98-36 (no coordinate on the page): the loader returns booleans only and a test asserts no coordinate-like text in the rendered block; T-98-37 (no client clock): the request has no time key, a source gate forbids `Date.now()` / `new Date(` in `StopMarks.tsx`, and a test asserts the posted body has no `time`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] tests/driver-cabinet-ride-detail.test.tsx fixtures moved to the new shape**
- **Found during:** Task 1
- **Issue:** the plan's verify command runs this file, and its fixtures still passed the old string prop and the old driver column, so the cabinet loader case would no longer describe the real select.
- **Fix:** the screen props fixture uses `vehicle: {...}` and the assignment stub carries `vehicle_id` / `fleet_vehicles`. The file is not in the plan's `files_modified`.
- **Files modified:** tests/driver-cabinet-ride-detail.test.tsx
- **Commit:** c4a850fc

**2. [Rule 3 - Blocking] next/navigation mock in tests/driver-trip-screen.test.tsx extended**
- **Found during:** Task 3
- **Issue:** running the real loader pulls in modules that build navigation helpers from `redirect`, `permanentRedirect` and `usePathname`; the file's mock only had `useRouter`.
- **Fix:** the same three stand-ins the ride-detail test already uses were added to the mock.
- **Files modified:** tests/driver-trip-screen.test.tsx
- **Commit:** 6a40cad0

**3. [Rule 2 - Missing critical functionality] 12-second hard cap on the position wait**
- **Found during:** Task 2
- **Issue:** the browser's `timeout` option does not start counting until the permission prompt is answered, so a prompt left open would keep the button on `Saving...` forever and delay the server-stamped time.
- **Fix:** `currentPosition()` resolves to no position after 12 s; the mark is then sent without geo. Test: a position that never arrives sends the mark without geo.
- **Files modified:** app/(internal)/driver/trip/[token]/StopMarks.tsx
- **Commit:** d29fb362

No other deviations. `tests/driver-trip-cash.test.ts` still carries the old driver column in one stub row (harmless extra key, passes); it is outside this plan's files and left as it is.

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None. The new surface (position from the phone to the server through the progress route) is the one the plan's threat model and 98-09 cover.

## PENDING for the orchestrator

- Deploy-day device checks (plan 98-18): Android Chrome and an iOS home-screen app show the right notice for the denied and prompt states and still save marks; iOS may ask again on each launch; a long make, model and colour wraps on the driver sheet.
- A real stop mark needs migration 115 live (plan 98-17); until then the route answers 500 and the row shows the save error.
- REQUIREMENTS.md was not touched (STAT-05 and STAT-06 stay unticked per the orchestrator's instruction).

## Self-Check: PASSED

- app/(internal)/driver/trip/[token]/StopMarks.tsx, tests/stop-marks-ui.test.tsx: found
- commits c4a850fc, d29fb362, 6a40cad0: found on docs/97-context
