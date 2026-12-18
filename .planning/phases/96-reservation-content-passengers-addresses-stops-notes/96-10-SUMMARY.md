---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 10
subsystem: ui
tags: [admin, ui, gnet, dispatch, passengers, react]
status: complete

requires:
  - phase: 96-03
    provides: "lib/reservation-display.ts (placeholder rules, count and seat-limit helpers, formatBookedDuration, pricedAsHelper)"
  - phase: 96-08
    provides: "attachReservationContent and the OfficeReservationContent shape"
provides:
  - "admin bookings list and dispatch APIs attach the office reservation content to every GNet row"
  - "AdminBooking.reservation, AdminBooking.booked_minutes, AdminBookingStop.parts (optional), AdminReservationContent and AdminLocationParts client-safe types"
  - "GnetPassengersBlock and GnetOverCapacityChip in components/admin/gnet/GnetBookingBits.tsx"
  - "booking detail: full-width Passengers block, name sign box, seat limit chip with helper, honest placeholders, exact booked duration with the Priced as helper"
affects: [96-15, 96-16, 96-18, admin-panel, dispatch-board]

actuals:
  tokens: 11000
  tasks: 3
  commits: 3
commits: 3
plan_head_before: 024b13a5a5257a132cda0bb0ed27a8344e13f659
plan_head_after: b0b1a1965c18a3ae66f5a0167d8ae6d7a17dceba

tech-stack:
  added: []
  patterns:
    - "Client-safe mirror types (AdminReservationContent) field-for-field identical to the server loader types, so the attach result is assignable without importing server code into the bundle"
    - "Seat limit chip is derived at render from the live vehicle_class and the sent passenger count; no stored flag, so a class change clears it at once"
    - "Partner text is React text with overflowWrap anywhere; the name sign uses white-space pre-wrap and is never trimmed"

key-files:
  created: []
  modified:
    - app/api/admin/bookings/route.ts
    - app/api/admin/bookings/dispatch/route.ts
    - components/admin/bookingTypes.ts
    - components/admin/gnet/GnetBookingBits.tsx
    - components/admin/BookingDetailPanel.tsx
    - tests/booking-detail-panel.test.tsx
    - tests/admin-bookings.test.ts
    - tests/admin-bookings-dispatch.test.ts

key-decisions:
  - "A GNet booking without passenger rows keeps the count cell and gains a lead-name line through clientNameDisplay (the panel showed no name before), so the placeholder rule has a place to render"
  - "The count-mismatch helper counts named rows (rows with any name part), so 5 travellers with 3 named rows reads '5 passengers, 3 named.'"
  - "Duration falls back to hours x 60 for a booking with no stored minutes; the Priced as helper is gated to booking_source gnet"
  - "The GNet stops regression test pins the real behaviour: a trip edit without a price field never loads stops (the route has no GNet refusal)"

requirements-completed: [RECV-04, RECV-07]

coverage:
  - id: D1
    description: "Every passenger with first, middle and last name and every phone on its own line, as plain text with no tel: link, full width; the block replaces the count and Phone cells"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#passengers block (Phase 96, D-01) lists every passenger with every number on its own line, full width, with no tel: link"
        status: pass
    human_judgment: false
  - id: D2
    description: "List and dispatch APIs attach reservation content to GNet rows only, after attachGnetInfo(attachStops(...)); site rows unchanged"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/admin-bookings.test.ts#attaches the office reservation content to the stops-enriched rows"
        status: pass
      - kind: unit
        ref: "tests/admin-bookings-dispatch.test.ts#reservation content (Phase 96, RECV-04)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Count line, mismatch helper, name sign box exactly as sent, collapse after 6 passengers, hostile text rendered as text"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#passengers block (Phase 96, D-01)"
        status: pass
    human_judgment: true
    rationale: "Spacing, wrapping at 375px and the visual weight of the chip and name-sign box are visual judgments not asserted by jsdom tests"
  - id: D4
    description: "Over seat limit chip with helper from the live vehicle class: set for business with 4 passengers, cleared after a change to business_van"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#shows the Over seat limit chip with its helper for a business booking of 4, and clears it after a class change to business_van"
        status: pass
    human_judgment: false
  - id: D5
    description: "Name, Phone and Email not given instead of GNet, Partner, unknown, noreply@gnet.local"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#shows honest placeholders for a GNet booking without passenger rows whose client fields are the storage placeholders"
        status: pass
    human_judgment: false
  - id: D6
    description: "Duration shows the exact booked minutes; Priced as {h} h. only for a partner booking with non-whole-hour minutes; site hourly reads '3 h'"
    requirement: "RECV-07"
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#booked duration (Phase 96, D-14, RECV-07)"
        status: pass
    human_judgment: false

