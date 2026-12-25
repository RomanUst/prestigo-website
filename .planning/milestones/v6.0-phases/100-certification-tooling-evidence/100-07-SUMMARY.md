---
phase: 100-certification-tooling-evidence
plan: 07
subsystem: integrations
tags: [gnet, crm, identity, chatwoot, outbox, test-flag, security]

requires:
  - phase: 99 (migration 107, live)
    provides: column bookings.is_test (constant default false)
provides:
  - "lead.booking job ends as skipped test_booking for a test reservation (no EspoCRM Lead)"
  - "sync.booking job ends as skipped test_booking for a test reservation (no identity link, no sync.espo / sync.chatwoot fan-out)"
  - "BookingRecord.is_test, read by the outbox booking select"
affects: [100-26 (apply of migration 118 starts stamping is_test), 100-27 (count of records already created)]

actuals:
  tokens: 2665
  tasks: 2
  commits: 4

commits: 4
plan_head_before: 762bdffa06ff66f8fdc1f209dc1c6037e7ec4265
plan_head_after: 442564a7219c556857dfb789c3a5a4ba309c9f51

tech-stack:
  added: []
  patterns:
    - "A test guard reads the stored boolean only (=== true); false, null or an absent field means not test"

key-files:
  created: []
  modified:
    - lib/outbox-store.ts
    - lib/lead-sync.ts
    - lib/sync-resolve.ts
    - tests/lead-sync-booking.test.ts
    - tests/sync-resolve.test.ts

key-decisions:
  - "A-05: two skip guards only (CRM lead job, booking sync job); records the existing gnettest bookings created stay untouched"
  - "resolveBooking reads the booking flag with its own readBooking call and skips only on a stored true; a missing row is still answered by the identity RPC as source_missing"
  - "A failed flag read retries the job (db_error) and resolves nothing, so an unreadable flag never creates an identity link"

patterns-established:
  - "Skip code test_booking ends the outbox row as skipped, the way source_missing does"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "A test reservation creates no EspoCRM Lead; a booking that is not test, or has no is_test field, is delivered as before"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/lead-sync-booking.test.ts#dispatchOutboxKey - test reservations create no Lead (A-05)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A test reservation creates no identity-registry link and no person sync (so no CRM contact and no chat contact); every other booking is resolved as before"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/sync-resolve.test.ts#sync.booking - test reservations get no identity and no chat contact (A-05)"
        status: pass
    human_judgment: false

duration: 2min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 07: Test Reservations Stay Out of the CRM and the Identity Registry Summary

**The two booking jobs of the outbox (`lead.booking`, `sync.booking`) now end as `skipped` with code `test_booking` for a test reservation, before any CRM or identity call.**

## Performance

- **Duration:** about 2 min of edits and tests (start recorded after the context reading)
- **Started:** 2026-12-22T05:08:54Z
- **Completed:** 2026-12-22T05:11:11Z
- **Tasks:** 2
- **Files modified:** 5

## Accomplishments

- `deliverBooking` skips a test reservation before the CRM client is touched.
- `resolveBooking` skips a test reservation before the identity call, so no identity link is written and no `sync.espo` / `sync.chatwoot` row is queued.
- Bookings that are not test, and every non-booking job, behave as before. All earlier cases stayed unchanged and green.

## Task Commits

1. **Task 1 (tracer): no CRM lead for a test reservation**
   - `9a52c9a6` (test, RED: 2 new cases failed, 27 passed)
   - `25a1bb06` (security, GREEN)
2. **Task 2: no identity link and no chat contact for a test reservation**
   - `0b1e6b6b` (test, RED: 2 new cases failed, 29 passed)
   - `442564a7` (security, GREEN)

Tracer gate: the Task 1 verify was automated only and passed again before Task 2 started (`end-of-phase` mode, no checkpoint).

## Files Created/Modified

- `lib/outbox-store.ts` - `is_test` added to `BOOKING_COLUMNS` and to the `BookingRecord` type.
- `lib/lead-sync.ts` - one branch in `deliverBooking`, after the missing-row check.
- `lib/sync-resolve.ts` - flag read and one branch in `resolveBooking`, before the identity call.
- `tests/lead-sync-booking.test.ts` - 4 new cases (test skipped, `false` delivered, field absent delivered, column selected).
- `tests/sync-resolve.test.ts` - 5 new cases (test skipped, `false`, field absent, missing row, failed read).

No pin of `BOOKING_COLUMNS` in another test had to move. The pins on `MANAGE_BOOKING_COLUMNS` in `tests/manage-page.test.tsx` belong to a different constant.

## Verification

- `npx vitest run` on `lead-sync-booking`, `lead-sync`, `sync-resolve`, `crm-sync`, `identity-store`: 168 passed.
- The same five plus 20 other files that drive the dispatcher or the resolver (chat, hooks, erasure, outbox): 675 passed in 25 files.
- `npx tsc --noEmit`: 25 errors, the baseline, none under `lib/`.
- `npx eslint --quiet` on the changed files: clean.

## Decisions Made

See `key-decisions`. The one point the plan left open: `resolveBooking` had no booking read of its own (the RPC `identity_resolve_booking` reads the row itself), so the guard calls `d.store.readBooking` first. It costs one extra read per `sync.booking` job.

## Provisional owner choices

- **A-05:** skip guards only. Records that the existing gnettest bookings already created in the CRM, the identity registry and the chat contacts are not changed or deleted. They are counted for the owner in plan 100-27.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- No schema change. `bookings.is_test` is live since migration 107, so this code is safe to deploy before migration 118; nothing is test until then.
- **For 100-27 (owner list):** once the sender is flagged and the switch back-fills `is_test` on the existing gnettest bookings, later changes to those bookings (for example a cancellation) are skipped too. A Lead or CRM booking that already exists keeps its last synced status. This follows from A-05 ("records stay") and should be said when the counts are given to the owner.

## Self-Check: PASSED

- FOUND: the 5 modified files.
- FOUND: commits `9a52c9a6`, `25a1bb06`, `0b1e6b6b`, `442564a7`.
- `test_booking` present in `lib/lead-sync.ts` and `lib/sync-resolve.ts`; `is_test` selected in `lib/outbox-store.ts`.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*
