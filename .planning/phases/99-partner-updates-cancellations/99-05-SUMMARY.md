---
phase: 99-partner-updates-cancellations
plan: 05
subsystem: api
tags: [gnet, farm-in, notifications, email, push, security, tdd]

requires:
  - phase: 99-01
    provides: "public.gnet_apply_cancel (migration 116 file, not applied)"
  - phase: 99-02
    provides: "parseCancelAnswer, CANCEL_REFUSED_TEXT, PARTNER_REFUSAL_REASON_LABELS"
provides:
  - "Farm In CANCEL branch: lookup plus one rpc, the answer follows the database, 503 on anything else"
  - "lib/gnet-partner-notify.ts: notifyPartnerCancel({ bookingId, outcome })"
  - "lib/email.ts: cancelledBy 'partner', sendGnetPartnerChangeAlert (four kinds) and type GnetPartnerChangeAlert"
affects: [99-09, 99-11, 99-12]

actuals:
  tokens: 14749
  tasks: 2
  commits: 4
plan_head_before: 67fbf238e482af619495780a2d40fdd8eb318f7a
plan_head_after: f6db69a0454d9901ff395fda12bfecb972669dc3

tech-stack:
  added: []
  patterns:
    - "Partner notices run only in after() through a dynamic import; each step is wrapped so one failure never stops the others"
    - "Office partner alerts: one clamped line per value, logEmail dedupe per booking and type"

key-files:
  created:
    - lib/gnet-partner-notify.ts
    - tests/gnet-partner-notify.test.ts
  modified:
    - app/api/gnet/farmin/route.ts
    - lib/email.ts
    - tests/gnet-farmin.test.ts
    - tests/status-writers-gate.test.ts

key-decisions:
  - "An accepted cancel tells the driver before the office; an offered, not accepted, driver is named to the office but not told"
  - "A driver whose name cannot be read appears as 'name not available, open the booking', never as 'No driver was assigned'"
  - "Without MANAGER_EMAIL no email_log row is written; the sender only logs that the alert was not sent"

patterns-established:
  - "sendGnetPartnerChangeAlert takes change labels already resolved by the caller (officeFieldLabel)"

requirements-completed: []  # CHG-02 and CHG-03 are shared with later Phase 99 plans and stay open.

coverage:
  - id: D1
    description: "A partner CANCEL is answered from the outcome of gnet_apply_cancel; refused is success:false, unknown or failed is 503"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin partner CANCEL through gnet_apply_cancel"
        status: pass
    human_judgment: true
    rationale: "The RPC is a double here; migration 116 has never been executed (plan 99-11)."
  - id: D2
    description: "The accepted driver of a cancelled trip gets a push and the Trip cancelled email; pending, none and refused get nothing"
    requirement: "CHG-03"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-notify.test.ts#notifyPartnerCancel: the assigned driver"
        status: pass
    human_judgment: true
    rationale: "Push and mail delivery are only proven by a live cancel (plan 99-12)."
  - id: D3
    description: "The office gets an urgent refused mail or a Cancelled by partner mail; the shared alert covers four kinds"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-notify.test.ts#sendGnetPartnerChangeAlert"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-notify.test.ts#notifyPartnerCancel: the office"
        status: pass
    human_judgment: false
  - id: D4
    description: "Nothing is sent to GNet after a partner cancel and the route no longer writes bookings.status"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#source: the CANCEL branch writes nothing itself and the route imports no push or calendar module"
        status: pass
      - kind: unit
        ref: "tests/status-writers-gate.test.ts#only the allowlisted legacy writers write bookings.status directly"
        status: pass
    human_judgment: false
  - id: D5
    description: "The office calendar event of an accepted cancel is removed by the bookings_gcal_sync trigger"
    requirement: "CHG-03"
    verification: []
    human_judgment: true
    rationale: "No TypeScript path removes it; only the trigger definition and the owner's live check (99-12) prove it."

duration: 9min
completed: 2026-12-21
status: complete
---

# Phase 99 Plan 05: Partner CANCEL end to end Summary

**A partner CANCEL is now answered from what `gnet_apply_cancel` did. The accepted driver gets a push and the "Trip cancelled" email, and the office gets either "Cancelled by partner" or an urgent "refused" mail. Proven against doubles only: migration 116 is not applied.**

