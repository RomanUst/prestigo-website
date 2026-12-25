---
phase: 100-certification-tooling-evidence
plan: 15
subsystem: security
tags: [gnet, driver, notifications, email, security, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-test-flag-read.ts (100-09): mayNotifyDriver, loadBookingIsTest; lib/gnet-test-flag.ts (100-06): testSubject"
  - phase: 100-certification-tooling-evidence
    provides: "the rule in the other eight driver senders (100-09, 100-11, 100-12)"
  - phase: 100-certification-tooling-evidence
    provides: "the recordExchanges dependency of the push engine (100-14), beside which loadBookingIsTest sits"
provides:
  - "The send-time rule in the partner cancel and partner change notices (lib/gnet-partner-notify.ts), also when the catch-up re-sends them"
  - "'[TEST] ' at the start of the four partner-change subjects and the push-alert subjects of a test reservation"
  - "GnetPushEngineDeps.loadBookingIsTest with a tolerant default reader"
  - "Static coverage: tests/gnet-test-flag.test.ts fails when a driver sender appears outside the list or a listed file stops calling the rule"
affects: [100-26, 100-27]

estimate:
  tokens: 70000
  tasks: 3
actuals:
  tokens: 7500
  tasks: 3
  commits: 8
commits: 8
plan_head_before: 732e8093d8d55d4eab3a592ad2faf2e116d9fee1
plan_head_after: 5bcd5d4fb24316939bc15381592a1385d061bb7e

tech-stack:
  added: []
  patterns:
    - "A notice the rule blocks counts as done: the partner event is stamped and no catch-up repeats it"
    - "An office alert takes an optional isTest; only the subject changes"
    - "A source-coverage test reads files with the TypeScript parser, so comments and strings neither fake nor hide a call"

key-files:
  created: []
  modified:
    - lib/gnet-partner-notify.ts
    - lib/email.ts
    - lib/gnet-push.ts
    - tests/gnet-partner-notify.test.ts
    - tests/gnet-partner-notice-catchup.test.ts
    - tests/gnet-push-alert.test.ts
    - tests/gnet-test-flag.test.ts

key-decisions:
  - "A partner notice skipped by the test-driver rule counts as handled, so notified_at is stamped"
  - "The 'Changed by partner' office mail says a blocked driver was not told (field driverHeldAsTest)"
  - "The coverage test allows four sender names anywhere instead of allowing files, so a new send in an allowed file is still caught"

patterns-established:
  - "A new driver sender is named sendDriver..., calls the rule and is added to GUARDED_SENDERS"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "A partner cancel, partner change or removed-driver notice of a test reservation reaches only a test driver; real bookings are unchanged; a skipped notice is stamped and not repeated"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-partner-notify.test.ts tests/gnet-partner-notice-catchup.test.ts tests/partner-notice-email.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Office alerts of a test reservation start with '[TEST] '; real subjects and every body are unchanged"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-push-alert.test.ts tests/gnet-partner-notify.test.ts tests/gnet-new-partner-email.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The 'Changed by partner' mail does not report a blocked driver as told"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/gnet-partner-notify.test.ts#Phase 100 (D-09): what the office is told about a blocked driver notice"
        status: pass
    human_judgment: false
  - id: D4
    description: "A driver sender outside the list, or a listed file without the rule, fails the suite"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-test-flag.test.ts"
        status: pass
    human_judgment: false

duration: 9min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 15: Last driver senders, [TEST] office subjects and sender coverage Summary

**A real driver now gets no partner cancel or change notice about a test reservation, office alerts about it start with "[TEST] ", and a static test fails when any driver sender is missing the rule.**

## Performance

- **Duration:** about 9 min
- **Started:** 2026-12-22T16:10:39Z
- **Completed:** 2026-12-22T16:19Z
- **Tasks:** 3
- **Files modified:** 7

## Accomplishments

- `lib/gnet-partner-notify.ts` asks `mayNotifyDriver` before the push and the e-mail of a cancel and of a change. The test driver and every real booking are notified as before (D-08).
- The removed-driver notice goes through `notifyReleasedDrivers`, guarded since 100-11. It is now also tested from the partner update.
- Four partner-change subjects and the push-alert subjects carry "[TEST] " for a test reservation. E-mail bodies and driver subjects are unchanged.
- The coverage test reads every file of `lib/` and `app/`.

## How a skipped notice is stamped

A blocked notice makes the driver step answer "done", the same as a trip without an accepted driver. With the other steps through, `gnet_partner_events.notified_at` is set and the catch-up never sends it later. No `email_log` row is written. One log line records it: `[gnet-partner-notify] driver notice skipped booking={id} code=test_booking_real_driver` (removed driver: `[fleet-release] notice skipped ...`).

## The catch-up file

`lib/gnet-partner-notice-catchup.ts` is **unchanged**: it sends nothing to a driver itself, it only calls the notify module. Two cases in its test file prove the rule holds on a re-send.

## GUARDED_SENDERS

1. `app/api/admin/bookings/[id]/assign/route.ts`
2. `app/api/admin/bookings/[id]/vehicle/route.ts`
3. `app/api/cron/reminder-24h/route.ts`
4. `app/api/cron/reminder-2h/route.ts`
5. `lib/driver-accept-email.ts`
6. `lib/driver-cabinet/offer-notify.ts`
7. `lib/fleet-release-notify.ts`
8. `lib/gnet-partner-notify.ts`
9. `lib/payments/cancel.ts`

## Allow-list (names allowed in any file)

| Name | Reason |
|------|--------|
| `sendDriverLoginCodeEmail` | sign-in code the driver asked for, not about a booking |
| `sendDriverCabinetInviteEmail` | invitation into the cabinet, not about a booking |
| `sendDriverDeclineNotification` | goes to the office, no driver receives it |
| `sendDriverAcceptedTripEmail` | asks the rule itself inside `lib/driver-accept-email.ts` |

A function's own definition does not count, so no defining file needs an exception. The scan also treats `notifyCabinetDriverOfOffer` as a sender (its rule works only when the caller passes the two flags), and allows only `lib/driver-cabinet/push.ts` to import `web-push`.

**Limit:** a future sender with a name outside `sendDriver...` that calls Resend directly is not seen.

## Task Commits

1. **Task 1 (tracer): partner notices and catch-up** - `6b61db37` (test), `e7b00598` (security)
2. **Task 2: [TEST] subjects** - `f58587f4` (test), `e7d71d2c` (security)
3. **Office line about a blocked notice (deviation 1)** - `380beb06` (test), `1f820a6b` (security)
4. **Task 3: static coverage** - `05d434da` (test), `5bcd5d4f` (test, deviation 2)

Tracer gate: the Task 1 verify was re-run after its commit (182 of 182 passed) before Task 2.

## Files Created/Modified

- `lib/gnet-partner-notify.ts` - the rule at each driver send, the booking flag for the office alerts, the office line.
- `lib/email.ts` - `isTest` on both alert functions, `driverHeldAsTest` on the applied-change alert, the reason beside the new-partner subject.
- `lib/gnet-push.ts` - optional `loadBookingIsTest`, read only for the exhausted and not-queued alerts. No column name of the flag; `buildGnetPushRequest` is untouched.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The office mail could say a blocked driver was told**
- **Found during:** hand-over note from plan 100-11
- **Issue:** `driverNotified` said what the partner change asked for, not what was sent. The removed-driver line also said he is told.
- **Fix:** for a test reservation the module asks the rule for that driver and sends `driverHeldAsTest`; the mail prints "not told" with the reason. Nothing new about the driver or the client is in the mail.
- **Files modified:** lib/gnet-partner-notify.ts, lib/email.ts, tests/gnet-partner-notify.test.ts
- **Committed in:** `380beb06`, `1f820a6b`

**2. [Rule 1 - Bug] The new coverage case passed the 5 second test limit in a loaded run**
- **Found during:** Task 3, the run of all related test files
- **Issue:** every file of `lib/` and `app/` was parsed (about 2 s alone, 5.4 s with 89 files running).
- **Fix:** only a file whose text holds a sender name or `web-push` is parsed (about 0.2 s).
- **Committed in:** `5bcd5d4f`

---

**Total deviations:** 2 auto-fixed (2 bugs). **Impact on plan:** no file outside the plan's list.

## TDD Gate Compliance

Tasks 1 and 2 and deviation 1 each have a `test(100-15)` commit that failed on assertions (5, 15 and 2 cases) before the `security(100-15)` commit. Task 3 is a test-only task: its cases passed at once because no sender was missing. A temporary file with an unlisted `sendDriverPush` import made it fail and name the file; the file was removed.

## Verification

- The six files of the plan's verification: 404 of 404 passed.
- 89 test files that mention the changed modules: 3459 passed, 8 failed. The 8 are known base failures (2 in `tests/BookingsTable.test.tsx`, 3 in `tests/email-policy-block.test.ts`, 3 in `tests/webhooks-stripe-payments.test.ts`).
- `npx tsc --noEmit`: 25 errors (baseline), none in a changed file. ESLint clean on the changed files.

## Provisional owner choices

1. **D-11:** the "New GNet partner account" mail is never prefixed, although D-11 lists it. It goes out on the first reservation of an account nobody has seen, so it cannot be a test sender yet (for plan 100-27's list).
2. **Wording of the two new office lines:** "Driver told about the change: no (this is a test reservation and he is not a test driver)" and "The removed driver is not told: this is a test reservation and he is not a test driver."
3. **Cancel alerts** name the assigned driver as before and say nothing about a held-back notice; they never claimed he was told.
4. **Failed flag read:** the notice is sent, and the subject gets no prefix.

## Issues Encountered

The executor's generic worktree check expects an `agent-*` branch. This run is the sequential one on the pinned tree, so the commits are on `docs/97-context` as in the earlier Phase 100 plans (not a protected branch).

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- All ten driver sends of D-09 carry the rule. `bookings.is_test` is live; `drivers.is_test` needs migration 118, and until then a failed read allows the notice.
- For 100-26: nothing here needs an extra apply step.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The seven changed files and the eight commits exist.
