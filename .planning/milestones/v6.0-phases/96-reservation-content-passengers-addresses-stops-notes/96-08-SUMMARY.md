---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 08
subsystem: api
tags: [driver, access-control, loader, security, phone-window]
status: complete

requires:
  - phase: 96-01
    provides: "booking_notes.visible_to_driver / context, bookings.booked_minutes, gnet_write_content (migration 109)"
  - phase: 96-03
    provides: "lib/reservation-display.ts (isPhoneWindowOpen, phoneUnlockLabel, placeholder rules, note sort, airportLine)"
provides:
  - "lib/reservation-content.ts: loadDriverReservationContent (1-hour phone gate and note allow-list enforced where data is loaded), loadOfficeReservationContent, attachReservationContent, loadReservationContentSafe"
  - "BookingStop.parts (optional) read from the nine new booking_stops columns"
affects: [96-09, 96-10, 96-11, 96-12, 96-13, 96-15, 96-16, 96-17, 96-18, driver-screens, admin-panel, calendar]

actuals:
  tokens: 21000
  tasks: 3
  commits: 3
commits: 3
plan_head_before: b6e96b1c50284f58f9e57520978351b6f8c50630
plan_head_after: ffe1c1f43b60638983ee447dfa3f5bd93f44c0c8

tech-stack:
  added: []
  patterns:
    - "One server read path per audience: the driver loader omits (not empties) the phones key before pickup - 60 min and fails closed on an unknown pickup"
    - "Notes filtered twice (query + code) and serialized through an explicit three-key literal, never a spread row"
    - "GNet branch selects a booking column list without special_requests; a site booking reads special_requests in a separate query"
    - "Logs carry booking id and a fixed code only (booking_read, passengers_read, notes_read, parts_read, request_read, booking_missing, unexpected)"

key-files:
  created:
    - lib/reservation-content.ts
    - tests/driver-reservation-gate.test.ts
    - tests/reservation-content.test.ts
    - tests/helpers/fake-reservation-db.ts
  modified:
    - lib/booking-stops.ts
    - tests/booking-stops.test.ts

key-decisions:
  - "Passenger element shape is { name } before the window and { name, phones } inside it, identical for GNet rows and the site client-column passenger (assumption-delta invariant)"
  - "hasPhones reflects stored numbers regardless of the gate so the surface can say 'Phone appears at HH:MM'; phonesUnlockAt is set only while closed, a number exists and the pickup is known"
  - "A site booking's special_requests is read in a second query so the GNet path literally never selects it"
  - "Office loader returns one entry per requested id (empty content when the booking has none); attachReservationContent adds reservation to every gnet row"
  - "Placeholder phones (unknown) are dropped from the driver view for GNet bookings through clientPhoneDisplay; the office view returns stored values untouched"

requirements-completed: [RECV-04, RECV-05, NOTE-02]

coverage:
  - id: D1
    description: "Driver loader omits phones before pickup - 60 min and when pickup is unknown; numbers present at -60 and -59; serialized view holds no stored digit before the window"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/driver-reservation-gate.test.ts#phone gate (D-05, T-96-22)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Only driver-visible, non-affiliate notes reach the driver as scope/stopPosition/body; query carries eq visible_to_driver true and neq scope affiliate; malformed affiliate row dropped in code"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/driver-reservation-gate.test.ts#driver notes (NOTE-02, D-09, D-10, T-96-23)"
        status: pass
    human_judgment: false
  - id: D3
    description: "GNet never reads special_requests or gnet_bookings; read failure returns { ok: false } with id-only logs; site and placeholder cases; shape invariant"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/driver-reservation-gate.test.ts#GNet office lines (T-96-24)"
        status: pass
      - kind: unit
        ref: "tests/reservation-content.test.ts#site booking through the driver loader"
        status: pass
      - kind: unit
        ref: "tests/reservation-content.test.ts#invariant: the driver passenger shape is the same for GNet rows and site columns"
        status: pass
    human_judgment: false
  - id: D4
    description: "Office loader, attach and calendar-safe loader (chunks of 200, rows unchanged on error, null on error)"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/reservation-content.test.ts#office loader (D-01, D-02, D-08)"
        status: pass
      - kind: unit
        ref: "tests/reservation-content.test.ts#attachReservationContent"
        status: pass
    human_judgment: false
  - id: D5
    description: "BookingStop.parts from the nine columns; all-null maps to null; booking_stops.note never selected"
    requirement: "RECV-05"
    verification:
      - kind: unit
        ref: "tests/booking-stops.test.ts#loadStopsByBookingIds"
        status: pass
    human_judgment: false
  - id: D6
    description: "Confirm on the first real robot payload which GNet context carries the driver note (assumption A1/A5)"
    verification: []
    human_judgment: true
    rationale: "Unknown contexts land in 'other' (office only, switch off): safe default; checked in the 96-14 post-deploy steps"

