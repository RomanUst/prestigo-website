---
phase: 97-reliable-status-delivery
plan: 06
subsystem: api
tags: [gnet, outbox, qstash]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: lib/gnet-push.ts engine over the status ledger (97-04), migration 111 plan functions that enqueue the gnet.push watchdog row (97-01)
provides:
  - lib/gnet-push-deliver.ts gnet.push outbox handler (deliverGnetPush, GnetPushDeliverDeps)
  - outbox key gnet.push:<uuid>:s<epoch seconds> (parseOutboxKey, gnetPushKey), label 'GNet push', error hints for the push_* codes
  - dispatcher branch in lib/lead-sync.ts before the CRM gate
  - isolation-guard allowlist entry for lib/gnet-push-deliver.ts
affects: [97-07, 97-08, 97-11]

plan_head_before: 711b8a1844bfcbb3cb2dc1b44617b1e9fb01a31d
plan_head_after: f5bff8cad989644497ec290a3bacd966a927a720

actuals:
  tokens: 24000
  tasks: 2
  commits: 3

key-files:
  created:
    - lib/gnet-push-deliver.ts
    - tests/gnet-push-deliver.test.ts
  modified:
    - lib/outbox.ts
    - lib/outbox-labels.ts
    - lib/lead-sync.ts
    - tests/outbox.test.ts
    - tests/outbox-admin.test.ts
    - tests/infra-vps-isolation-guard.test.ts

key-decisions:
  - "The retry is flat: the handler reschedules the outbox row to the ledger's next_attempt_at (fallback now + 60 s when it is null or not a date) and never calls retryLater, so the 60/300/900 ladder cannot stretch the cadence"
  - "The stop reason 'exhausted' (the sixth failure recorded by this run, or an already exhausted head) completes the outbox row failed push_exhausted in the same run; 'refused' completes failed push_refused; neither reschedules or publishes"
  - "Delivered-then-stopped runs (nothing_open, exchange_closed, no_row after at least one send) complete the row sent; with nothing delivered they complete skipped with nothing_pending / exchange_closed / no_row"
  - "A drain stop of 'error' is rethrown so the dispatcher's generic backoff applies; a GnetLedgerError becomes OutboxStoreError('db_error') so the admin shows db_error rather than internal_error"

duration: 25min
completed: 2026-12-18
---

# Phase 97 Plan 06: gnet.push retry carrier Summary

A failed status code is now retried every minute by the existing outbox and QStash dispatcher through a `gnet.push` handler, up to the first attempt plus five retries, after which only the manual re-send remains.

## Tasks

1. **Task 1 (tracer)** `606157ac` (RED: key shape, label, tracer cases), `4dcfbad8` (key, label, handler, dispatcher branch). A failed ASSIGNED is picked up by the watchdog key through `dispatchOutboxKey` and delivered; nothing open completes skipped `nothing_pending`; the branch runs with the CRM unconfigured.
2. **Task 2** `f5bff8ca`. Flat one-minute cadence, the six-attempt cap (including the run that records the sixth failure), busy / refused / exchange closed / no row / ledger error outcomes, the isolation allowlist entry, key and label tests in `tests/outbox.test.ts` and `tests/outbox-admin.test.ts`, and import-boundary assertions (read from the import lines of `lib/gnet-push.ts` and `lib/gnet-push-deliver.ts`). The RED run (12 failing cases) was observed before the mapping was written.

## Verification

- `npx vitest run tests/gnet-push-deliver.test.ts tests/outbox.test.ts tests/outbox-admin.test.ts tests/infra-vps-isolation-guard.test.ts tests/gnet-price-deliver.test.ts`: 5 files, 167 tests, pass.
- All 34 files matching `tests/gnet-*`, `tests/outbox*`, `tests/lead-sync*`, `tests/infra-vps*`: 928 tests, pass.
- `npx tsc --noEmit`: 25 errors, the baseline, none in touched files.
- eslint on the changed lib and test files: clean.
- No live service was called; the ledger is the in-memory double of `tests/helpers/gnet-ledger-double.ts`. The live proof of the watchdog (migration 111 enqueueing the row, QStash delivering it) waits for plan 97-03's apply.

## Deviations from Plan

None in scope. Notes:

- `tests/outbox-admin.test.ts` got the label assertion only; the key parse and build cases are in `tests/outbox.test.ts` as the plan lists.
- Added error hints for `push_exhausted`, `push_refused`, `push_failed` and `push_busy` in `lib/outbox-labels.ts` (the admin outbox table shows them next to the code); not in the plan's text, same file the plan already touches.
- `lib/gnet-push-deliver.ts` has the three-reason mapping in Task 1's commit and the rest in Task 2's; Task 1's default branch throws (generic backoff) until Task 2 completes it.

## Known Stubs

None.

## Threat Flags

None. Mitigations in place: T-97-22 (allowlist entry with reason; the engine imports neither lead-sync nor the handler, asserted by reading its import lines), T-97-36 (flat 60 s reschedule from the ledger's next_attempt_at, cap of six attempts, dedupSuffix `a<attempts>` per outbox attempt, terminal outbox outcomes for exhausted and refused; every case tested).

## Self-Check: PASSED

Commits 606157ac, 4dcfbad8, f5bff8ca exist; lib/gnet-push-deliver.ts and tests/gnet-push-deliver.test.ts present.
