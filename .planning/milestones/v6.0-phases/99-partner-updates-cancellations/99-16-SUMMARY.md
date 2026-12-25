---
phase: 99-partner-updates-cancellations
plan: 16
subsystem: api
tags: [gap-closure, gnet, farmin, notifications, security]

requires:
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-13: gnet_partner_events.notified_at (migration 116, file only)"
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-15: the route's handling of unchanged and past"
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-18: notifyReleasedDrivers with its reason option"
provides:
  - "notified_at stamped on a partner event after a complete notice"
  - "lib/gnet-partner-notice-catchup.ts: notifyPendingPartnerEvents(bookingId) and the two pure rebuild functions"
  - "a replayed CANCEL and an unchanged UPDATE send the notices the first request never sent"
  - "notifyPartnerCancel, notifyPartnerUpdate and notifyReleasedDrivers answer { complete }"
affects: [99-11, 99-17, 99-19]

actuals:
  tokens: 17062
  tasks: 2
  commits: 4

commits: 4
plan_head_before: c4783d5caa7995b81804bf0c814583f3e37d3616
plan_head_after: 3ca5524741901766f2724df6b7f5ee2bc31f2e5b

tech-stack:
  added: []
  patterns:
    - "A notice state per event, stamped only when every step went through; a repeated request replays what is unstamped"
    - "A catch-up rebuilds the original RPC outcome and feeds the same notice functions, so masking and dedupe keys cannot differ"

key-files:
  created:
    - lib/gnet-partner-notice-catchup.ts
    - tests/gnet-partner-notice-catchup.test.ts
    - tests/fleet-release-notify.test.ts
  modified:
    - lib/gnet-partner-notify.ts
    - lib/fleet-release-notify.ts
    - app/api/gnet/farmin/route.ts
    - tests/gnet-partner-notify.test.ts
    - tests/gnet-farmin.test.ts

key-decisions:
  - "A failed read of what a notice needs (driver row, booking for the Trip changed e-mail, removed driver) counts as a failed step, so the event is not stamped"
  - "An unsent notice is sent only when GNet repeats the request within 1 hour; no sweep (as planned)"
  - "A send suppressed by the email log counts as done (as planned); the log records attempts, so a repeat inside 10 minutes of a failed send stamps the event without that e-mail"

patterns-established:
  - "History rows of one partner event are picked by changed_at = event.created_at, passed back as the string that was read"

requirements-completed: [CHG-01, CHG-03]

coverage:
  - id: D1
    description: "A complete notice stamps the event; a refused e-mail, a thrown step or a failed read leaves it unsent; a failed stamp never throws"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-notify.test.ts#the notified_at stamp"
        status: pass
    human_judgment: false
  - id: D2
    description: "A replayed CANCEL sends the driver push, the Trip cancelled e-mail and the office mail that were never sent"
    requirement: "CHG-03"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-notice-catchup.test.ts#the lost CANCEL, end to end with the real notices"
        status: pass
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#a replay is the same success and catches up"
        status: pass
    human_judgment: true
    rationale: "Supabase is a double; the event row and the filters have not run against a database"
  - id: D3
    description: "An unchanged UPDATE sends the change, removed-driver and office notices with the same content as a first answer"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-notice-catchup.test.ts#a rebuilt outcome sends what the first answer would have sent"
        status: pass
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#unchanged catches up, after the answer"
        status: pass
    human_judgment: true
    rationale: "The history is matched by changed_at through PostgREST; only the double has run it (plan 99-11 and the device check prove it)"
  - id: D4
    description: "notifyReleasedDrivers answers whether its Trip removed e-mails went through; the fleet switch-off route is unchanged"
    requirement: "CHG-03"
    verification:
      - kind: unit
        ref: "tests/fleet-release-notify.test.ts"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 16: Catch-up of Lost Partner Notices Summary

**A partner CANCEL or UPDATE whose answer was lost now tells the driver and the office on GNet's retry: every event carries `notified_at`, and a replay or unchanged answer rebuilds and sends what is still unstamped.**

