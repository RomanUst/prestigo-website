---
phase: 99-partner-updates-cancellations
plan: 15
subsystem: api
tags: [gap-closure, gnet, farmin, pricing, outbox, security]

requires:
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-14: price_key in the answers of gnet_apply_update, locked answer of gnet_apply_price"
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-20: past answer and p_snapshot.pickup_in_past"
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-13: reference_calc_state and reference_job_key"
provides:
  - "the Farm In route publishes the price key the database returned and enqueues nothing for an UPDATE"
  - "an UPDATE of a stored booking is judged by the database before 'Pickup time is in the past'"
  - "the price job reads locked and settles price_calc_state; only the newest reference run writes the figure"
affects: [99-11, 99-16, 99-17]

actuals:
  tokens: 10641
  tasks: 3
  commits: 6
plan_head_before: c1bf0d5a98f89c9b97c0df46dcb3633bf7533c39
plan_head_after: 03ad6b0a4b585ae2b9afb81428c1df1d123bd962

tech-stack:
  added: []
  patterns:
    - "The route publishes an outbox key the database function returned; it queues no follow-up job itself"
    - "A background write guarded by a compare-and-set on the job key, in one UPDATE with both filters"

key-files:
  created: []
  modified:
    - lib/gnet-partner-change.ts
    - app/api/gnet/farmin/route.ts
    - lib/gnet-price-deliver.ts
    - tests/gnet-partner-change.test.ts
    - tests/gnet-farmin.test.ts
    - tests/gnet-price-deliver.test.ts
    - tests/gnet-partner-notify.test.ts

key-decisions:
  - "On the locked answer the job writes no price but settles price_calc_state: done when the booking carries a price, failed (office enters the partner price) when it does not (orchestrator decision)"
  - "parseUpdateAnswer is strict about price_key on updated (503, the retry lands on unchanged) and lenient on unchanged (a 503 would loop)"

patterns-established:
  - "lib/gnet-partner-change.ts repeats the gnet.price key grammar; a parity test holds it equal to parseOutboxKey"

requirements-completed: [CHG-01]

coverage:
  - id: D1
    description: "The route publishes price_key on updated and the open key on unchanged, suffixed or not, and never enqueues or writes price_calc_state (CR-01, IN-02 b)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#unchanged publishes the open price key"
        status: pass
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#update (CR-01, IN-02): the route never enqueues for an UPDATE and never writes the price state"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#reads as a price key exactly what parseOutboxKey reads as gnet.price"
        status: pass
    human_judgment: false
  - id: D2
    description: "An UPDATE of a stored booking with a past pickup is answered from the database (refused, past or unchanged); without a stored booking it is refused before the intake (WR-01)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin UPDATE with a pickup in the past: the database judges first (WR-01, D-06, D-07)"
        status: pass
    human_judgment: true
    rationale: "The route side is tested against mocked answers; the SQL decision has not run. It runs in plan 99-11."
  - id: D3
    description: "The price job ends a locked price run without a price and settles the calculation state (WR-03)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-price-deliver.test.ts#deliverGnetPrice - the database has locked the price (WR-03)"
        status: pass
    human_judgment: true
    rationale: "The settle rule is an orchestrator decision the owner has not reviewed; the SQL answer has not run against a database."
  - id: D4
    description: "A reference figure is written only under its own job key; a given-up run marks reference_calc_state failed and never touches price_calc_state (UWR-05, IN-02 a)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-price-deliver.test.ts#deliverGnetPrice - reference run (Phase 99, D-18)"
        status: pass
    human_judgment: false

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 15: The TypeScript Side of the Migration 117 Gap Closure Summary

