---
phase: 97-reliable-status-delivery
plan: 16
subsystem: api
tags: [gnet, outbox, engine, gap-closure, email]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: lease-fenced drain and the gnet.push watchdog handler (97-14, 97-06)
provides:
  - a failed plan RPC is tried GNET_PUSH_PLAN_ATTEMPTS (3) times, GNET_PUSH_PLAN_RETRY_MS (500 ms) apart, then queued as a gnet.push row keyed p<epoch> (status) or d<epoch> (update) and published delayed (WR-05)
  - replanGnetPush re-plans from the booking's own state (REJECT when declined, else the mapped status, or an update); the gnet.push handler runs it before the drain for p and d rows
  - enqueueOutboxEventOutcome ('inserted' | 'duplicate' | 'error'); enqueueOutboxEvent keeps its boolean contract
  - sendGnetPushAlert kind 'not_queued' when even the re-plan row cannot be written
  - loadPushDetails throws on a bookings or drivers read error, so a read failure is a failed attempt retried by the watchdog (WR-06)
affects: [97-17]

requirements-completed: []

plan_head_before: f5d63cbb7b4c16dd40e6a63b0d778d1f1ecee551
plan_head_after: f60327f11f9a6723685d516b5078a07afc91ff2a

actuals:
  tokens: 11200
  tasks: 3
  commits: 3

key-files:
  created: []
  modified:
    - lib/outbox.ts
    - lib/gnet-push.ts
    - lib/gnet-push-deliver.ts
    - lib/email.ts
    - tests/outbox.test.ts
    - tests/gnet-push-deliver.test.ts
    - tests/gnet-push-engine.test.ts
    - tests/gnet-push.test.ts
    - tests/gnet-push-alert.test.ts

key-decisions:
  - "The re-plan rides the existing gnet.push carrier: key tag p (status) or d (update) in the same outbox row type, so no new event type, label or migration; s rows keep today's drain-only behaviour and u/x tags stay rejected"
  - "A duplicate re-plan key (outbox_enqueue answers false without an error) counts as queued: the call that inserted the row published it, so the second caller publishes nothing and mails nothing; only an RPC error or exception reaches the operator"
  - "replanGnetPush plans REJECT when gnet_bookings.declined_at is set, so a re-plan never supersedes a decline with CANCEL; the plan is idempotent in the database, so a re-plan after a later transition already planned the same code changes nothing"
  - "loadPushDetails no longer swallows errors: a missing row without an error still goes out without a chauffeur, a read error fails the attempt (recorded failed, retried one minute later, D-10)"
  - "lib/gnet-push.ts still imports neither lead-sync nor gnet-push-deliver; the deliver module imports replanGnetPush and deliverPlannedGnetPushes from it"

duration: 25min
completed: 2026-12-18
---

# Phase 97 Plan 16: Lost plans re-planned, read errors retried (WR-05, WR-06) Summary

A database hiccup between the status write and the plan no longer loses a CANCEL, NO_SHOW or update silently (retry, then a watchdog re-plan row, then an email), and a read hiccup no longer sends a code without its chauffeur.

## What was built

**Task 1 (tracer), commit 64d06c92.** `lib/outbox.ts`: the gnet.push key tag group is `[spd]\d{9,12}`, `gnetPushReplanKey(bookingId, kind, atMs)` builds `:p<epoch>` or `:d<epoch>`, and `enqueueOutboxEventOutcome` tells `inserted`, `duplicate` and `error` apart; `enqueueOutboxEvent` is `outcome === 'inserted'`. `lib/gnet-push.ts`: `replanGnetPush` and a default `loadReplanState` (bookings status and source, gnet_bookings declined_at, explicit columns). `lib/gnet-push-deliver.ts`: p and d rows re-plan, log `replan=<status|update> planned=<n> reason=<...>` (ids only) and then drain; a ledger or read error is rethrown as `OutboxStoreError('db_error')` for the generic backoff. Dispatcher-level tests prove a lost CANCEL, a lost NO_SHOW after ON_LOCATION, REJECT for a declined booking (and nothing sent when it is already delivered), a d row re-sending ASSIGNED with the new chauffeur, a pending status planning nothing, and an s row never calling the re-plan state.

