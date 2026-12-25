---
phase: 95-reliable-intake-partner-mapping
plan: 05
subsystem: api
tags: [gnet, status-service, admin-ui, security]
requires: []
provides:
  - "advanceBookingStatus refuses pending to confirmed for a GNet booking with no price (code price_required)"
  - "advanceResultToResponse maps price_required to HTTP 422 { error: 'price_required' }"
  - "useBookingMoves exports PRICE_REQUIRED_MESSAGE and shows it inline on every move surface"
affects: [95-09, 95-10, 95-12]
tech-stack:
  added: []
  patterns:
    - "gate inside the single status writer, before the RPC and before any after() side effect"
    - "lazy gnet_bookings read: only for a gnet booking moving to confirmed with no positive amount_eur"
key-files:
  created: []
  modified:
    - lib/booking-status-service.ts
    - components/admin/useBookingMoves.tsx
    - tests/booking-status-service.test.ts
    - tests/use-booking-moves.test.tsx
    - tests/gnet-status-push.test.ts
key-decisions:
  - "The gate reads gnet_bookings only when amount_eur is not > 0, so priced and non-partner bookings make no extra query"
  - "A failed gnet_bookings read returns db_error (fails closed), never price_required and never an allow"
  - "No lib/gnet-push.ts or status-writers-gate change: the gate lives in the one existing writer"
requirements-completed: []
status: complete
commits: 3
plan_head_before: 61e4af104f9dcb6032c4b267bc22e46ffebdd38d
plan_head_after: 46c9a10c5ba37119f102839d90340a3884d3c05f
actuals:
  tokens: 9000
  tasks: 2
  commits: 3
---

# Phase 95 Plan 05: Confirm price gate (D-16) Summary

A GNet booking can no longer be moved to confirmed without a price: the single status writer answers `price_required` (HTTP 422) and the admin shows a fixed inline sentence instead of a raw alert.

## What was built

- `lib/booking-status-service.ts`: new failure code `price_required`. After the VALID_TRANSITIONS check and before the RPC patch build, a partner booking moving to `confirmed` passes when `amount_eur > 0`; otherwise `gnet_bookings.agreed_amount_eur` is read by `booking_id` and must be `> 0`. The gate runs for every profile, runs no RPC and queues no `after()` work when it refuses. `advanceResultToResponse` maps it to 422 `{ error: 'price_required' }`.
- `components/admin/useBookingMoves.tsx`: exported `PRICE_REQUIRED_MESSAGE` (the locked UI-SPEC S8 sentence). `handleStatusChange` writes it into the existing per-booking `statusConflict` region on a `PatchError` 422 `price_required`; no `onPatched`, no `onStale`, no alert. The next attempt's `clearConflict` removes it. All surfaces (list, board drop, board menu, panel select) share this path.

## Tasks and commits

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 (tracer, TDD RED) | 17713305 | failing D-16 service cases and hook cases |
| 1 (tracer, TDD GREEN) | 414dbcdc | gate, 422 mapping, inline message |
| 2 | 46c9a10c | priced fixtures for the pending to confirmed GNet cases in gnet-status-push |

Tracer gate: `npx vitest run tests/booking-status-service.test.ts tests/use-booking-moves.test.tsx` re-run green (90 tests) before moving on; no `blocking-human` gate on the task.

## Verification

- Five-file command from Task 2 plus `tests/use-booking-moves.test.tsx`: 6 files, 146 tests pass.
- `tests/status-writers-gate.test.ts` unmodified (git diff --quiet exits 0).
- `npx eslint --quiet` on both source files and the changed tests: clean. `npx tsc --noEmit`: no error in any file touched here.
- Full suite: 17482 passed, 11 failed in 7 files (BookingsTable, admin colour guard, admin-theme-css, booking-status-migration load failure, email-policy-block, quote-builder, webhooks-stripe-payments hold lifecycle). None touch the gate or the GNet confirm path; the failure messages are unrelated (card_saved vs released, Russian email text, duplicate role=status elements, colour literals). Not changed here.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Test fixture] A priced booking pushes its price, so one assertion changed**
- **Found during:** Task 2
- **Issue:** The plan says to give failing fixtures a positive `amount_eur` and not change what is asserted as pushed. Once the fixture is priced, `pushGnetForTransition` (unchanged) correctly sends the price with CONFIRMED, so STATUS-01's `null` total could not stay.
- **Fix:** Only the five pending to confirmed cases (STATUS-01, 02, 03 failure, 03 success, D-05 guard) use a `pricedPending` fixture (amount_eur 180); STATUS-01 now asserts `'180.00'`. All other GNet transitions keep the unpriced shared fixture and their `null` assertions.
- **Files modified:** tests/gnet-status-push.test.ts
- **Commit:** 46c9a10c

**2. [Plan wording] `tests/gnet-push.test.ts` and `tests/booking-status-service.test.ts` fixture changes were not needed beyond Task 1**
- gnet-push.test.ts passed untouched. The regression case "a gated attempt reaches neither the GNet push nor the status email" was added in Task 1's RED commit, inside the 'D-16 price gate' block.

## Known Stubs

None.

## Threat Flags

None. T-95-17 (price-less CONFIRMED reaching GNet) is mitigated by the gate inside the single status writer; T-95-18 accepted (fixed sentence, no booking data).

## Self-Check: PASSED

- lib/booking-status-service.ts contains `price_required` in the union, the gate and `advanceResultToResponse`; components/admin/useBookingMoves.tsx exports `PRICE_REQUIRED_MESSAGE`.
- Commits 17713305, 414dbcdc, 46c9a10c exist on docs/95-context.
