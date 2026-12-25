---
phase: 99-partner-updates-cancellations
plan: 14
subsystem: database
tags: [gap-closure, gnet, supabase, migration, plpgsql, security, pricing, outbox, smoke]

requires:
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-13: reference_calc_state and reference_job_key in migration 116"
provides:
  - "gnet_apply_update queues the gnet.price job in the transaction of the write and answers price_key"
  - "both unchanged answers of gnet_apply_update carry the key of the newest open price job, or null"
  - "the price is locked once the office has confirmed (decision and write)"
  - "gnet_apply_price re-created in 117: gnet_bookings lock first, answers applied, skipped or locked"
  - "smoke 117 with eight new price tokens and the per-booking job counts in its header"
affects: [99-11, 99-15, 99-16, 99-20]

actuals:
  tokens: 6382
  tasks: 2
  commits: 4
plan_head_before: 19687c6eda3ed878facea5c0cf4ad77f0827e5b9
plan_head_after: fe6352b3c728b282d9e5679e1d50495d05e7e206

tech-stack:
  added: []
  patterns:
    - "A follow-up job is queued by the deciding SQL function; the answer carries its key, and a retry gets the open key again"
    - "A lock rule applied at the decision is repeated in the WHERE of the later write"

key-files:
  created: []
  modified:
    - supabase/migrations/117_gnet_partner_update.sql
    - tests/migration-117.test.ts
    - .planning/phases/99-partner-updates-cancellations/99-04-smoke-117.sql

key-decisions:
  - "After the office has confirmed (status other than pending and unpaid) or CONFIRMED was delivered, no automatic write changes the booking amount (owner-facing, provisional)"
  - "An unlocked booking is always re-priced; p_needs_price stays in the signature and is not read"

patterns-established:
  - "clock_timestamp() appears once in migration 117, for the second of the price key; every other written instant is now()"

requirements-completed: [CHG-01]

coverage:
  - id: D1
    description: "The price job of a partner UPDATE is queued in the transaction, with a ten-try key bound; the updated answer carries price_key"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#117 the price of an UPDATE: locked once confirmed, its job queued in the transaction (D-18, CR-01)"
        status: pass
    human_judgment: true
    rationale: "Text contract only; the SQL has not run. Smoke tokens price_enqueued, needs_price_ignored and reference_state run in plan 99-11."
  - id: D2
    description: "Both unchanged answers carry the key of the newest open price job (event-type filter, two-column order)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#carries that key as price_key in both unchanged answers"
        status: pass
    human_judgment: true
    rationale: "Text contract only; smoke token unchanged_price_key runs in plan 99-11."
  - id: D3
    description: "The price is locked once the office has confirmed; a route, class or duration change asks for a reference figure"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#locks on an agreed amount, on any status after pending and unpaid, or on a delivered CONFIRMED"
        status: pass
    human_judgment: true
    rationale: "Owner-facing provisional rule; the owner reviews it. Smoke token price_confirmed_lock runs in plan 99-11."
  - id: D4
    description: "gnet_apply_price locks gnet_bookings first, writes nothing on a confirmed or delivered booking and answers locked; service role only"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#117 gnet_apply_price: the price write, locked like every GNet function (WR-02, WR-03)"
        status: pass
      - kind: unit
        ref: "tests/gnet-intake-migration.test.ts#105_gnet_intake.sql - gnet_apply_price"
        status: pass
    human_judgment: true
    rationale: "Text contract only; lock order and behaviour need the live smoke (price_write_applied, price_write_locked, price_write_delivered, grants). Concurrency is not exercised by any test."

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 14: Migration 117 Gap Closure, Price Half Summary

**Migration 117 (still a file only) now queues the partner UPDATE price job inside the transaction, hands a retry the key of the open job, and never moves the booking amount after the office has confirmed, both at the decision and in the re-created `gnet_apply_price`.**

Nothing was run against a database. The proof so far is the text tests; the smoke runs in plan 99-11.

## Performance

- **Duration:** about 5 min of edits and tests (after reading)
- **Started:** 2026-12-22T01:25:21Z
- **Completed:** 2026-12-22T01:30:00Z
- **Tasks:** 2
- **Files modified:** 3

## Accomplishments

