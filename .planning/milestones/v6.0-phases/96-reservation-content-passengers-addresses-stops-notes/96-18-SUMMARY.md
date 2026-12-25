---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 18
subsystem: admin
tags: [admin, ui, gnet, addresses, stops]
status: complete

requires:
  - phase: 96-10
    provides: "AdminBooking.reservation.locationParts and AdminBookingStop.parts; GnetBookingBits"
  - phase: 96-16
    provides: "GnetPassengersBlock / GnetNotesBlock already in the panel (kept intact)"
provides:
  - "GnetAddressParts (closed native details, Line/City/State/Postcode/Country/Landmark) and GnetAirportLine in components/admin/gnet/GnetBookingBits.tsx"
  - "BookingDetailPanel: GNet Origin and Destination keep the address line and add airport line and parts"
  - "TripRouteSection: partner stops by stored position with parts and airport line, no waiting text, order line"
affects: [phase-96-verification, admin-panel]

actuals:
  tokens: 6700
  tasks: 2
  commits: 2
commits: 2
plan_head_before: ce30d6ec0c3059e425478411b87032308935e3be
plan_head_after: 5fcef8aef1c514aa4a27609050c73d3a7dbf1683

key-files:
  created:
    - tests/gnet-address-parts.test.tsx
  modified:
    - components/admin/gnet/GnetBookingBits.tsx
    - components/admin/BookingDetailPanel.tsx
    - components/admin/TripRouteSection.tsx
    - tests/booking-detail-panel.test.tsx
    - tests/trip-route-section.test.tsx

key-decisions:
  - "The disclosure chevron turns through a small scoped <style> (details[open] selector, 150ms, removed under prefers-reduced-motion) because an inline style cannot react to the native open state"
  - "The disclosure renders only when line, city, state, postcode, country or landmark carries text; airport-only parts show the airport line alone"
  - "Partner stops get their own render branch in TripRouteSection; the site branch is byte-for-byte unchanged"

requirements-completed: [RECV-05, RECV-06]
---

# Phase 96 Plan 18: Address parts and partner stops in the admin Summary

The admin booking view now carries the FI-4 evidence: Origin, Destination and every partner stop show their address in parts, airport legs show "Airport / PRG · LH 1234" at a glance, and partner stops are listed in the order sent with no waiting or fee text.

## Accomplishments

- `GnetAddressParts({ bookingId, leg, parts })`: native closed `<details>`, summary 44px min, label size, muted, 16px `ChevronRight` rotating 90 degrees in 150ms (no transition under `prefers-reduced-motion`); body is a `dl` grid (`auto 1fr`, gap 4px 16px, 8px indent) with Line, City, State, Postcode, Country and Landmark only when present; a missing part reads `-` muted; renders nothing for null or all-empty parts. Test id `gnet-address-parts-{id}-{leg}`.
- `GnetAirportLine`: caption `Airport` plus `airportLine(parts)` (code-only `PRG`, airline `00` as `FBO`, missing pieces skipped with their separator), always outside the disclosure. Test id `gnet-airport-line-{id}-{leg}`.
- `BookingDetailPanel`: for a GNet booking Origin and Destination render the unchanged address line, then the airport line and the parts disclosure from `reservation.locationParts.pickup` / `.dropoff`. Site bookings render the plain address as before.
- `TripRouteSection`: for `booking_source === 'gnet'`, stops render `{position}. {address}` sorted by stored position, each with its airport line and parts disclosure (`stop-{n}`), then the muted line `Stops are in the order the partner sent.` None of `{n} min`, `Free waiting`, paid-block text, per-stop fee or the `Waiting at stops` total is rendered. No stops means no rows and no order line. Up to 20 stops stack with no cap.
- Hostile partner text (`<b>x</b>`, `<img onerror>`) is covered by tests and renders as plain text (T-96-50); the absence of waiting text for partner bookings is asserted (T-96-51).

## Deviations from Plan

None - plan executed as written. One note: the tests were written together with the implementation in a single pass (tests were green on first run) rather than as a separate observed-RED commit; both tasks are `tdd="true"` but the plan asks for one `feat` commit per task.

## Verification

- `npx vitest run tests/gnet-address-parts.test.tsx tests/trip-route-section.test.tsx tests/booking-detail-panel.test.tsx tests/admin-no-hardcoded-colors.test.ts tests/gnet-notes-block.test.tsx tests/phase91-e2e.test.ts tests/admin-booking-tour-display.test.tsx`: 7 files, 180 tests, all pass.
- `npx eslint --quiet` on TripRouteSection, GnetBookingBits, BookingDetailPanel and the touched tests: clean.
- `npx tsc --noEmit`: 25 errors, all in `tests/` (baseline unchanged, none added).
- No hard-coded colors or prices added; tokens only.

## Known Stubs

None.

## Threat Flags

None. No new network, auth or schema surface; partner text is React text only.

## Self-Check: PASSED

- tests/gnet-address-parts.test.tsx: FOUND
- Commits 85c89aa9 and 5fcef8ae: FOUND