duration: 25min
completed: 2026-12-17
---

# Phase 96 Plan 08: Reservation content loaders Summary

**One server function, `loadDriverReservationContent`, decides what any driver surface may see: names, name sign, count, booked minutes and driver-visible notes always, passenger phones only from pickup - 60 min (the key is omitted, and an unknown pickup stays closed); a second set of loaders gives the office everything; stops now carry their address parts.**

## Accomplishments

- Driver loader computes the pickup instant itself (`pickupInstantMs`), applies `isPhoneWindowOpen`, never takes the open/closed state from the caller. Boundary pinned with a fake clock at -61 / -60 / -59 min and with a null pickup at several times.
- Notes: query filter `eq('visible_to_driver', true)` + `neq('scope', 'affiliate')`, repeated in code (a malformed visible affiliate row is dropped), `name_sign` becomes `nameSign`, output is an explicit `{ scope, stopPosition, body }` literal. Never `context`, `visibleToDriver`, account number or requested vehicle type.
- GNet bookings never select `special_requests`, `raw_payload` or `gnet_bookings`; a site booking's own request becomes one trip note under the same phone gate.
- Fail closed: any read error returns `{ ok: false }`; logs read `booking=<id> code=<code>` only.
- Office view: every passenger with every phone, name sign, nine address parts for pickup and drop-off, all notes with `visibleToDriver` and `context`, chunks of 200; `attachReservationContent` and `loadReservationContentSafe` never block a page or a sync.
- `BookingStop.parts` mapped field by field; the stop note column is never selected.

## Task Commits

1. **Task 1 (tracer): driver loader and phone gate** - `fade8a94` (security)
2. **Task 2: office loader, attach, safe loader** - `fe4ba28d` (security)
3. **Task 3: stop address parts** - `ffe1c1f4` (feat)

## Verification

- `npx vitest run` on `driver-reservation-gate`, `reservation-content`, `booking-stops`, `driver-cabinet-security`, `email-trip-route`: green (95 tests). Also green: the other ten test files that import `lib/booking-stops` (webhooks-stripe, admin-bookings, google-calendar-sync, driver-accept-email, admin-bookings-tour, driver-trip, admin-bookings-edit-payment, driver-cabinet-ride-detail): 472 tests across 12 files.
- `npx tsc --noEmit`: 25 errors, the baseline, all in `tests/`; none in the changed files.
- `npx eslint --quiet` on the changed files: clean. No euro amounts, no secrets.

## Deviations from Plan

**1. [Rule 3 - Blocking/test support] New test helper `tests/helpers/fake-reservation-db.ts`**
- Not in `files_modified`. The two new test files share one recording fake of the Supabase builder (records select / eq / neq / in / order, applies only id / booking_id equality so the in-code filters are what is tested). Test-support file only.

**2. [Rule 1 - Test update] Two existing assertions in `tests/booking-stops.test.ts`**
- The plan says existing cases pass unchanged, but its own behavior (`parts: null` when every part column is null) makes the two `toEqual` stop assertions fail. Added `parts: null` to both expectations; nothing else changed.

**3. [Rule 3 - Type] `as unknown as` cast in `lib/booking-stops.ts`**
- The longer `STOP_COLUMNS` string (built with `+`) loses Supabase's type inference (`GenericStringError`); the row cast now goes through `unknown`.

**4. [Judgment] Site special_requests in a second query**
- Makes "a GNet booking never reads special_requests" literally true at query level instead of read-and-ignore.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-96-22..26 mitigated and pinned by tests).

## For the orchestrator

- The next plans (96-09 onward) must read driver data only through `loadDriverReservationContent` and admin data through `attachReservationContent` / `loadReservationContentSafe`.
- `DriverReservationView` has `hasPhones` and `phonesUnlockAt` so a surface can print `phoneHintText(phonesUnlockAt)` without ever holding a number.
- Run the full suite after the wave (not run here).

## Self-Check: PASSED

- lib/reservation-content.ts, tests/driver-reservation-gate.test.ts, tests/reservation-content.test.ts, tests/helpers/fake-reservation-db.ts present; commits fade8a94, fe4ba28d, ffe1c1f4 on `docs/96-context`.
