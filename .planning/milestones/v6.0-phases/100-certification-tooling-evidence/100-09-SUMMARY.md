---
phase: 100-certification-tooling-evidence
plan: 09
subsystem: security
tags: [gnet, driver, assignment, security, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-test-flag.ts (plan 100-06): canNotifyDriver, assignmentRuleError, ASSIGNMENT_RULE_MESSAGES, isTestBooking"
  - phase: 100-certification-tooling-evidence
    provides: "migration 118 (plan 100-01, not applied): drivers.is_test and the driver_assignments_test_rule trigger"
provides:
  - "lib/gnet-test-flag-read.ts: tolerant readers of the two flags and the async send-time guard mayNotifyDriver"
  - "the two-sided Test driver gate of the assign route, answered before the insert"
  - "the send-time rule in the assign route notice block and in the cabinet offer notice"
affects: [100-10, 100-11, 100-12, 100-15, 100-16, 100-26]

estimate:
  tokens: 65000
  tasks: 3
actuals:
  tokens: 6600
  tasks: 3
  commits: 6
commits: 6
plan_head_before: e3f9a3e54d1e53ac163633266948785693749213
plan_head_after: 6349270270ad4217d7de71718935e5210b39ae71

tech-stack:
  added: []
  patterns:
    - "A column of an unapplied migration is read by its own one-column select, never inside a select something else depends on"
    - "A sender guard fails open; the assignment gate and the database trigger fail closed"

key-files:
  created:
    - lib/gnet-test-flag-read.ts
    - tests/gnet-test-flag-read.test.ts
  modified:
    - app/api/admin/bookings/[id]/assign/route.ts
    - lib/driver-cabinet/offer-notify.ts
    - tests/admin-assign-gnet.test.ts
    - tests/admin-assignment.test.ts
    - tests/driver-cabinet-assign-email.test.ts
    - tests/admin-assign-vehicle.test.ts
    - tests/admin-bookings-status-gates.test.ts

key-decisions:
  - "mayNotifyDriver reads the driver flag only for a test booking: any driver may hear about a real one, so a real booking costs no extra read and logs nothing before migration 118"
  - "The trigger refusal of migration 118 is answered as test_driver_rule only when the code is 23514 and the message names the rule"
  - "The offer notice takes testFlags as one optional object; without it the driver may be notified"

patterns-established:
  - "Senders ask canNotifyDriver (flags in hand) or mayNotifyDriver (ids only) before they send"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "Tolerant flag readers and mayNotifyDriver: truth table, failed reads, no throw"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-test-flag-read.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The assign route refuses a test-driver mismatch both ways before the insert and works without the flag column"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/admin-assign-gnet.test.ts#the Test driver rule (D-09)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The offer path sends nothing when the rule says no and notifies the test driver on a test reservation as before"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/driver-cabinet-assign-email.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "The database trigger of migration 118 and the route agree on the live database"
    requirement: CERT-01
    verification: []
    human_judgment: true
    rationale: "Migration 118 is not applied and there is no local database; the trigger refusal is proven only against a test double until the live apply of plan 100-26"

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 09: Test-driver gate and send-time guard Summary

**The assign route now refuses a real driver on a test trip and the test driver on a real trip before anything is written, and the ride-offer path asks the same rule before it sends.**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-22T05:38:17Z
- **Completed:** 2026-12-22T05:42:08Z
- **Tasks:** 3
- **Files:** 2 created, 7 modified

## Accomplishments

- `lib/gnet-test-flag-read.ts` gives every driver sender one question to ask, and it works on a database that has no `drivers.is_test` column.
- `POST /api/admin/bookings/[id]/assign` answers 422 for a mismatch in either direction: no insert, no status write, no GNet push, no notice.
- The offer e-mail and push go to the test driver on a test reservation exactly as to a real driver on a real booking (D-08).

## Signatures of the readers

```ts
type TestFlagRead = { isTest: boolean; ok: boolean }

loadDriverIsTest(supabase, driverId: string): Promise<TestFlagRead>
loadBookingIsTest(supabase, bookingId: string): Promise<TestFlagRead>
mayNotifyDriver(supabase, input: { bookingId: string; driverId: string; bookingIsTest?: boolean }): Promise<boolean>
```

None of them throws. A failed read logs one line: `[gnet-test-flag] {driver|booking} flag read failed {driver|booking}={id} code={code}` (`no_row` for a missing row, `exception` for a thrown error).

`notifyCabinetDriverOfOffer` gained an optional `testFlags?: { bookingIsTest: boolean; driverIsTest: boolean }`.

## The three new error codes (all 422)

| Code | When | Message |
|---|---|---|
| `test_driver_required` | test booking, driver who is not test | `This is a test booking. Choose a driver marked Test driver.` |
| `test_driver_not_allowed` | real booking, test driver | `This driver is a test driver and cannot take a real booking.` |
| `test_driver_rule` | the trigger of migration 118 refused the insert | `A TEST booking takes only a test driver, and a real booking never does. Reload the page and choose again.` |

Any other check violation on `driver_assignments` keeps the 500 `Failed to create assignment`.

## Task Commits

1. **Task 1 (tracer): readers and mayNotifyDriver** - `3f1b338c` (test), `edc790c8` (security)
2. **Task 2: the assign route gate** - `24e3f674` (test), `aba8887e` (security)
3. **Task 3: senders 1 and 2** - `18451853` (test), `63492702` (security)

Tracer gate: the Task 1 verify was re-run after its commit (66 of 66 passed) before the expansion tasks.

## Test files whose fixtures changed

The extra `drivers.is_test` read was added to the doubles of:

- `tests/admin-assign-gnet.test.ts` (also the new rule cases)
- `tests/admin-assignment.test.ts` (the positional doubles of Test 3, Test 5, Test A, B, E and the shared `makeFullAssignMock`)
- `tests/driver-cabinet-assign-email.test.ts` (also the new send-time cases)
- `tests/admin-assign-vehicle.test.ts` (outside the plan's file list; it imports the route)
- `tests/admin-bookings-status-gates.test.ts` (outside the plan's file list; it imports the route)

No existing assertion was changed.

## Verification

- The five route test files, `tests/gnet-test-flag-read.test.ts` and `tests/gnet-test-flag.test.ts`: 186 of 186 passed.
- 16 test files that read source text near the changed files (cabinet isolation and security, status and payment writer gates and others): 382 of 382 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in a changed file. ESLint clean on the changed files.

## Deploy order

Before 118 the driver flag reads as false; the gate then refuses only a test booking, and none exists before 118.

Until 118 is applied, every assignment also logs one `driver flag read failed ... code=42703` line (expected, not a fault).

## Decisions Made

See `key-decisions`.

## Deviations from Plan

None in the code. Two fixture files outside `files_modified` were touched, as the plan's action allows ("Run every test file that imports this route ... adjust only fixtures").

**Total deviations:** 0 auto-fixed.

## TDD Gate Compliance

Each task has a `test(100-09)` commit before its `security(100-09)` commit (`security` instead of `feat`, as the plan requires). The RED run of Task 1 used a throwaway stub that was never committed, so its failures were assertion failures and not a missing module.

## Provisional owner choices

1. **D-08:** the test driver on a test reservation gets the normal offer notices (no added word, same text as a real offer). Only "test booking, real driver" is silenced.
2. **D-09:** the rule is two-sided and is refused by the server; the office cannot override it.
3. **Failed flag read:** an assignment of a real booking goes through and a notice is allowed. A test booking is refused as `test_driver_required`.
4. **Wording of `test_driver_rule`:** the UI contract has no sentence for this code, so the sentence in the table above was written here.
5. **A blocked notice writes no e-mail log row:** in the assign route the rule is checked before `logEmail`, so nothing is recorded for a notice that was never sent.

## Issues Encountered

The executor's generic worktree check expects an `agent-*` branch. This run is the sequential one on the pinned tree, so the commits are on `docs/97-context` as in the earlier Phase 100 plans (not a protected branch).

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Sender plans can call `mayNotifyDriver` where they hold only ids, or `canNotifyDriver` where they hold both flags. In a guard of `lib/gnet-partner-notify.ts`, a blocked step must count as done (return true), or the catch-up retries for ever (100-PATTERNS family 9).
- Plan 100-26: the live check of the trigger refusal (a real driver on a test booking answers 422, not 500) belongs to the apply day.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The created and changed files and the six task commits exist.
