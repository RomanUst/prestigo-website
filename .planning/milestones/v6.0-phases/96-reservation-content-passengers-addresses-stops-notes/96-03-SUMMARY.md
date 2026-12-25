---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 03
subsystem: ui
tags: [display, driver, admin, pure, phone-window, placeholders, notes]
status: complete

requires:
  - phase: 96-UI-SPEC
    provides: "Copywriting contract and derived-flag rules this module encodes"
provides:
  - "lib/reservation-display.ts: pure, client-safe display rules (phone window, honest placeholders, over-capacity, booked duration, airport line, lead passenger, note captions and order)"
affects: [96-07, 96-08, admin-panel, dispatch-board, driver-screens, calendar, server-loader]

actuals:
  tokens: 6150
  tasks: 2
  commits: 2
commits: 2
plan_head_before: 8ed727f8e573fff55a25369b535bd1d9f0205453
plan_head_after: 71227007e441d41863a7e4f23eda584902e19f2d

tech-stack:
  added: []
  patterns:
    - "One pure module owns every Phase 96 display string and derived flag; surfaces call it, never retype copy"
    - "Phone gate fails closed: null or non-finite pickup never opens the window"
    - "Placeholder rules (GNet, Partner, unknown, @gnet.local) apply only when bookingSource is 'gnet'"

key-files:
  created:
    - lib/reservation-display.ts
    - tests/reservation-display.test.ts
  modified: []

key-decisions:
  - "NOTE_DISPLAY_ORDER is exactly the seven note scopes of the spec (trip, pickup, dropoff, stop, driver, other, affiliate); name_sign is not a note row, so sortNotesForDisplay places any scope outside the order (name_sign) last, stably"
  - "sortNotesForDisplay is generic and accepts stop_position or stopPosition so both the DB-shaped and DTO-shaped rows sort without a mapper"
  - "DISPLAY_NOTE_SCOPES is a local runtime array (not imported from lib/gnet-reservation-content.ts); plan 96-07's contract test cross-checks it against NOTE_SCOPES"
  - "leadPassengerLabel takes the lead from the first passenger row, then fallbackName, then 'Name not given'; with no rows and count N it reads 'Name not given +N-1'"
  - "overCapacityHelper falls back to the raw class key when the label is unknown and to '?' when the class has no VEHICLE_CONFIG entry"

patterns-established:
  - "Seat limits come from VEHICLE_CONFIG (types/booking.ts), never a retyped number"
  - "Display helpers import only prague-calendar, types/booking and panel-dto labels (no Supabase, Next or React)"

requirements-completed: [RECV-04, RECV-07, NOTE-01]

coverage:
  - id: D1
    description: "isPhoneWindowOpen / phoneUnlockLabel / phoneHintText: phone appears at pickup minus 60 min, null pickup fails closed"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/reservation-display.test.ts#isPhoneWindowOpen (D-05 gate)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Storage placeholders GNet, Partner, unknown, @gnet.local read as Name/Phone/Email not given on GNet bookings only"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/reservation-display.test.ts#storage placeholders read honestly (D-04, RECV-04)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Over seat limit flag and helper sentence from VEHICLE_CONFIG of the live class"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/reservation-display.test.ts#over seat limit (D-03)"
        status: pass
    human_judgment: false
  - id: D4
    description: "formatBookedDuration, pricedAsHelper and airportLine (airline 00 reads FBO)"
    requirement: "RECV-07"
    verification:
      - kind: unit
        ref: "tests/reservation-display.test.ts#booked duration (D-14, RECV-07)"
        status: pass
      - kind: unit
        ref: "tests/reservation-display.test.ts#airportLine (D-15)"
        status: pass
    human_judgment: false
  - id: D5
    description: "leadPassengerLabel +N, note captions (office vs driver) and note display order"
    requirement: "NOTE-01"
    verification:
      - kind: unit
        ref: "tests/reservation-display.test.ts#note captions and order (NOTE-01)"
        status: pass
      - kind: unit
        ref: "tests/reservation-display.test.ts#lead passenger and counts"
        status: pass
    human_judgment: false

duration: 8 min
completed: 2026-12-17
---

# Phase 96 Plan 03: Reservation display rules Summary

**One pure client-safe module (`lib/reservation-display.ts`) that holds the 1-hour driver phone window (fails closed on a null pickup), honest GNet placeholder text, the seat-limit flag from `VEHICLE_CONFIG`, booked-duration and airport-line labels, lead-passenger "+N" and note captions with a fixed display order.**

## Performance

- **Duration:** 8 min
- **Tasks:** 2 (tracer + auto, both TDD)
- **Files:** 2 created

## Accomplishments

- Phone window rule exists once: `isPhoneWindowOpen(pickupMs, nowMs)` is true exactly from pickup minus 60 min; boundary pinned at -61 / -60 / -59 min and a null or NaN pickup stays closed (T-96-08). `phoneUnlockLabel` gives the Prague wall clock of pickup minus 60 min, checked across the October DST change.
- Placeholders never read as real data (RECV-04, T-96-09): `clientNameDisplay`, `clientPhoneDisplay`, `clientEmailDisplay` turn `GNet`/`Partner`/`unknown`/`@gnet.local` into `Name not given` / `Phone not given` / `Email not given` on GNet bookings; site bookings keep their values.
- `isOverCapacity` uses `VEHICLE_CONFIG` (business 3, first_class 3, business_van 6), unknown class is false; `overCapacityHelper` produces the UI-SPEC sentence.
- `formatBookedDuration` (`45 min`, `2 h`, `2 h 30 min`), `pricedAsHelper`, `airportLine` (`PRG · LH 1234`, airline `00` reads `FBO`), `leadPassengerLabel`, `passengerCountLabel`, `countMismatchLabel`.
- `noteCaption` (office adds the context, the driver never sees it), `NOTE_DISPLAY_ORDER`, `sortNotesForDisplay` (stable, stops by position).

## Task Commits

1. **Task 1 (tracer): phone window and honest copy constants** - `1eab4bbd` (feat)
2. **Task 2: placeholders, capacity, duration, airport line, lead passenger, note captions** - `71227007` (feat)

## Verification

- `npx vitest run tests/reservation-display.test.ts`: 37 passed (12 after Task 1).
- `npx tsc --noEmit`: 25 errors, all pre-existing in `tests/` (baseline); none in `lib/reservation-display.ts` or `tests/reservation-display.test.ts`.
- `npx eslint --quiet` on both files: clean.
- No import of `@/lib/supabase`, `next` or `react` in the module; no hard-coded euro amounts.

## Deviations from Plan

None - plan executed exactly as written.

## Known Stubs

None.

## Threat Flags

None - the module is pure and introduces no network, auth or file surface.

## Next Phase Readiness

Ready for 96-04. The server loader (96-08) must omit phones whenever `isPhoneWindowOpen` is false; plan 96-07's contract test should cross-check `DISPLAY_NOTE_SCOPES` against `NOTE_SCOPES`.

## Self-Check: PASSED

- lib/reservation-display.ts and tests/reservation-display.test.ts exist; commits `1eab4bbd` and `71227007` found in git log.