**The Farm In route now publishes the price job the database queued (also on GNet's retry), lets the database judge a stored UPDATE before "Pickup time is in the past", and the price job honours a locked price and writes a reference figure only for the newest run.**

Nothing was run against a database, QStash or GNet. The proof is unit tests with doubles.

## Performance

- **Duration:** about 5 min of edits and tests (after reading)
- **Started:** 2026-12-22T01:38:47Z
- **Completed:** 2026-12-22T01:43:43Z
- **Tasks:** 3
- **Files modified:** 7

## Accomplishments

- CR-01 (price job), IN-02 b: both route-side enqueues and the price state write are gone. `updated` and `unchanged` answers publish `price_key`.
- WR-01 (route side): the route sends `p_snapshot.pickup_in_past`, reads the `past` answer, and still refuses a past pickup at once for NEW, QUOTE and an UPDATE without a stored booking.
- IN-04 (route side): the stored lookup reads `booking_id` only; `p_needs_price` is the constant `true`.
- WR-03 (job side): `locked` ends the row as skipped `price_locked`.
- UWR-05 / IN-02 a (job side): figure and `reference_calc_state` are written under `reference_job_key`; an overtaken run ends `reference_superseded`; a given-up run sets `failed`.

## Task Commits

1. **Task 1 (tracer): the price job survives a lost answer** - `f40a5c5e` (test, RED: 31 failed), `5013cf42` (security)
2. **Task 2: the database judges a stored UPDATE first** - `27275603` (test, RED: 9 failed), `4767efef` (security)
3. **Task 3: locked and the newest reference run** - `40f262b5` (test, RED: 18 failed), `03ad6b0a` (security)

Tracer gate: the Task 1 verify was re-run and passed before Task 2.

## Verification

- `npx vitest run tests/gnet-partner-change.test.ts tests/gnet-farmin.test.ts tests/gnet-price-deliver.test.ts tests/gnet-partner-notify.test.ts tests/outbox.test.ts tests/migration-117.test.ts`: 6 files, 611 tests passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in a source file of this plan.
- `npx eslint --quiet` on the changed source and test files: clean.

## Hand-over notes from the SQL plans

1. **Unsuffixed key:** the parser accepts `gnet.price:<uuid>` with and without `:u` / `:c`; a route test publishes all three forms.
2. **`locked` and "price pending":** done, see Deviations.
3. **`past`:** the route sends `pickup_in_past` and `parseUpdateAnswer` reads `past`. The blocker "do not apply 117 before 99-15" from 99-14 and 99-20 is closed.

## Decisions Made

- The state on `locked` is judged on a second read of the booking, so a price the office entered while the job ran counts.
- The state is marked before the outbox row is completed, as in `giveUp`: a failed mark leaves the row open.

## Deviations from Plan

### Orchestrator decision

**1. [Rule 2 - Missing critical] `locked` settles the calculation state**
- **Found during:** Task 3
- **Issue:** the plan says `locked` calls neither `markDone` nor `markFailed`. A re-price job stopped that way would leave `price_calc_state` `pending` for ever.
- **Fix:** `settleLocked` in `lib/gnet-price-deliver.ts` writes no price; it calls `markDone` when the booking has an amount or an agreed price, else `markFailed`. Both branches and the failed write are tested. No SQL change was needed.
- **Committed in:** `03ad6b0a`

**Total deviations:** 1 (directed by the orchestrator). **Impact:** one job behaviour differs from the plan text; no migration edited.

## Issues Encountered

None.

## For the orchestrator

- **Wording, not changed here:** when the state is `failed` and the booking has no price, the booking panel shows "Price not calculated" with the helper "The distance service did not answer. It is retried automatically." (`components/admin/gnet/GnetBookingBits.tsx`). In the rare `locked` case without a price this reason is not true and nothing is retried. The advice to enter the partner price is correct.
- **Reference run on a closed booking:** a run skipped as `booking_closed` or `booking_gone` leaves `reference_calc_state` `pending`. Plan 99-17 shows "being calculated" only for 10 minutes, so it does not stand for ever.
- `price_locked` and `reference_superseded` have no hint text in `lib/outbox-labels.ts` (skipped rows, no action needed).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- The TypeScript reads every answer of migrations 116 and 117. The live apply stays plan 99-11.

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-22*

## Self-Check: PASSED

The seven changed files, this summary and the six task commits were found.
