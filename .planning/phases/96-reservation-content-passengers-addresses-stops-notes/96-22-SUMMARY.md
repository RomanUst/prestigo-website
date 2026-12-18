---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 22
subsystem: gnet-farmin-update
tags: [gnet, farmin, transactions, gap-closure, security]
status: complete

requires:
  - phase: 96-19
    provides: "migration 110 file with public.gnet_apply_update (not yet applied live)"
  - phase: 96-21
    provides: "resolveWaypoint routes a landmark with a city"
provides:
  - "Farm In UPDATE branch is one call: rpc('gnet_apply_update', { p_booking_id, p_booking, p_content, p_snapshot, p_needs_price }) (WR-06)"
  - "Route-level proof that a QUOTE with a landmark-and-city stop is priced and a bare landmark is refused (WR-09)"
affects: [96-24, gnet-farmin, deploy-order]

actuals:
  tokens: 14000
  tasks: 2
  commits: 2
commits: 2
plan_head_before: eeacfefdd4f6a7ca023e00e4bb7801259d1c7b58
plan_head_after: ecefceb823072855171e401eeb8c3abdbbb09b3a

key-files:
  modified:
    - app/api/gnet/farmin/route.ts
    - tests/gnet-farmin.test.ts

key-decisions:
  - "applyUpdate computes needsPrice from stored.agreed_amount_eur first (rule unchanged), then makes the single rpc call; the route no longer writes bookings or the gnet_bookings snapshot"
  - "Outcomes: error, rejected call or any answer without a known status (or without a string booking_reference on 'updated') logs 'update failed code=<code|thrown|bad_answer>' and answers infraFailure('Internal error (update)'); 'closed' keeps the not-reopened business failure"
  - "The only gnet_bookings write left in applyUpdate is price_calc_state 'failed' after a failed enqueue; it never refuses the update"
  - "The route adds no note visibility and no p_partner_update argument: the function calls gnet_write_content with partner-update semantics (D-08, D-10)"

requirements-completed: [RECV-04, RECV-05, RECV-06, RECV-07, NOTE-01, NOTE-02]

coverage:
  - id: D1
    description: "A partner UPDATE of a stored open booking is exactly one gnet_apply_update call with the flat columns (no special_requests), the mapped content, the snapshot and p_needs_price; the route writes nothing to bookings or the gnet_bookings snapshot"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#update (WR-06): one call to gnet_apply_update carries the flat columns, the content, the snapshot and the price flag"
        status: pass
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#update (WR-06): applyUpdate holds the one rpc call and none of the four separate UPDATE writes"
        status: pass
    human_judgment: false
  - id: D2
    description: "A failed, rejected or unintelligible call answers HTTP 503 'Internal error (update)', queues nothing, and the log holds the error code only"
    requirement: "RECV-05"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#update (WR-06, T-96-68): a database error from the call is HTTP 503, queues nothing, and the log holds the code only (T-96-69)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Closed answer is the not-reopened business failure; Phase 95 price rules hold (p_needs_price, queue and dispatch after the call, failed enqueue marks 'failed' without refusing)"
    requirement: "RECV-07"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#update: a closed answer (cancelled, finished, missing) is a business failure and queues nothing"
        status: pass
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#update: a failed enqueue never refuses the update, dispatches nothing and marks the price state failed"
        status: pass
    human_judgment: false
  - id: D4
    description: "QUOTE with a landmark-and-city stop reaches Google as 'Old Town Square, Prague, CZ' and is priced; a bare landmark answers 'Price not available right now' with no Google call"
    requirement: "RECV-06"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#quote stops (WR-09, D-12): a stop with a landmark and a city is priced through \"landmark, city, country\""
        status: pass
    human_judgment: false
---

# Phase 96 Plan 22: Farm In UPDATE through one transactional call Summary

A partner UPDATE now lands whole or not at all: the route makes one `gnet_apply_update` call instead of four separate writes, and GNet retries on any failure.

## Accomplishments

- **WR-06 (tracer, c0c14ee5):** `applyUpdate` in `app/api/gnet/farmin/route.ts` computes `needsPrice` from the stored agreed amount, then calls `supabase.rpc('gnet_apply_update', ...)` with `p_booking` (flat columns plus the four lead client columns, no `special_requests` key), `p_content`, `p_snapshot` (`raw_payload`, `requested_vehicle_type`, `mapped_vehicle_class`, `mapping_exact`, `pickup_tz`, `pickup_tz_source`) and `p_needs_price`. The separate flat update, the `gnet_write_content` call, the price reset and the snapshot update are gone from the route. `closed` keeps the "Reservation is cancelled or already finished" answer; `updated` continues with the unchanged enqueue block and answers with the returned `booking_reference`.
- **Task 2 (ecefceb8):** a source test reads the `applyUpdate` text (one rpc call, no `.from('bookings')`, one `.update(` left: the failed-enqueue mark) and two QUOTE cases for WR-09 (landmark with a city is priced as `Old Town Square, Prague, CZ`; a bare landmark is refused without calling Google). No route change was needed for them.

## Verification

- `npx vitest run tests/gnet-*.test.ts tests/status-writers-gate.test.ts`: 18 files, 513 tests, all pass. `tests/gnet-content-contract.test.ts` also passes (with `tests/gnet-farmin.test.ts`: 163 tests).
- `npx tsc --noEmit`: 25 errors, all in tests/ (baseline, none added).
- `npx eslint --quiet app/api/gnet/farmin/route.ts tests/gnet-farmin.test.ts`: clean.

## Deviations from Plan

None in product code. Process notes:

- The Task 1 commit also contains every UPDATE case ported to the new doubles (the old cases cannot pass once the route changes); Task 2 added the source-text test and the two QUOTE landmark cases. The split of test cases between the two commits differs slightly from the plan's wording; the end state is the same.
- The project `verify` skill was replaced by its equivalent commands (targeted tests, tsc, eslint) because the run was scoped to the plan's files.

## Known Stubs

None.

## Threat Flags

None. T-96-68 (half-applied UPDATE) and T-96-69 (partner text in logs) are mitigated as planned: one rpc call, 503 on any failure, test with a passenger name in the error message asserts it is absent from the log.

## Next Phase Readiness

- **Deploy gate:** the route calls `public.gnet_apply_update`, which exists only after plan 96-24 applies migration 110. The Phase 96 merge to main must not happen before `96-24-LIVE-APPLY.md` records `SMOKE_OK_110`. Until then a partner UPDATE on the live database would answer 503 (function missing) and GNet would retry.
- Nothing else for the orchestrator: no migration was applied or touched here.

## Self-Check: PASSED

Files verified: app/api/gnet/farmin/route.ts, tests/gnet-farmin.test.ts. Commits verified on docs/96-context: c0c14ee5, ecefceb8.
