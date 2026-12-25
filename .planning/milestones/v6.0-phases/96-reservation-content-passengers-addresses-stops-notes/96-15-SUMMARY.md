---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 15
subsystem: ui
tags: [admin, dispatch, ui, gnet, react]
status: complete

requires:
  - phase: 96-03
    provides: "lib/reservation-display.ts (leadPassengerLabel, passengerDisplayName, clientNameDisplay, isOverCapacity, overCapacityHelper, OVER_CAPACITY_LABEL)"
  - phase: 96-10
    provides: "AdminBooking.reservation attached to GNet rows by the list and dispatch APIs"
provides:
  - "dispatch board card names the lead passenger with ' +{N}' and never GNet / Partner"
  - "amber 'Over seat limit' flag in flagsOf after Substitution (data-testid board-gnet-over-capacity-{id}, title = helper sentence), derived from the live vehicle_class"
  - "bookings list name cell and mobile card show the same lead label, no new chip"
affects: [96-16, 96-18, admin-panel, dispatch-board]

actuals:
  tokens: 9000
  tasks: 2
  commits: 2
commits: 2
plan_head_before: f618ba6da401ec1ac7d57c5ea72c855b1823d34b
plan_head_after: f80b83e622b15d66be072e15750102276aa9274f

tech-stack:
  added: []
  patterns:
    - "Lead label is computed identically in BoardCard and BookingsTable: GNet rows use leadPassengerLabel over reservation.passengers (names via passengerDisplayName) with the clientNameDisplay text as fallback; every other source keeps clientNameDisplay text unchanged"
    - "Seat-limit flag is derived at render from the live vehicle_class and passengers; no stored flag, so a class change sets or clears it at once"

key-files:
  created: []
  modified:
    - components/admin/dispatch/BoardCard.tsx
    - components/admin/BookingsTable.tsx
    - tests/dispatch-board.test.tsx
    - tests/BookingsTable.test.tsx

key-decisions:
  - "+N applies to booking_source gnet only: a site booking has no passenger rows, so max(rows, count) - 1 would wrongly add +N to its unchanged client name"
  - "The label helper is a small local function in each component (lib/reservation-display.ts is not in files_modified); both use the same calls"
  - "A GNet booking with no reservation content and a placeholder client reads 'Name not given' plus ' +{N}' from the stored passenger count when several travel"

requirements-completed: [RECV-04]

coverage:
  - id: D1
    description: "Board card lead passenger with +N (N = max(rows, count) - 1), name alone for one, Name not given for placeholders, site name unchanged"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/dispatch-board.test.tsx#DispatchBoard - reservation passengers and seat limit (Phase 96 plan 15)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Over seat limit flag after Substitution, helper sentence as title, derived from the live class (class change clears and restores it), joins the 3-shown collapse"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/dispatch-board.test.tsx#renders the chip with the helper sentence as its title, and changing the class clears it at once"
        status: pass
      - kind: unit
        ref: "tests/dispatch-board.test.tsx#collapses the fourth flag into +1 whose title names Over seat limit"
        status: pass
    human_judgment: false
  - id: D3
    description: "Bookings list name cell and mobile card show the same lead label, no Over seat limit chip in the list"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/BookingsTable.test.tsx#BookingsTable lead passenger (Phase 96 plan 15)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Visual check that 'Over seat limit' is not clipped next to GNet and Substitution at the narrowest board column"
    requirement: "RECV-04"
    human_judgment: true
    rationale: "UI-SPEC backstop: layout at the narrowest board column cannot be asserted in jsdom; the flag row wraps (flex-wrap) so a visual check on the deployed admin confirms it"
---

# Phase 96 Plan 15: Board and List Lead Passenger Summary

**The dispatch board card and the bookings list name a GNet reservation by its lead passenger with " +N", and the board flags a reservation with more passengers than the class seats through a derived amber "Over seat limit" chip.**

## Accomplishments

- Board card: the bottom-left line is the lead passenger label. A GNet booking uses `leadPassengerLabel` over the reservation passenger rows (names through `passengerDisplayName`), falling back to the client columns through `clientNameDisplay`, so `GNet` and `Partner` never render. `+N` uses the larger of the passenger count and the rows. A site booking keeps its client name.
- Board flag: `flagsOf` appends `Over seat limit` (amber `BadgeShell`, `data-testid="board-gnet-over-capacity-{id}"`, `title` = `overCapacityHelper(...)`) after `Substitution` only when `isOverCapacity` is true for the live class. The existing 3-shown collapse is untouched and its `+N` chip title names the hidden flag.
- Bookings list: the desktop name cell and the mobile card use the same label; no chip was added to the list.
- Tests: 7 new board cases and 6 new list cases (desktop and mobile `+N`, `Name not given`, no chip in the list, site name unchanged, class change clears and restores the chip, fourth-flag collapse).

## Task Commits

1. Task 1 (tracer): `16fcf0bd` feat(96-15): board card lead passenger +N and the Over seat limit flag
2. Task 2: `f80b83e6` feat(96-15): bookings list name cell and mobile card lead passenger +N

## Verification

- `npx vitest run tests/dispatch-board.test.tsx tests/admin-no-hardcoded-colors.test.ts`: 84 passed.
- `npx vitest run tests/BookingsTable.test.tsx tests/dispatch-board.test.tsx tests/admin-no-hardcoded-colors.test.ts`: all pass except the 2 known pre-existing card-payment cancel dialog failures in `tests/BookingsTable.test.tsx` ("cancel dialog for a card booking already paid by card (captured) announces a full refund", "cancel dialog for a card_hold booking releases the hold and charges nothing"); none of this plan's cases fail.
- `tests/dispatch-*.test.*` plus `tests/admin-no-hardcoded-colors.test.ts`: 146 passed.
- `npx eslint --quiet` on BoardCard.tsx, BookingsTable.tsx, both test files: clean.
- `npx tsc --noEmit`: 25 errors, the baseline, all in `tests/`; none added.

## Deviations from Plan

None - plan executed exactly as written.

Notes (not deviations):
- The `+N` rule is applied to GNet rows only (site bookings have no passenger rows and must keep their name unchanged, per the plan's behavior list).
- The shared-helper clause was resolved as "compute inline in both components": `lib/reservation-display.ts` is not in `files_modified`, so a small local `leadLabelOf` / `leadNameOf` was added to each component with identical calls.
- `PartialBooking` in `tests/BookingsTable.test.tsx` gained an optional `reservation` field so the fixture type-checks (same file the plan lists).
- Tests were written together with the implementation rather than as a separate failing-first commit.

## Known Stubs

None.

## Threat Flags

None. T-96-42 (stored XSS through a passenger name): the label is a plain string rendered as React text. T-96-43 (placeholder shown as a name): the fallback goes through `clientNameDisplay`; tests assert `GNet` / `Partner` never render.

## Open Items for the Orchestrator

- UI-SPEC backstop D4: a visual check on the deployed admin that `Over seat limit` is not clipped next to `GNet` and `Substitution` at the narrowest board column (the flag row wraps, so clipping is not expected).
- Plans 96-16 and 96-18 edit GnetBookingBits and BookingDetailPanel after this plan; no file overlap with this plan.

## Self-Check: PASSED

- `components/admin/dispatch/BoardCard.tsx` contains `board-gnet-over-capacity-` and `isOverCapacity(`: FOUND
- `components/admin/BookingsTable.tsx` contains `leadPassengerLabel(`: FOUND
- Commits `16fcf0bd` and `f80b83e6`: FOUND
