---
phase: 97-reliable-status-delivery
plan: 04
subsystem: api
tags: [gnet, engine, ledger]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: migration 111 ledger functions (97-01), wire format (97-02), push contract kind 'status' | 'update' (97-12)
provides:
  - lib/gnet-push.ts delivery engine (plan, claim, send, record) with the exports pushGnetForTransition, deliverPlannedGnetPushes, drainGnetPushes, createGnetPushLedger, buildGnetPushRequest, classifyGnetPushError and the types GnetDrainSource, GnetDrainResult, GnetPushLedger, GnetLedgerRow, GnetSendContext, GnetPushEngineDeps
  - tests/helpers/gnet-ledger-double.ts (createLedgerDouble, LEDGER_STATES) following migration 111
  - tests/gnet-push-engine.test.ts
affects: [97-05, 97-06, 97-07, 97-08, 97-11]

plan_head_before: a79b98dd15326c4266570086dfef3810ef7a8acf
plan_head_after: 2b9bd7a342ffd7e5004fa93952997f28c5b30535

actuals:
  tokens: 36000
  tasks: 2
  commits: 3

key-files:
  created:
    - tests/helpers/gnet-ledger-double.ts
    - tests/gnet-push-engine.test.ts
  modified:
    - lib/gnet-push.ts
    - tests/gnet-push.test.ts

key-decisions:
  - "The drain's stop result follows the record result: exhausted comes with stop.exhausted taken from the record (true only on the sixth failure), failed always carries a non-null nextAttemptAt (falls back to now + retry seconds), refused stops as refused"
  - "A record that finds the row no longer sending (superseded by a cancel) does not stop the drain; it re-claims (bounded by 10 claims, then stop reason error)"
  - "The price is no longer taken from the caller: amountEur stays in the input contract but is unused; the engine reads gnet_bookings.agreed_amount_eur, else bookings.amount_eur, at send time"
  - "Sign-in failures are recorded as ordinary failed attempts; the kind is exposed by classifyGnetPushError for the alert of plan 97-11"

duration: 40min
completed: 2026-12-18
---

# Phase 97 Plan 04: Push engine over the status ledger Summary

`lib/gnet-push.ts` is rewritten as plan, watchdog, drain (claim the head row, send, record, re-claim), so dispatch steps reach GNet once, in order, and COMPLETE no longer drags CLOSE with it.

## Tasks

1. **Task 1 (tracer)** `e09561f5` (RED: ledger double + six tracer cases), `02193d26` (engine). A confirmed partner booking goes plan, claim, send, record; the watchdog key is published with a 60 s delay; a failing plan RPC logs one `<logTag> plan failed` line and arms nothing; nothing reaches the caller.
2. **Task 2** `2b9bd7a3` - error classification (sign-in, refused CANCEL, transient), the stop result per record state, and the behaviour tests: order with 1000 ms gap (D-06), concurrency in both callback orders, step back / replay (D-05, D-07), COMPLETE alone (D-13), CLOSE with the confirmed total (D-14), NO_SHOW then nothing (D-16, D-17), nothing after CANCEL (STAT-02), refused cancel (D-19), five failed stops then one exhausted stop (D-10, D-20), update rows (D-08, D-21), REJECT note only, and the parity of the code, state and decline-reason lists with migration 111. tests/gnet-push.test.ts is cut down to the entry guards and the RPC parameter wiring.

## Verification

- `npx vitest run` on tests/gnet-push-engine, gnet-push, booking-status-service, admin-partner-price, admin-assignment, gnet-status-push, admin-bookings, admin-bookings-cancel, driver-trip-step, driver-trip-progress, driver-cabinet-assign-email, gnet-farmin, gnet-client: 13 files, 659 tests, all pass.
- `npx tsc --noEmit`: 25 errors, the baseline, none in touched files.
- eslint on the four touched files: clean.
- Nothing here touched a database: the ledger functions are exercised through the in-memory double only; the live proof is the 97-01 smoke after plan 97-03 applies migration 111.

## Deviations from Plan

None in scope. Notes:

- TDD: Task 1 has a separate RED commit. Task 2's tests and the classification went into one commit; the RED run was observed (7 failing cases) before the classification was written.
- `GnetSendContext` is flat (gnetResNo, agreedAmountEur, closedTotalEur, bookingAmountEur, declineReasonCode, declineComment, details); transactionId and providerResNo live in `details`, as `loadPushDetails` returns them.
- `stop.nextAttemptAt` from a claim is included only when non-null.
- Accepted risk kept as planned: a failed plan RPC is visible only in the log; a missed CANCEL or NO_SHOW is not re-planned.

## Known Stubs

None.

## Threat Flags

None. Mitigations in place: T-97-12 (head-only claim, concurrency cases), T-97-13 (message CR/LF collapsed and cut to 400, logs carry ids, code and error class), T-97-14 (never-throw wrapper, rejection cases), T-97-15 (no code path in the engine plans CLOSE).

## Self-Check: PASSED

Commits e09561f5, 02193d26, 2b9bd7a3 exist; lib/gnet-push.ts, tests/helpers/gnet-ledger-double.ts, tests/gnet-push-engine.test.ts, tests/gnet-push.test.ts present.
