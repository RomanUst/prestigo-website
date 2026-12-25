---
phase: 99-partner-updates-cancellations
plan: 03
subsystem: api
tags: [gnet, pricing, outbox, qstash, supabase]

# Dependency graph
requires:
  - phase: 99-partner-updates-cancellations (plan 01)
    provides: "column gnet_bookings.reference_amount_eur (migration 116 file, not yet applied live)"
provides:
  - "gnetPriceCheckKey(bookingId, atMs) and the c<seconds> tag of the gnet.price outbox key"
  - "reference mode of deliverGnetPrice: writes only gnet_bookings.reference_amount_eur"
  - "GnetPriceStore.setReference(bookingId, amountEur)"
affects: [99-04, 99-06, 99-09, 99-11]

actuals:
  tokens: 5400
  tasks: 2
  commits: 4
plan_head_before: c6fe8fab5b61a902b5728d049752e9230b5dfd8b
plan_head_after: e0685507736e1e2e6f1ac749e3092f5aead4e1a2

tech-stack:
  added: []
  patterns:
    - "The outbox key tag selects the job mode (no tag: first price, u: re-price, c: reference figure)"

key-files:
  created: []
  modified:
    - lib/outbox.ts
    - lib/gnet-price-deliver.ts
    - tests/outbox.test.ts
    - tests/gnet-price-deliver.test.ts

key-decisions:
  - "A c-tagged gnet.price row is a reference run: same engine and stops rule as the re-price, but its only write is gnet_bookings.reference_amount_eur"
  - "A reference run that gives up ends its outbox row 'failed' and never touches price_calc_state; the check sits in giveUp, so the last-attempt catch follows it too"

patterns-established:
  - "Failure paths of a side job must not write the state of the main job"

requirements-completed: [CHG-01]

coverage:
  - id: D1
    description: "A c-tagged row computes the reference figure next to an agreed or existing price and writes only reference_amount_eur"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-price-deliver.test.ts#deliverGnetPrice - reference run (Phase 99, D-18)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A failed or skipped reference run leaves the booking price and price_calc_state alone, with the five-attempt cap kept"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-price-deliver.test.ts#deliverGnetPrice - a failed reference run leaves the price state alone (Phase 99, D-18, T-99-10)"
        status: pass
    human_judgment: false
  - id: D3
    description: "gnetPriceCheckKey builds the c-tagged key and parseOutboxKey reads it; first-price and u-tag keys are unchanged"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/outbox.test.ts#parseOutboxKey - gnet.price (Phase 95)"
        status: pass
    human_judgment: false

duration: 3min
completed: 2026-12-21
status: complete
---

# Phase 99 Plan 03: GNet reference price run Summary

**The gnet.price job has a reference mode: a c-tagged row computes what the changed trip would cost now and writes it only to `gnet_bookings.reference_amount_eur`, leaving the agreed or delivered price as it is (D-18).**

## Performance

- **Duration:** about 3 min
- **Started:** 2026-12-21T22:27:24Z
- **Completed:** 2026-12-21T22:30:35Z
- **Tasks:** 2
- **Files modified:** 4

## Accomplishments

- `gnetPriceCheckKey(bookingId, atMs)` builds `gnet.price:<uuid>:c<seconds>`; the first-price and `:u` keys parse as before.
- A reference run computes even when a price is agreed or already on the booking, and calls neither `applyPrice`, `markDone` nor `markFailed` (T-99-09).
- Every reference failure (no waypoint, Google, pricing config, zero price, exception on the fifth attempt) ends the outbox row only (T-99-10).

## Task Commits

1. **Task 1 (tracer): reference figure run**
   - `ddfd3fd6` (test, RED)
   - `7b7782a6` (security, GREEN)
2. **Task 2: failures leave the price state alone**
   - `c1a2cef7` (test, RED)
   - `e0685507` (security, GREEN)

No refactor commits.

## Files Created/Modified

- `lib/outbox.ts` - `gnet.price` key pattern accepts the `c` tag; new `gnetPriceCheckKey`.
- `lib/gnet-price-deliver.ts` - `setReference`, reference mode in `price()`, reference-aware `giveUp`.
- `tests/outbox.test.ts` - builder, parser and rejected-tag cases.
- `tests/gnet-price-deliver.test.ts` - reference run, failure paths, and the real store's write (mocked Supabase client).

## Decisions Made

None beyond the plan.

## Deviations from Plan

None - plan executed as written. No Rule 1-4 changes.

**TDD evidence note:** both RED runs failed on assertions about the missing behaviour (Task 1: 7 failing, Task 2: 6 failing). `gsd-tools check tdd-red-evidence` answered `INVALID_RED` for the Task 1 run because it cannot read Vitest reports (`tap-flat` has no `# tests` summary line; in JUnit output it takes `classname` for the test name). The plan is `type: execute`, so GREEN went ahead on the observed assertion failures.

## Verification

- `npx vitest run tests/gnet-price-deliver.test.ts tests/outbox.test.ts`: 121/121 passed.
- `npx tsc --noEmit`: 25 errors, the existing baseline; none in the four touched files.
- `npx eslint --quiet` on the four files: clean.
- Project `verify` gate: PASS for types, lint, the plan's tests and invariants. i18n and browser skipped (no strings, no UI). The full suite was left to the orchestrator, per the executor brief.

## Issues Encountered

None.

## Notes for later plans

- **99-04:** clear `reference_amount_eur` when it answers `price_job 'reference'` (already in that plan). A failed reference run does not clear an earlier figure itself.
- **99-09:** queue with `gnetPriceCheckKey(bookingId, Date.now())`.
- **99-11:** `setReference` needs migration 116 live before this code is deployed.
- **Wording, not changed:** a failed reference run shows in the outbox admin with the same hint as a failed price ("enter the partner price in the booking"), because `outboxErrorHint` sees only the code.
- **Narrow race, not handled:** a reference run that loaded the trip just before a newer UPDATE can write the older figure; the newer run overwrites it unless that run fails.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for 99-04. No blockers.

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-21*

## Self-Check: PASSED