No message, push or e-mail was really sent and no database was used. The proof is unit tests with doubles.

## Performance

- **Duration:** about 6 min of edits and tests (after reading)
- **Started:** 2026-12-22T01:47:03Z
- **Completed:** 2026-12-22T01:53:12Z
- **Tasks:** 2
- **Files modified:** 8 (3 new)

## Accomplishments

- CR-01, notice half: `notifyPartnerCancel` and `notifyPartnerUpdate` stamp `notified_at` after a complete notice.
- The route schedules `notifyPendingPartnerEvents` inside `after()` on `replay` and `unchanged`. The answer to GNet is the same as before.
- The catch-up takes unstamped events of that booking younger than 1 hour, oldest first, at most 5, and calls the same notice functions as a first answer.
- Equality tests: cancelled, refused cancel, updated (with and without a removed driver) and refused update send the same pushes, log keys, e-mails and masked office mail on both paths.

## Task Commits

1. **Task 1 (tracer): lost CANCEL** - `5b8f8d82` (test, RED: 51 failed), `89c7a999` (security)
2. **Task 2: lost UPDATE** - `bd7c8c96` (test, RED: 13 failed), `3ca55247` (security)

Tracer gate: the Task 1 verify was re-run after its commit (343 passed) before Task 2.

## Verification

- `npx vitest run` over gnet-partner-notify, gnet-partner-notice-catchup, fleet-release-notify, admin-fleet-deactivate, admin-fleet, gnet-farmin and gnet-partner-change: 7 files, 522 tests passed.
- `npx tsc --noEmit`: 25 errors, the baseline, all under tests/.
- `npx eslint --quiet` on the four source files: exit 0.

## Declared limits

- **No sweep.** An event stays unsent when GNet received its answer but the work after the answer died, or when GNet never repeats a lost request within the hour. `notified_at` shows it.
- **1-hour window.** An older unsent event is never sent.
- **At-least-once, overlap** (test): the email log checks and then inserts, so a fast retry that overlaps the first request's own `after()` can send a second e-mail. The second push carries the same tag.
- **At-least-once, failing step** (test): each repeat after 10 minutes sends the steps that had worked again, until the event is older than 1 hour.
- **A failed e-mail is not retried by a repeat inside 10 minutes** (test, not named in the plan): `lib/email-log.ts` writes its row before the send. The repeat finds the row, sends nothing, counts the step as done by the planned rule and stamps the event. That e-mail is then lost. See "For the orchestrator".

## Decisions Made

See `key-decisions`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] A failed read counts as a failed step**
- **Found during:** Task 1
- **Issue:** `readDriver` and `readTripDetails` answered null on a database error, and the removed-driver read error left the address list empty. Each looked like "nothing to do", so the event would be stamped although the e-mail never went.
- **Fix:** both helpers now throw after logging the code; `notifyReleasedDrivers` answers not complete when the drivers read fails.
- **Files modified:** lib/gnet-partner-notify.ts, lib/fleet-release-notify.ts
- **Committed in:** `89c7a999`

---

**Total deviations:** 1 auto-fixed (1 missing critical). **Impact on plan:** no message, key or order changed.

## Issues Encountered

Two of my own Task 2 assertions first matched the recipient addresses in the log keys; they now name the partner's addresses. No product code was involved.

## For the orchestrator

- **Decide whether to close the 10-minute limit above.** It needs the email log to forget a send that failed (or to record success), which changes `lib/email-log.ts` behaviour for every caller, so it was not done here. It only matters when a send fails and GNet repeats the request again within 10 minutes.
- **Reassignment edge, not changed:** the plan rebuilds the assignment from the current status of the event's row. An earlier driver's row can stay live after a reassignment, so if the office reassigns between the lost request and its retry, the earlier driver can still get the change notice.
- Migration 116 (`notified_at`) is still a file only. This code needs it applied first (plan 99-11).

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- CR-01 is closed on the TypeScript side (price job 99-14/99-15, notices 99-16). Nothing pushed or deployed.

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-22*

## Self-Check: PASSED

The three new files, this summary and the four task commits were found.
