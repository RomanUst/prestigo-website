---
phase: 97-reliable-status-delivery
plan: 12
subsystem: api
tags: [gnet, refactor, tests]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: plans 97-01 and 97-02 (migration 111, wire format) already on the branch
provides:
  - pushGnetForTransition input contract kind 'status' | 'update' (force removed)
  - the two call sites (driver re-assign, agreed-price PATCH) pass kind 'update'
  - caller tests asserting at the pushGnetForTransition seam
affects: [97-04]

plan_head_before: 1d417fbfb1e3df489a468ae3e48deb82bb261957
plan_head_after: 8cfcab877504123e80cbe2f89687bf5238271fd4

actuals:
  tokens: 14000
  tasks: 2
  commits: 2

key-files:
  created: []
  modified:
    - lib/gnet-push.ts
    - app/api/admin/bookings/[id]/assign/route.ts
    - app/api/admin/bookings/[id]/partner-price/route.ts
    - tests/gnet-push.test.ts
    - tests/admin-partner-price.test.ts
    - tests/admin-assignment.test.ts
    - tests/gnet-status-push.test.ts
    - tests/booking-status-service.test.ts

key-decisions:
  - "kind 'update' maps to the old force flag inside the helper, so nothing partner-visible changes until 97-04 gives it ledger meaning"
  - "Claim-model assertions (last_push_status payloads, or-filters, pushGnetStatus arguments, failure-record payloads) were deleted from caller tests; the helper stays covered by tests/gnet-push.test.ts"

duration: 15min
completed: 2026-12-18
---

# Phase 97 Plan 12: Push contract and caller tests at the seam Summary

`force?: boolean` became `kind?: 'status' | 'update'` on `pushGnetForTransition`, and every caller test that went through the real push helper now asserts at the helper's seam, so the engine rewrite in 97-04 changes no caller test.

## Tasks

1. **Task 1 (tracer)** `1c86c57e` - helper input type, two call sites, renamed cases in tests/gnet-push.test.ts and tests/admin-partner-price.test.ts. `kind === 'update'` drives the same internal flag the old `force` did.
2. **Task 2** `8cfcab87` - tests/gnet-status-push.test.ts, tests/booking-status-service.test.ts and tests/admin-assignment.test.ts mock `@/lib/gnet-push` and assert bookingId, bookingSource, status, kind and logTag.

## Verification

- `npx vitest run` on tests/gnet-push, admin-partner-price, admin-assignment, gnet-status-push, booking-status-service, admin-bookings, driver-cabinet-assign-email: 7 files, 299 tests, all pass.
- `npx tsc --noEmit`: 25 errors, the same as baseline, none in touched files.
- eslint on touched files: clean.

## Deviations from Plan

None in scope. Two observations:

- Test D of tests/admin-assignment.test.ts was titled "reassign no push" and passed only because the real helper's GNet call was never reached in the mock; the route does push on reassign (kind 'update', logTag `[assign:gnet-reassign]`). The test now asserts that real behaviour and is renamed.
- The old STATUS-03 (claim and failure payloads) and D-05 (missing gnet_bookings row) cases of tests/gnet-status-push.test.ts, and the failure-log-prefix case of booking-status-service, describe helper internals; they were removed from the caller tests as the plan directs.

## Known Stubs

None.

## Threat Flags

None.

## Self-Check: PASSED

Commits 1c86c57e and 8cfcab87 exist; all modified files present.