## Performance

- **Duration:** about 9 min
- **Started:** 2026-12-21T22:51:59Z
- **Completed:** 2026-12-21T23:01:05Z
- **Tasks:** 2 of 2
- **Files:** 2 created, 4 modified

## Accomplishments

- The CANCEL branch is `findBookingForCancel` plus one `rpc('gnet_apply_cancel')`. The direct `bookings.status` write, the "matched no row" branch and the `after()` exchange stamp are gone.
- `notifyPartnerCancel` runs only inside `after()`. Driver messages carry reference, date and time only; logs carry ids and codes only.
- `sendGnetPartnerChangeAlert` already covers `update_refused` and `updated` for plan 99-09.

## Task Commits

1. **Task 1 (tracer): CANCEL through the RPC, driver told** - `f6bd6e1c` (test), `1a6e7a32` (security)
2. **Task 2: office emails** - `d56458e2` (test), `f6db69a0` (security)

## Verification

| Check | Result |
|---|---|
| `npx vitest run tests/gnet-farmin.test.ts tests/gnet-partner-notify.test.ts` | 185/185 pass |
| RED runs (`check tdd-red-evidence`, one per task) | RED_EVIDENCE_OK |
| 93 test files that touch the changed modules | 3431 pass, 7 fail: 6 fail on the base commit too, 1 is a load timeout that passes alone (deferred-items.md) |
| `npx tsc --noEmit` | 25 errors, the baseline; none in the changed files |
| `npx eslint --quiet` on the changed files | clean |
| Full test suite, browser check, live smoke | not run (no UI, no new message keys; the smoke is plan 99-11) |

Tracer gate: the Task 1 verify was re-run after its commit (166/166) before Task 2 started.

## Decisions Made

See `key-decisions` in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Stale allowlist entry in the status-writer gate**
- **Found during:** Task 1
- **Issue:** `tests/status-writers-gate.test.ts` allowed the Farm In route to write `bookings.status` directly and fails when an allowed file no longer does.
- **Fix:** Removed the entry.
- **Files modified:** tests/status-writers-gate.test.ts
- **Committed in:** `1a6e7a32`

**2. [Rule 2 - Missing critical check] An unreadable driver name must not read as "No driver was assigned"**
- **Found during:** Task 2
- **Issue:** A failed `drivers` read would give `driverName: null`, which the office mail prints as no driver, although one was on the trip.
- **Fix:** The fixed text `name not available, open the booking` is passed instead.
- **Files modified:** lib/gnet-partner-notify.ts, tests/gnet-partner-notify.test.ts
- **Committed in:** `d56458e2`, `f6db69a0`

---

**Total deviations:** 2 auto-fixed (1 Rule 2, 1 Rule 3)
**Impact on plan:** No scope change.

## Issues Encountered

Limits that follow from the plan's design and were left as they are:

- A repeated CANCEL answers success as a replay and sends no notice. If the function dies after the database commit and before `after()` finishes, that notice is not sent again.
- The urgent "refused" mail has no retry: the `email_log` row is written before the send, and the answer to GNet is already given.
- The reused "Trip cancelled" driver email labels the pickup time "(Prague)". A partner pickup in another time zone would be labelled wrongly.
- The commits are on `docs/97-context`, as the orchestrator pinned, although the generic worktree rule expects an `agent-*` branch.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **Deploy order:** apply migration 116 before this code reaches production. Without the function every partner CANCEL answers 503 and nothing is cancelled.
- **99-09:** add the UPDATE notice next to `notifyPartnerCancel` (`attempt`, `readDriver`, `readTripUrl`, `alertOffice`, `driverNameForOffice` are reusable), and a second scheduler next to `schedulePartnerCancelNotice` in the route. The `updated` alert needs `changes` with labels, `driverName`, `assignmentRemoved`, `priceCheck` and `pickupMovedInsideHour`.

## Self-Check: PASSED

- FOUND: app/api/gnet/farmin/route.ts, lib/gnet-partner-notify.ts, lib/email.ts, tests/gnet-partner-notify.test.ts
- FOUND commits: f6bd6e1c, 1a6e7a32, d56458e2, f6db69a0

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-21*