duration: 4 min
completed: 2026-12-17
---

# Phase 96 Plan 10: Admin Passengers Block and Booked Duration Summary

**Admin booking detail now shows every passenger and phone of a GNet reservation (name sign, count, live seat-limit chip, honest placeholders) and the exact booked duration, fed by `attachReservationContent` in the list and dispatch APIs.**

## Accomplishments

- List and dispatch routes chain `attachReservationContent(await attachGnetInfo(await attachStops(...)))`; `attachGnetInfo`'s column list is untouched and site rows are unchanged.
- `GnetPassengersBlock`: count line, over-capacity chip with helper, mismatch helper, name sign in its own bordered box (`pre-wrap`, never trimmed), one `<li>` per passenger with every phone on its own line (no `tel:`), collapse to 6 with `Show {n} more` / `Show fewer` (44px, `aria-expanded`).
- `GnetOverCapacityChip` derived from the live class; also shown beside the count cell of a GNet booking with no passenger rows.
- Panel: block replaces the count and Phone cells when rows exist; Email, Phone and the lead name go through `clientEmailDisplay` / `clientPhoneDisplay` / `clientNameDisplay`; Duration uses `formatBookedDuration` with `pricedAsHelper` for partner bookings.

## Task Commits

1. Task 1 (tracer): `26dc1941` - list API attach, types, passengers block, panel wiring
2. Task 2: `bd4488a7` - count line, name sign, chip, collapse, placeholders
3. Task 3: `b0b1a196` - booked duration, dispatch attach, GNet stops regression test

## Verification

- `npx vitest run tests/admin-bookings.test.ts tests/admin-bookings-dispatch.test.ts tests/booking-detail-panel.test.tsx tests/admin-no-hardcoded-colors.test.ts tests/gnet-booking-vehicle-line.test.tsx tests/admin-bookings-tour.test.ts`: green.
- Also green: phase91-e2e, admin-booking-tour-display, trip-route-section, admin-bookings-cancel / status-gates / edit-payment / payment-link, dispatch-board, dispatch-calendar.
- `tests/BookingsTable.test.tsx`: the 2 known pre-existing card-payment cancel dialog failures only.
- `npx tsc --noEmit`: 25 errors, all in tests/ (baseline, none added). `npx eslint --quiet` on the touched files: clean.

## Deviations from Plan

### Findings

**1. [Plan premise] No refusing "GNet guard" exists in the PATCH route**
- **Found during:** Task 3
- **Issue:** The plan (and RESEARCH Pitfall 4) assumed an existing GNet guard that answers a trip-field PATCH on a GNet booking with stops. The route has only a comment at that spot: trip edits of a `gnet` booking are local-only and push nothing. Nothing refuses them.
- **What holds:** a trip edit without a price field (for example `pickup_time`) never loads stops, so partner stops cannot trip `stops_edit_unsupported`. A price-field edit without `override_price` on a GNet booking with stops does reach `stops_edit_unsupported` (422), exactly as for a site booking.
- **Action:** per the plan ("report instead of changing the guard order") no route change. The regression test pins the real behaviour (200, local update, stops loader not called, `pushGnetStatus` not called). The orchestrator should decide whether GNet trip edits should be refused outright; that is a product decision outside this plan.
- **Commit:** b0b1a196

### Auto-fixed Issues

None.

**Total deviations:** 0 auto-fixed, 1 plan-premise finding (documented above).

## Issues Encountered

None.

## Known Stubs

None.

## Threat Flags

None. No new route or endpoint; the attach runs inside the existing admin-guarded list and dispatch routes (T-96-30), hostile partner text is covered by a render test (T-96-29), a failed content read leaves rows unchanged (T-96-31).

## Next Phase Readiness

Plans 96-15 (board card and bookings table), 96-16 (notes block) and 96-18 (address parts) can build on `AdminBooking.reservation`, `AdminBookingStop.parts` and `GnetOverCapacityChip`, which is exported for the board flag.

## Self-Check: PASSED

- Files exist: all 8 modified files present on disk.
- Commits found: 26dc1941, bd4488a7, b0b1a196.
- Acceptance greps: `attachReservationContent(` in both routes, `gnet-passengers-`, `gnet-over-capacity-`, `gnet-name-sign-` in GnetBookingBits.tsx, `formatBookedDuration(` and `pricedAsHelper(` in BookingDetailPanel.tsx.
