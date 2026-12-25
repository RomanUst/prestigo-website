---
phase: 100-certification-tooling-evidence
plan: 12
subsystem: security
tags: [gnet, driver, notifications, cron, cancel, security, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-test-flag-read.ts (plan 100-09): mayNotifyDriver"
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-test-flag.ts (plan 100-06): isTestBooking"
provides:
  - "The send-time rule in the 2-hour driver reminder"
  - "The send-time rule in the 24-hour driver reminder"
  - "The send-time rule in the driver 'trip cancelled' e-mail of a site or office cancel"
affects: [100-15, 100-26]

estimate:
  tokens: 50000
  tasks: 3
actuals:
  tokens: 6000
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 5a7cb206dc1a47a5546e9cf96a957679f0e945b6
plan_head_after: b10872d053a94d168e03f37aa46df8d48e8b76dd

tech-stack:
  added: []
  patterns:
    - "The rule is asked before logEmail: a notice that is never sent leaves no e-mail log row"

key-files:
  created: []
  modified:
    - app/api/cron/reminder-2h/route.ts
    - app/api/cron/reminder-24h/route.ts
    - lib/payments/cancel.ts
    - tests/cron-reminder-2h.test.ts
    - tests/cron-reminder-24h.test.ts
    - tests/payments-cancel-notices.test.ts

key-decisions:
  - "A skipped driver reminder records nothing: no email_log row, only one server log line with the booking id and the code test_booking_real_driver"
  - "The cancel engine keeps its booking columns: the driver notice block lets mayNotifyDriver read the booking flag itself"

patterns-established:
  - "Skip line of a guarded sender: tag, booking id, code test_booking_real_driver"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "The 2-hour driver reminder of a test booking reaches only a test driver; real bookings and the client reminder are unchanged"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/cron-reminder-2h.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The 24-hour driver reminder of a test booking reaches only a test driver; a skipped booking does not stop the others"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/cron-reminder-24h.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "A site or office cancel of a test booking e-mails only a test driver; the cancel result, the client e-mail and the operator alert are unchanged"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/payments-cancel-notices.test.ts tests/payments-cancel.test.ts tests/admin-bookings-cancel.test.ts"
        status: pass
    human_judgment: false

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 12: Send-time guard in the reminder crons and the cancel engine Summary

**A real driver who is still on a booking that became test now gets no 2-hour or 24-hour reminder and no "trip cancelled" e-mail; a test driver and every real booking are notified as before.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T15:19:14Z
- **Completed:** 2026-12-22T15:24:06Z
- **Tasks:** 3
- **Files modified:** 6

## Accomplishments

- Both reminder crons select `bookings.is_test` (live column) and ask `mayNotifyDriver` before the driver reminder. The choice of bookings and the client reminder rules are unchanged.
- The cancel engine asks `mayNotifyDriver` inside the driver notice block only. Its booking columns and the money path are untouched.
- Each sender has explicit cases for: test booking with a real driver, test booking with a test driver (D-08), real booking, and a failed flag read (the notice is sent).

## What a skipped driver reminder records

Nothing in the database. The rule is asked before `logEmail`, so no `email_log` row says that a reminder was sent. One server log line records the skip: `[cron/reminder-2h] driver notice skipped booking={id} code=test_booking_real_driver` (the same shape for `reminder-24h` and `[cancel]`).

Nothing retries because of the missing row:

- The 2-hour job is published once for each booking and the route still answers 200.
- The 24-hour cron picks bookings by pickup time, not by the log. A second run over the same booking asks the rule again, and the 24-hour run still counts the booking as processed.

This matches a booking with no accepted driver today, which also writes no driver row.

## Task Commits

1. **Task 1 (tracer): 2-hour reminder** - `d024a322` (test), `94e9e4c7` (security)
2. **Task 2: 24-hour reminder** - `c06b6276` (test), `c71e2afb` (security)
3. **Task 3: cancel e-mail** - `9e18723c` (test), `b10872d0` (security)

Tracer gate: the Task 1 verify was re-run after its commit (31 of 31 passed) before the expansion tasks.

## Files Created/Modified

- `app/api/cron/reminder-2h/route.ts` - `is_test` in the booking select, the rule before the driver reminder.
- `app/api/cron/reminder-24h/route.ts` - the same for the 24-hour reminder.
- `lib/payments/cancel.ts` - `driver_id` in the assignment select of the notice block, the rule before `logEmail`.

## Test files whose fixtures changed

- `tests/cron-reminder-2h.test.ts` and `tests/cron-reminder-24h.test.ts` - new describe blocks only.
- `tests/payments-cancel-notices.test.ts` - the double serves the `drivers.is_test` read, the accepted driver has a `driver_id`, and new cases. **One existing assertion changed:** the pinned driver lookup is now `status, driver_id, trip_token, drivers!inner(name, email)`. It still reads no vehicle column.

## Verification

- The five test files of the plan's verification: 270 of 270 passed.
- 14 test files around the three senders (the above, the payment and quote cancel suites, the outbox sweep, the flag tests): 643 of 643 passed. `tests/payments-cancel.test.ts` and `tests/admin-bookings-cancel.test.ts` were not changed.
- 43 test files that mention the changed functions or scan sources: 2386 of 2389 passed. The 3 failures are the known base failures of `tests/email-policy-block.test.ts`.
- `npx tsc --noEmit`: 25 errors, the baseline, none in `app/` or `lib/`. ESLint clean on the six changed files.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

None in the code. One existing select assertion in `tests/payments-cancel-notices.test.ts` had to follow the added `driver_id`, as noted above.

**Total deviations:** 0 auto-fixed.

## TDD Gate Compliance

Each task has a `test(100-12)` commit before its `security(100-12)` commit (`security` instead of `feat`, as the plan requires). Each RED run failed on assertions.

## Provisional owner choices

1. **D-09:** the office is not told that a real driver got no reminder or no cancel e-mail; only one server log line records it. A real driver who stays on a booking that became test is not told that it was cancelled.
2. **Failed flag read:** the notice is sent.
3. **A blocked notice writes no e-mail log row** (same choice as plans 100-09 and 100-11).

## Issues Encountered

The executor's generic worktree check expects an `agent-*` branch. This run is the sequential one on the pinned tree, so the commits are on `docs/97-context` as in the earlier Phase 100 plans (not a protected branch).

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Senders 6, 7 and 10 carry the rule. None of them depends on migration 118: `bookings.is_test` is live, and a failed `drivers.is_test` read allows the notice.
- A cancel with an accepted driver now makes one extra read of the booking flag, in the deferred notice step.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The six changed files and the six task commits exist.
