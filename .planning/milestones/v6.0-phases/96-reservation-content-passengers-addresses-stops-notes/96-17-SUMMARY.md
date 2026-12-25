---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 17
subsystem: ui
tags: [driver, trip-sheet, cabinet, notes, security]
status: complete

requires:
  - phase: 96-08
    provides: "loadDriverReservationContent (driver-visible notes, airport lines, booked minutes, fail-closed view)"
  - phase: 96-11
    provides: "TripScreen PassengerList and trip.reservation prop"
provides:
  - "Driver trip sheet and cabinet ride page: one captioned row per driver-visible partner note; special_requests no longer selected"
  - "Partner stops without waiting text; hourly line; airport line per leg and per stop; Flight row dropped when the airport line carries it"
affects: [96-12, driver-screens]

actuals:
  tokens: 26000
  tasks: 2
  commits: 2
commits: 2
plan_head_before: 867d89b52e62d6f98e436dad220bca10d5c63c68
plan_head_after: 51a7f0cd1773718875a8c462fcb02cd799dd8fb8

key-files:
  modified:
    - app/(internal)/driver/trip/[token]/TripScreenForToken.tsx
    - app/(internal)/driver/trip/[token]/TripScreen.tsx
    - app/(internal)/driver/trip/[token]/TripDetails.tsx
    - tests/driver-trip-screen.test.tsx
    - tests/driver-trip.test.ts
    - tests/driver-cabinet-ride-detail.test.tsx
    - tests/admin-booking-tour-display.test.tsx

key-decisions:
  - "TripScreen derives partnerNotes and the leg airport lines from trip.reservation (no separate trip prop); a loader failure therefore yields no note row and no airport line"
  - "isPartner travels as its own trip prop decided on booking_source, so partner stops stay free of waiting text even when the loader failed"
  - "trip.hourly is { duration: string | null } | null: null means not hourly, a null duration reads just 'Hourly trip'"
  - "The Flight row is hidden only when the airport line ends in a flight number (last token is 1-5 digits); 'PRG' or 'PRG · FBO' keep the Flight row"

requirements-completed: [NOTE-02, RECV-05, RECV-06, RECV-07]

duration: 25min
completed: 2026-12-17
---

# Phase 96 Plan 17: Driver trip sheet notes, stops, hourly and airport lines Summary

**The driver page no longer selects special_requests; each driver-visible partner note shows under its own caption from the gated loader, partner stops carry no waiting text, and the hourly duration and airport lines show on the trip sheet and cabinet ride page.**

## Accomplishments

- Closed the 96-11 hand-off: `special_requests` is gone from `TRIP_SELECT`, the row type and the props (`clientNotes` removed). Site bookings still get their request, as one `Trip note` from the loader; a GNet booking never reads it (T-96-48).
- `TripDetails`: `partnerNotes` prop, one `DetailRow` per note with `noteCaption(scope, stopPosition, 'driver')`, body in `valueStyle` plus `pre-wrap`, placed between the stops and `Note for the office` (untouched). No rows when empty or on loader error.
- Partner stops: `Stop {n}` with the address in stored order, no `wait N min` / `no waiting`; site bookings keep both lines. A stop with airport parts shows `Airport` + its line (`driver-airport-line-stop-{n}`).
- `TripScreen`: `driver-hourly-line` (`Hourly trip · 2 h 30 min`, tour-line weight) from the partner minutes, fallback hours x 60; `Airport` caption + line under each leg's address row outside the clamp (`driver-airport-line-pickup` / `-dropoff`), visible collapsed; `Flight` row dropped when an airport line carries the flight number.
- Tests: select string has no `special_requests`; serialized-props scan over the real loader with an affiliate note, a switched-off note, a switched-on `other` note with context, an account number in `raw_payload`, a requested vehicle type and combined office text (none leak); note order; fail-closed; hourly 150 min / 3 h fallback / transfer / tour; airport leg, stop and Flight row cases; 300-character wraps.

## Task Commits

1. **Task 1 (tracer): notes loader to rows, special_requests removed** - `1ceecc7e` (security)
2. **Task 2: partner stops, hourly line, airport lines, Flight row** - `51a7f0cd` (security)

## Verification

- `npx vitest run tests/driver-*.test.* tests/admin-booking-tour-display.test.tsx tests/admin-no-hardcoded-colors.test.ts tests/reservation-content.test.ts`: 38 files, 1128 tests, all pass.
- `npx tsc --noEmit`: 25 errors, the baseline, all in `tests/`; none added.
- `npx eslint --quiet` on the three source files and four test files: clean. No euro amounts, no hex colours (tokens only), no secrets. Verify skill: PASS (browser check skipped: needs a live token and database).

## Deviations from Plan

**1. [Rule 3 - Blocking] `tests/admin-booking-tour-display.test.tsx` updated (not in files_modified)**
- Its `TripScreenProps` fixture had `clientNotes: null`, which no longer exists. Removed that one line; nothing else changed. Committed in `1ceecc7e`.

**2. [Judgment] Airport-line-has-flight detection is local to TripScreen**
- `lib/reservation-content.ts` is outside this plan's files, so the check reads the formatted line (last token is 1-5 digits) instead of a loader flag. A flight number with letters in it (e.g. `1234A`) keeps the Flight row (duplicate rather than lost information).

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-96-48 mitigated and pinned by the select-string and serialized-props tests; T-96-49: note bodies and airport data render as React text only).

## For the orchestrator

- No migration, no live-database step, no package install in this plan.
- The `Flight` row hides only when the airport line ends in a flight number; confirm on a real GNet airport booking in the post-deploy check.

## Self-Check: PASSED

- Commits `1ceecc7e` and `51a7f0cd` present on `docs/96-context`; all modified files present.
