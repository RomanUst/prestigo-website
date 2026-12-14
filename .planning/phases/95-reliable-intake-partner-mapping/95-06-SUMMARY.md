---
phase: 95-reliable-intake-partner-mapping
plan: 06
subsystem: admin-ui
tags: [gnet, admin-ui, booking-detail, security]
requires: []
provides:
  - "attachGnetInfo(): one explicit-column gnet_bookings query that adds a gnet object to every booking_source gnet row of GET /api/admin/bookings"
  - "AdminBooking.gnet and the pure gnetDisplay() helper (substitution recomputed from the live vehicle_class)"
  - "GnetVehicleLine, GnetPartnerValue, GnetPriceMarker shared components"
  - "Booking detail Vehicle, Partner and Price rows for GNet bookings; price marker above the Partner price field"
affects: [95-09, 95-10]
tech-stack:
  added: []
  patterns:
    - "list enrichment like attachStops: one .in() query, never throws, rows returned unchanged on failure"
    - "snapshot columns (requested type, mapping) read from gnet_bookings, never raw_payload or pickup_tz"
key-files:
  created:
    - lib/gnet-booking-info.ts
    - components/admin/gnet/GnetBookingBits.tsx
    - tests/gnet-booking-info.test.ts
    - tests/gnet-booking-vehicle-line.test.tsx
  modified:
    - app/api/admin/bookings/route.ts
    - components/admin/bookingTypes.ts
    - components/admin/BookingDetailPanel.tsx
    - components/admin/TripEditPanel.tsx
    - tests/booking-detail-panel.test.tsx
key-decisions:
  - "Dispatched label comes from VEHICLE_CLASS_LABELS (lib/panel-dto.ts, client-safe) as the plan names it"
  - "The detail panel has no amount cell, so the price marker is a full-width Price row after Partner (plan fallback)"
  - "GnetPriceMarker flips from Calculating... to Price not calculated by a one-shot timer when the 2-minute window ends"
requirements-completed: []
status: complete
commits: 4
plan_head_before: b0c3b6147ec7e20b6894c27c638ebec083cd9fa1
plan_head_after: 801e701a01f12cda2e4d50ba11cdc9a596d2e21b
actuals:
  tokens: 7900
  tasks: 2
  commits: 4
---

# Phase 95 Plan 06: GNet booking detail (Requested, Dispatched, Partner, price marker) Summary

An operator opening a GNet booking now sees what the partner asked for next to what is dispatched (with a Substitution chip when they differ), which partner it belongs to with a "New partner" flag and review link, and a marker when no price exists yet, all from one enrichment query on the bookings list API.

## What was built

- `lib/gnet-booking-info.ts`: `attachGnetInfo(rows)` collects the ids with `booking_source === 'gnet'`, runs one `gnet_bookings` select (`booking_id, requested_vehicle_type, mapped_vehicle_class, mapping_exact, price_calc_state, partner:gnet_partners(id, name, account_number, review_state)`) and returns site rows untouched and gnet rows with a `gnet` object. `is_service_record` is true when the account number is null. No gnet rows means no query. A failed read (error object or a thrown client) logs `[gnet-booking-info] read failed: <message>` only and returns the rows unchanged. The select names neither `raw_payload` nor `pickup_tz` (T-95-19).
- `app/api/admin/bookings/route.ts`: GET now runs `attachGnetInfo(await attachStops(rpcRows))` inside the existing try. PATCH and POST untouched.
- `components/admin/bookingTypes.ts`: `AdminBooking.gnet` (type-only import) and `gnetDisplay()`: substitution is true exactly when a requested type exists and not (`mapping_exact === true` and `vehicle_class === mapped_vehicle_class`). Requested stays the snapshot; Dispatched follows the live class (D-08, D-09).
- `components/admin/gnet/GnetBookingBits.tsx`: `GnetVehicleLine` (test ids `gnet-vehicle-line-{id}`, `gnet-substitution-{id}`), `GnetPartnerValue` (name or account number, account number in monospace, `Service record` chip, `New partner` chip `gnet-new-partner-{id}` and the `Review in GNet partners` link to `/admin/gnet/partners` with a 44px hit area while in review), `GnetPriceMarker` (`gnet-price-marker-{id}`, strict `amount_eur === null && amount_czk === 0`, `Calculating...` for a pending state under 120 s old, else `Price not calculated`, optional helper sentence). All partner text is React text with `overflowWrap: 'anywhere'`; tokens only; no `dangerouslySetInnerHTML` (T-95-20).
- `components/admin/BookingDetailPanel.tsx`: for GNet bookings a full-width Vehicle row first in the grid, a Partner cell when a partner object exists, and a full-width Price row with the helper when no price exists. No timezone text, banner text unchanged, no dialog (D-09, D-11, D-14).
- `components/admin/TripEditPanel.tsx`: `GnetPriceMarker` above the "Partner price (EUR)" label; the existing `onSaved` patch of `amount_eur` removes it.