- CR-01 (price job): `gnet_apply_update` calls `outbox_enqueue` itself (`:u<second>` re-price, `:c<second>` reference, next second when taken, ten tries, then it raises). The updated answer carries `price_key`; both `unchanged` answers carry the newest open `gnet.price` key.
- WR-03: locked means an agreed amount, a status other than `pending` / `unpaid`, or a delivered CONFIRMED. The same rule is in the WHERE of the price write.
- WR-02: `gnet_apply_price` takes the `gnet_bookings` row lock first.
- IN-04: an unlocked booking is always re-priced.
- UWR-05 / IN-02 (SQL half): a queued reference run sets `reference_amount_eur` NULL, `reference_calc_state` `pending` and `reference_job_key`.
- IN-06 (price cases): smoke steps `price_confirmed_lock`, `reference_state`, `price_enqueued`, `unchanged_price_key`, `needs_price_ignored`, `price_write_applied`, `price_write_locked`, `price_write_delivered`, and the grants step covers the re-created function.

## Task Commits

1. **Task 1 (tracer): the price job inside the UPDATE** - `ebeb9d62` (test, RED: 11 failed), `dae07631` (security)
2. **Task 2: gnet_apply_price re-created** - `a07ebf77` (test, RED: 9 failed), `fe6352b3` (security)

Tracer gate: the Task 1 verify (both commands) passed before Task 2.

## Verification

- `npx vitest run tests/migration-117.test.ts tests/migration-116.test.ts tests/migration-110.test.ts tests/gnet-intake-migration.test.ts`: 4 files, 185 tests passed.
- Token greps of both tasks over the smoke: passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in `tests/migration-117.test.ts`. `npx eslint --quiet tests/migration-117.test.ts`: clean.
- `tests/gnet-intake-migration.test.ts`, migrations 105 and 116: not edited.
- By reading, the Phase 96 smoke `96-19-smoke-110.sql` still holds: its priced booking comes from `gnet_intake_new`, so it is `pending`, is re-priced, has its amount cleared and its price state set to `pending`.

## Applied price-relevant updates per booking (smoke header)

| Booking | A | B | C | D | E | F | G | H | I | J |
|---|---|---|---|---|---|---|---|---|---|---|
| Updates | 5 | 0 | 0 | 5 | 0 | 1 | 1 | 2 | 2 | 0 |
| Jobs queued | 3 reference | 0 | 0 | 5 re-price | 0 | 1 reference | 1 reference | 1 reference | 1 reference | 0 |

The limit is 8 per booking.

## Provisional owner choices

- **The price is locked once the office has confirmed.** A later change of route, class or duration gives a reference figure and "Check the price" instead of a moving price; a change of date or time alone asks for nothing. The alternative is to keep re-pricing until CONFIRMED is delivered.

## Decisions Made

- The `reference_state` smoke step sets an old figure, state and job key on booking A first, so the live run shows that they are replaced.
- `unchanged_price_key` also plants a newer row of another event type (the live proof of the event-type filter) and checks the JSON null once every price row is `sent`.
- The older refused-branch test bans `price_`; it now removes the one allowed read (`'price_key', v_open_key`) before the ban.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The `price_write_delivered` smoke step could not fail on the delivered rule**
- **Found during:** Task 2
- **Issue:** the booking with a delivered CONFIRMED (I) is also `confirmed`, so the status rule alone answers `locked`; a broken delivered condition would still pass.
- **Fix:** the same step adds booking J (`pending`, amount 500, delivered CONFIRMED) and checks `locked` with nothing changed. The header now says transaction ids A..J.
- **Files modified:** `99-04-smoke-117.sql`
- **Committed in:** `fe6352b3`

**Total deviations:** 1 auto-fixed (1 bug in a check). **Impact:** smoke only; no change to the migration.

## Issues Encountered

None.

## For the following plans

- **Do not apply 117 before plan 99-15 is in.** The route still queues its own price job, and `lib/gnet-price-deliver.ts` reads `locked` as `skipped`. Nothing is live, so there is no current effect.
- **99-15:** an `unchanged` answer's `price_key` can be the job of the NEW, `gnet.price:<uuid>` with no suffix.
- **99-15, one open point:** a re-price job stopped at the write leaves `price_calc_state` `pending`, and the amount the UPDATE cleared stays empty. Plan 99-15 as written calls neither `markDone` nor `markFailed` on `locked`, so the confirmed booking would read "price pending" until the office types a price. Not changed here (the plan says `locked` writes nothing); check it in 99-15.
- **99-20:** booking letters A..J are used; D has 5 of 8 price-relevant updates, A has 5.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Plan 99-20 can edit the same three files now.
- Plan 99-11 is unchanged; `gnet_apply_price` is on its grants list.

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-22*

## Self-Check: PASSED

The three changed files, this summary and the four task commits were found.
