---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 20
subsystem: driver-privacy
tags: [driver, privacy, access-control, security, gap-closure]
status: complete

requires:
  - phase: 96-08
    provides: "loadDriverReservationContent: the single driver loader and the one-hour phone gate"
  - phase: 95
    provides: "gnet_bookings.pickup_tz (migration 104), written at intake and by the UPDATE path"
provides:
  - "wallClockInstantMs and formatWallClockHm in lib/prague-date.ts (any IANA zone)"
  - "zone-aware, status- and time-capped phone gate in loadDriverReservationContent"
  - "isPhoneWindowOpen(pickupMs, nowMs, bookedMinutes) with an upper bound, PHONE_TRAIL_MS, effectivePassengerCount"
  - "accept page refuses a replaced driver"
affects: [96-24]

actuals:
  tokens: 21000
  tasks: 3
  commits: 3
commits: 3
plan_head_before: abe2695068ea413001902c1187f13f3ffb969c42
plan_head_after: 0facc2b19aca80213b4d4c6a91511f8259bd5f6a

key-files:
  created: []
  modified:
    - lib/prague-date.ts
    - lib/reservation-content.ts
    - lib/reservation-display.ts
    - app/(internal)/driver/response/page.tsx
    - tests/prague-date.test.ts
    - tests/reservation-display.test.ts
    - tests/driver-reservation-gate.test.ts
    - tests/driver-response-page.test.tsx
    - tests/driver-cabinet-ride-detail.test.tsx

key-decisions:
  - "WR-01: a GNet booking's phone window is computed in gnet_bookings.pickup_tz; null, invalid, empty or Europe/Prague zones and every site booking keep the Prague computation"
  - "WR-02 (open question Q2): the numbers close at once for completed, cancelled and no_show, and otherwise at pickup + booked duration + 12 h (PHONE_TRAIL_MS); a different cap is one constant"
  - "WR-05 driver half: the loader reports effectivePassengerCount(stated, rows), the larger of the two"
  - "WR-03: a booking whose driver differs from the assignment's driver is refused on the accept page before the loader runs; a null booking driver stays valid"

requirements-completed: [RECV-04]
---

# Phase 96 Plan 20: Driver privacy fixes Summary

The driver's phone window now follows the pickup's own time zone, ends inside the single driver loader, and the accept page refuses a replaced driver; the passenger count the driver sees is never lower than the passengers listed.

## Accomplishments

- WR-01 (tracer, commit 6c758821): `wallClockInstantMs(date, time, zone)` and `formatWallClockHm(ms, zone)` in `lib/prague-date.ts` share one cached formatter per zone and the same two-pass offset correction `pickupInstantMs` uses (which now goes through the same helper, behaviour unchanged). In the loader, a GNet booking reads `gnet_bookings.select('pickup_tz')` (nothing else; a read error throws `pickup_tz_read` and the loader returns `{ ok: false }`). A valid non-Prague zone makes the pickup instant the local wall clock in that zone and the "Phone appears at" hint the local HH:MM with no zone caption. London 10:00 opens at 09:00 London, Istanbul 10:00 at 09:00 Istanbul. Site bookings issue no `gnet_bookings` query.
- WR-02 and WR-05 (commit 459f9b34): `PHONE_TRAIL_MS` (12 h), `isPhoneWindowOpen(pickupMs, nowMs, bookedMinutes = 0)` open from pickup minus 1 h to pickup + booked minutes + 12 h inclusive, `effectivePassengerCount`. The loader adds `status` and `hours` to its select, closes the window for terminal statuses, derives booked minutes (`booked_minutes`, else `hours` x 60, else 0), shows the "Phone appears at" hint only before the window opens, and reports `passengerCount = effectivePassengerCount(bookings.passengers, row count)`. All driver surfaces (trip sheet, cabinet, accept page) read this one value.
- WR-03 (commit 0facc2b1): the accept page selects `driver_id` and, before the loader and the driver-name read, shows the uniform invalid-link view when the booking's driver is set and differs from the assignment's driver.

## Test results

- `npx vitest run tests/prague-date.test.ts tests/driver-reservation-gate.test.ts tests/gnet-pickup-tz-confinement.test.ts tests/reservation-display.test.ts tests/driver-trip-screen.test.tsx tests/driver-response-page.test.tsx tests/reservation-content.test.ts tests/driver-trip.test.ts tests/driver-*.test.*`: 39 files, 1170 tests passed. A wider run over every test that names the loader, TripScreenForToken or the accept page plus tests/driver-*: 49 files, 1620 tests passed.
- `npx tsc --noEmit`: 25 errors, all in tests/ (baseline unchanged).
- `npx eslint --quiet` on every changed file: clean.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Plan-checker correction to the WR-03 truth**
- The plan's truth says the trip sheet's rule allows a null booking driver. That sentence is wrong: `tripLinkViewState` / `isCurrentDriver` treat a null booking driver as ended. The accept page implements the plan's task text and the review fix: a replaced driver (booking driver set and different) is refused; an assignment on a booking whose driver is still empty stays valid, because the accept page is where a driver answers an offer made before the booking carries the driver. The two pages therefore differ on a null booking driver by design.
- **Commit:** 0facc2b1

**2. [Rule 3 - Blocking] tests/driver-cabinet-ride-detail.test.tsx (outside files_modified)**
- **Found during:** Task 2
- **Issue:** the 96-11 test "the cabinet ride reads passenger data only through the gated loader" relied on the real clock and a 2026-11-27 pickup being "long past" with the window open for ever. With the new end of the window the numbers are correctly closed for that pickup.
- **Fix:** the test pins `Date` (fake timers, restored in `finally`) to 20 minutes before the pickup. No assertion changed.
- **Files modified:** tests/driver-cabinet-ride-detail.test.tsx
- **Commit:** 459f9b34

Otherwise the plan was executed as written. One interpretation: "a zone counts only when Intl accepts it" is checked with `formatWallClockHm(0, zone) !== null`; when the zoned wall clock does not parse (bad date or time) the loader falls back to the Prague reading, as the plan states.

## Open question for the owner

- Q2 (WR-02): D-05 says "until the trip ends", which the system knows only by status. Planned and implemented: numbers close at once on completed, cancelled or no_show, and at the latest 12 hours after pickup plus the booked duration for a trip whose status is never closed. A different cap is the single constant `PHONE_TRAIL_MS` in `lib/reservation-display.ts`.

## Known Stubs

None.

## Threat Flags

None. The one new read (`gnet_bookings.pickup_tz`) is the only column selected, covered by T-96-63 and its test; `tests/gnet-pickup-tz-confinement.test.ts` still passes (lib/reservation-content.ts is an allowed location).

## Notes for the orchestrator

- No database change and no deploy step specific to this plan; it is independent of migration 110.
- In production a GNet booking with an old or null `pickup_tz` keeps the Prague computation, so the fix takes effect for bookings whose zone was stored at intake (Phase 95).

## Self-Check: PASSED

- lib/prague-date.ts exports wallClockInstantMs and formatWallClockHm; lib/reservation-content.ts contains `select('pickup_tz')`, `TERMINAL_BOOKING_STATUSES` and `effectivePassengerCount(`; lib/reservation-display.ts exports PHONE_TRAIL_MS and effectivePassengerCount; the accept page selects driver_id.
- Commits 6c758821, 459f9b34, 0facc2b1 exist on docs/96-context.