## Tasks and commits

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 (tracer, TDD RED) | 219452a6 | failing tests for attachGnetInfo and gnetDisplay |
| 1 (tracer, TDD GREEN) | 2a7fe894 | enrichment, list wiring, gnetDisplay, inline Vehicle row |
| 2 (TDD RED) | 3e4587ee | failing tests for the three components and the panel cases |
| 2 (TDD GREEN) | 801e701a | shared components, Partner and Price rows, trip-edit marker |

Tracer gate: the three-file vitest command (gnet-booking-info, booking-detail-panel, admin-bookings) re-run green (215 tests) before Task 2; no `blocking-human` gate on the task.

## Verification

- `npx vitest run tests/gnet-booking-vehicle-line.test.tsx tests/booking-detail-panel.test.tsx tests/admin-no-hardcoded-colors.test.ts tests/gnet-booking-info.test.ts tests/admin-bookings.test.ts tests/admin-bookings-dispatch.test.ts tests/admin-bookings-tour.test.ts`: 7 files, 297 tests pass. The four test files that mention TripEditPanel or partner price: 87 tests pass.
- `npx eslint --quiet` on the four changed source files: clean. `npx tsc --noEmit`: no error in any file touched here (existing errors are in `lib/driver-trip-step.ts` and `tests/`, not touched).
- No `dangerouslySetInnerHTML` and no euro literal in `GnetBookingBits.tsx`.
- Not covered by tests (backstop): the pre-commit euro-literal hook ran on every commit and passed.
- `tests/BookingsTable.test.tsx`: 2 failures ("Found multiple elements with the role status") in the Phase 88 card-payment cancel dialogs. They are pre-existing (listed in 95-05 as well), do not involve any GNet row, and none of the new components renders `role="status"`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] A hard-coded colour in TripEditPanel failed the colour guard**
- **Found during:** Task 2 verification
- **Issue:** `tests/admin-no-hardcoded-colors.test.ts` (an acceptance criterion of Task 2) failed on a line that was already in `TripEditPanel.tsx` at the plan base: `var(--status-error-text, #b3261e)` in the partner-price error note.
- **Fix:** replaced with the existing token `var(--status-danger-fg)`. The guard now passes.
- **Files modified:** components/admin/TripEditPanel.tsx
- **Commit:** 801e701a

**2. [Rule 1 - Bug] GnetPriceMarker read `Date.now()` during render (lint error react-hooks/purity)**
- **Found during:** Task 2 verification
- **Issue:** the first version failed the repo lint rule.
- **Fix:** the clock is read once through a lazy `useState` initialiser; a one-shot timer ends the "Calculating..." state when the 2-minute window passes. Tests pass an explicit `now`.
- **Commit:** 801e701a

**3. [Plan wording] The Price row is a separate full-width row**
- The detail panel renders no amount cell, so per the plan's fallback the marker sits in a full-width `Price` row after Partner.

## Authentication gates

None.

## Known Stubs

None.

## Threat Flags

None. T-95-19 (select leaks raw payload or pickup zone) is mitigated by the explicit column list plus a test on the select string; T-95-20 (stored XSS) is mitigated by React text rendering and a constant link href; T-95-SC accepted (no installs).

## Self-Check: PASSED

- Files exist: lib/gnet-booking-info.ts, components/admin/gnet/GnetBookingBits.tsx, tests/gnet-booking-info.test.ts, tests/gnet-booking-vehicle-line.test.tsx.
- Commits 219452a6, 2a7fe894, 3e4587ee, 801e701a exist on docs/95-context.
- `attachGnetInfo(` in the list route, `gnetDisplay` exported from bookingTypes.ts, `GnetPriceMarker` in TripEditPanel.tsx.