**Task 2, commit 41abd630.** `pushGnetForTransition` runs the plan up to 3 times with a 500 ms pause (injected `sleep`), logging each `plan failed ... attempt=<n>`; after the third failure `queueReplan` writes the p or d row available 60 s later and publishes it with `{ delaySeconds: 60, dedupSuffix: 'p' }`. `duplicate` logs `plan already queued` and does nothing else. `error` (or a throw) calls `alertNotQueued`, which names the reference (the booking id when the reference cannot be read) and the code, or `UPDATE`; it never throws. `sendGnetPushAlert` gained kind `not_queued` (subject `GNet status not queued: <reference>`, MANAGER_EMAIL only, plain text, one line per value). The docblock's "Accepted case" paragraph was rewritten. The old engine case "a failing plan RPC is logged as one line..." was replaced by the behaviour cases.

**Task 3, commit f60327f1.** `loadPushDetails` throws `bookings read failed` or `drivers read failed` on a read error; the existing drain path records the attempt failed and the watchdog retries. No driver, or a driver_id with no row, still goes out without a chauffeur.

## Verification

- `npx vitest run tests/outbox*.test.ts tests/gnet-*.test.ts tests/lead-sync*.test.ts tests/admin-gnet-*.test.ts tests/admin-partner-price.test.ts tests/admin-assign-gnet.test.ts tests/infra-vps-isolation-guard.test.ts`: 38 files, 1128 tests passed.
- `npx tsc --noEmit`: 25 errors, all in `tests/`, the same as the baseline (no new ones).
- `npx eslint --quiet` on every touched lib and test file: clean.
- Not run: the full suite (the orchestrator runs it after the last wave); no real email, GNet, Supabase or QStash call was made.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Type errors in new tests**
- **Found during:** Task 2 (full tsc count went from 25 to 30)
- **Issue:** my Task 1 test assigned `loadReplanState` onto an inferred engine type, and two new log-filter callbacks had implicit `any` parameters
- **Fix:** moved `loadReplanState` into the spread that builds the engine deps and typed the callbacks
- **Files modified:** tests/gnet-push-deliver.test.ts, tests/gnet-push-engine.test.ts, tests/gnet-push.test.ts
- **Commit:** 41abd630 (the Task 1 file fix rode along with Task 2)

Otherwise the plan was executed as written. Tests were written first and run red before each implementation; each task is one commit (test and implementation together, so no commit has a failing test).

## Accepted residual

A p row that runs after a partner CANCEL whose PARTNER_CANCEL stamp also failed would plan CANCEL from the cancelled status and GNet refuses it (D-19 path, shown in red). It needs four independent failures; IN-08 (Phase 99) removes the best-effort stamp (T-97-54).

## Known Stubs

None.

## Threat Flags

None. The only new outward surface is the not_queued email (reference or booking id and code, MANAGER_EMAIL only), covered by T-97-53.

## For the orchestrator

- Review dispositions to copy into 97-REVIEW-DISPOSITION.md: WR-05 fixed, WR-06 fixed, WR-11, IN-01, IN-06 deferred (reasons in the plan's table).
- Requirements were not re-marked (they stay at "Gaps Found" until re-verification).
- Plan 97-17 edits lib/gnet-push.ts, lib/gnet-token.ts and lib/email.ts next; the new exports are `GNET_PUSH_PLAN_ATTEMPTS`, `GNET_PUSH_PLAN_RETRY_MS`, `replanGnetPush`, `GnetReplanState`, and the `not_queued` kind of `sendGnetPushAlert`.

## Self-Check: PASSED

- lib/outbox.ts, lib/gnet-push.ts, lib/gnet-push-deliver.ts, lib/email.ts present with `gnetPushReplanKey`, `replanGnetPush`, `not_queued`, `bookings read failed`
- commits 64d06c92, 41abd630, f60327f1 exist on docs/97-context
