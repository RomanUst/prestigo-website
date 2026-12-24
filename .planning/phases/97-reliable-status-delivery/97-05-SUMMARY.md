---
phase: 97-reliable-status-delivery
plan: 05
subsystem: api
tags: [gnet, cancel]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: migration 111 incl. gnet_mark_partner_cancel (97-01), push contract and seam tests (97-12), push engine over the ledger (97-04)
provides:
  - lib/payments/cancel.ts partner branch schedules pushGnetForTransition(cancelled) inside after(), logTag [cancel:gnet-push]
  - app/api/gnet/farmin/route.ts partner CANCEL stamps the exchange closed through gnet_mark_partner_cancel inside after()
  - components/admin/CancelBookingDialog.tsx GNet wording that says what really happens (CANCEL sent, may be refused once assigned, Decline reservation hint for pending)
affects: [97-09, 97-11]

plan_head_before: a6e683612e9534a9dea51cd404c703f785e7aa26
plan_head_after: 0c75e24153a279959b3bd4e62e372eebd05c2941

actuals:
  tokens: 14000
  tasks: 3
  commits: 6

key-files:
  modified:
    - lib/payments/cancel.ts
    - app/api/gnet/farmin/route.ts
    - components/admin/CancelBookingDialog.tsx
    - tests/payments-cancel.test.ts
    - tests/admin-bookings-cancel.test.ts
    - tests/gnet-farmin.test.ts
    - tests/cancel-booking-dialog.test.tsx

key-decisions:
  - "The CANCEL push in the cancel orchestrator is an async after() callback with its own try/catch around the awaited push, so a rejecting or non-promise push never surfaces; a missing request scope is caught around after() and logged as a warning with the booking id only"
  - "The push is scheduled for every applied partner cancel including quote-level cancels (suppressClientEmail only silences the client mail), and for assigned-or-later trips (D-19); GNet's refusal is the engine's business"
  - "The Farm In stamp catches both an rpc error (logs the error code only) and an exception; the answer to GNet never depends on it"
  - "CancelDialogBooking gained an optional status field, read only to add the pending-only Decline reservation sentence; AdminBooking already carries it"

duration: 25min
completed: 2026-12-18
---

# Phase 97 Plan 05: Partner cancel consistency Summary

Cancelling a partner booking from the admin dialog now sends CANCEL to GNet (it never did), and a cancel that comes from the partner closes the exchange with PARTNER_CANCEL so nothing more is sent for that booking.

## Tasks

1. **Task 1 (tracer)** `c1a9fe1a` (RED: partner push cases in payments-cancel and admin-bookings-cancel), `525acfe5` (partner branch of runCancel schedules the push). Confirmed and assigned partner trips push once with `{ bookingId, bookingSource: 'gnet', status: 'cancelled', amountEur, logTag: '[cancel:gnet-push]' }` after the response; site bookings, lost races and non-cancellable bookings push nothing; with after() throwing the result is unchanged. The cancel-route profile in booking-status-service is untouched.
2. **Task 2** `aff6efe9` (RED), `fd944e3e` (route). The accepted partner CANCEL schedules `rpc('gnet_mark_partner_cancel', { p_booking_id })` inside after(); the JSON answer and status 200 are unchanged on rpc error and when after() throws; a refused CANCEL and an unknown reservation stamp nothing.
3. **Task 3** `8ebe2797` (RED), `0c75e241` (dialog). The GNet paragraph reads the new wording; a pending partner booking gets the Decline reservation sentence; a site booking shows neither.

## Verification

- `npx vitest run tests/gnet-*.test.ts tests/payments-cancel*.test.ts tests/admin-bookings-cancel.test.ts tests/cancel-booking-dialog.test.tsx tests/BookingsTable.test.tsx tests/booking-status-service.test.ts tests/admin-assignment.test.ts`: 1021 passed, 2 failed. The 2 failures are the known pre-existing cancel-dialog cases in tests/BookingsTable.test.tsx.
- `npx tsc --noEmit`: 25 errors, all in `tests/`, same as baseline.
- `npx eslint --quiet` on the three source files: clean. No price literal or euro sign added to `components/`.

## Deviations from Plan

None - plan executed as written. One implementation detail differs from the plan's one-liner: the after() callback wraps the awaited push in its own try/catch (instead of passing the bare call), so a rejected or non-promise return from the push can never leak out of the callback.

## Known Stubs

None.

## Flagged items carried forward

- STAT-02 head-of-line: a code already in state sending when CANCEL is planned finishes first; the partner can receive one last chain code planned before the cancel (documented order rule, FI-24 robot pass).
- RESEARCH A6: the HTTP form of GNet's refusal of a provider CANCEL on an assigned trip is undocumented; the owner-run probe in the 97-03 post-deploy checklist confirms it.
- The migration 111 functions are not applied to any database yet (plan 97-03); until then the stamp rpc call in production would log an error code and leave the answer unchanged.

## Self-Check: PASSED
