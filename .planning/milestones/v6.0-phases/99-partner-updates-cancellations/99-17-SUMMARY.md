---
phase: 99-partner-updates-cancellations
plan: 17
subsystem: admin
tags: [gap-closure, gnet, admin, security]

requires:
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-13: gnet_partner_mark_reviewed(uuid, uuid, uuid[]), reference_calc_state"
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-15: the price job writes the reference figure and its state for the newest run"
provides:
  - "'Reviewed' names the events it confirms (block -> route -> p_event_ids)"
  - "summarizePartnerChanges(rows, context): driver mark tied to the booking's status and driver"
  - "referenceFigureText and priceCheck.state / priceCheck.at"
  - "booking view field 'Partner changes unavailable.' for a null summary"
  - "lib/gnet-booking-info.ts logs step names and codes only"
affects: [99-11, 99-19]

actuals:
  tokens: 12491
  tasks: 3
  commits: 6
plan_head_before: 1a98f175ae057169e5e72e03cf8c8249f5d926c4
plan_head_after: 0a45137a1e4fa856ab937ea41c182ba5c22fab87

tech-stack:
  added: []
  patterns:
    - "A button that confirms rows sends the ids of the rows it was drawn from"
    - "A mark that asks someone to act is derived from whether that person can still act"

key-files:
  created: []
  modified:
    - app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts
    - components/admin/gnet/GnetPartnerChangesBlock.tsx
    - components/admin/BookingDetailPanel.tsx
    - lib/gnet-partner-change.ts
    - lib/gnet-booking-info.ts
    - tests/admin-gnet-partner-review.test.ts
    - tests/gnet-partner-changes-block.test.tsx
    - tests/gnet-partner-change.test.ts
    - tests/gnet-booking-info.test.ts

key-decisions:
  - "'Reviewed' clears only the events that were on screen (owner choice 7, recommended option, provisional)"
  - "'Reviewed' still clears a price check whose figure has not arrived (UWR-05, provisional)"
  - "The route's body limit is 5 KB, because the planned list of 100 ids does not fit in the old 2 KB"

patterns-established:
  - "Loader logs print a step name and the database error code, 'unknown' or 'exception'"

requirements-completed: [CHG-01, CHG-02]

coverage:
  - id: D1
    description: "'Reviewed' posts the ids on screen; the route refuses any other body with 400 or 422 and passes p_event_ids (WR-05, UWR-02)"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partner-review.test.ts#calls the audited RPC once with the session operator id and the listed events, and answers the fresh summary"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-changes-block.test.tsx#keeps on screen an event that arrived after the screen was drawn"
        status: pass
    human_judgment: true
    rationale: "The RPC is a double. The SQL has not run; it runs in plan 99-11."
  - id: D2
    description: "The driver mark shows only while the driver who was told can still press Seen (UWR-01, WR-04)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#driver mark: only while the driver who was told can still press Seen (UWR-01, WR-04)"
        status: pass
      - kind: unit
        ref: "tests/gnet-booking-info.test.ts#passes each booking its own status and driver, and the reference state of its row"
        status: pass
    human_judgment: false
  - id: D3
    description: "The price line says 'being calculated' only for a pending run younger than 10 minutes (UWR-05)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#referenceFigureText (UWR-05)"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-changes-block.test.tsx#words the missing reference figure when the run %s"
        status: pass
    human_judgment: false
  - id: D4
    description: "The booking view says when partner changes could not be read (UWR-04)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-changes-block.test.tsx#says the partner changes could not be read, with no button"
        status: pass
    human_judgment: true
    rationale: "Nothing was rendered in a browser; layout and wording of the field are not seen on screen."
  - id: D5
    description: "The loaders log codes, never database error text (IN-03)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-booking-info.test.ts#returns null when %s and logs the booking id and a code"
        status: pass
    human_judgment: false

duration: 8min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 17: The Office Side of the Review Findings Summary

**"Reviewed" now confirms only the partner events that were on screen, "Driver has not seen the change" shows only while that driver can still press Seen, and the booking view says when partner changes could not be read or a reference figure is not coming.**

Nothing was rendered in a browser and no database was used. The proof is unit and component tests with doubles.

## Performance

- **Duration:** about 8 min
- **Started:** 2026-12-22T01:55:26Z
- **Completed:** 2026-12-22T02:03:04Z
- **Tasks:** 3
- **Files modified:** 9

## Accomplishments

- WR-05 / UWR-02: the block posts `{ eventIds }` (newest first, at most 100). The route keeps the order size, session, id, parse, shape, booking read, RPC, and passes `p_event_ids`. An event that arrived meanwhile stays on screen.
- UWR-01 / WR-04: fixed once in `summarizePartnerChanges`. No mark on a completed, cancelled or no_show booking, without a booking driver, or for an event of another driver.
- UWR-05 (display): `referenceFigureText` gives the figure, "being calculated" (pending and under 10 minutes) or "not available, check the price by hand".
- UWR-04: a `null` summary shows "Partner changes unavailable."; `undefined` and a quiet summary show nothing.
- IN-03 (loaders): every log of `lib/gnet-booking-info.ts` prints a step name and a code.
- UIN-07: scenario tests for the driver mark, literal values in the loader tests, a stateful harness in which the field and the list chip disappear after the press, and the null case.

## Task Commits

1. **Task 1 (tracer): confirm only the listed events** - `0804050a` (test, RED: 18 failed), `f3121628` (security)
2. **Task 2: driver mark, reference state, code-only logs** - `81691f2b` (test, RED: 55 failed), `25ee077e` (security)
3. **Task 3: unread changes and the price line** - `fc183659` (test, RED: 4 failed), `0a45137a` (fix)

Tracer gate: the Task 1 verify was re-run after its commit and passed before Task 2.

## Verification

- `npx vitest run` on the six files of the plan's verification: 417 tests passed.
- Related tests (found by grep): 14 files, 664 tests passed after Task 2; 5 files, 227 tests passed after Task 3.
- `npx tsc --noEmit`: 25 errors, all under `tests/`, the same count as before.
- `npx eslint --quiet` on the changed files: clean.
- The `verify` skill's steps were followed by hand before each source commit (types, lint, related tests, price check). No i18n step (admin is English only), no browser step, no full suite (the orchestrator runs it).

## Provisional owner choices

- **Choice 7, built (recommended option):** "Reviewed" clears only the events that were on screen.
- **UWR-05, second part:** one "Reviewed" press still clears a price check whose figure has not arrived. The figure is then shown nowhere.

## Declared limits

- **Same driver assigned again:** when the same driver gets a new assignment row while the earlier row stays accepted, the mark stays until he presses Seen on the earlier link or the trip ends. Owner option, not built: pass the booking's current assignment id into the summary and compare it with the event's `assignment_id`.
- **Events filter:** `PARTNER_EVENT_FILTER` still loads unseen driver events of finished bookings on every list page. The mark is hidden; the read cost stays. A status condition can remove it later.
- **More than 100 unreviewed events:** one press confirms the newest 100; the rest come back in the answer and take another press.
- **The price line's clock:** the 10 minutes are measured by the browser's clock when the block is drawn; an open screen does not redraw by itself at the boundary.
- **Failed `gnet_bookings` read:** the whole `gnet` object is then missing (not `null` partner changes), so the booking view shows no "Partner changes" field. This was so before and is unchanged.

## Decisions Made

- The summary commit of Task 2 carries `security(99-17)` for the pure summary too: its signature and the loaders had to change together.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The planned list of 100 ids did not fit the route's body limit**
- **Found during:** Task 1
- **Issue:** the route allowed 2 KB. 100 uuids are about 4 KB, so a press with more than about 50 events would have been answered 413.
- **Fix:** the limit is 5 KB; a test posts 100 ids with their length header, and the 413 test moved to 5001 bytes.
- **Files modified:** `app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts`, `tests/admin-gnet-partner-review.test.ts`
- **Committed in:** `f3121628`

**Total deviations:** 1 auto-fixed (1 bug). **Impact:** none on scope.

`tests/gnet-partner-marker.test.tsx` is listed in the plan but needed no change.

## Issues Encountered

None.

## For the orchestrator

- `price_locked` and `reference_superseded` still have no hint text in `lib/outbox-labels.ts` (hand-over from 99-15). Not in this plan's file list.
- A reference run skipped as `booking_closed` or `booking_gone` leaves `reference_calc_state` at `pending` (hand-over from 99-15). The 10-minute bound covers the display.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- The blocker from 99-13 ("do not apply 116 before plan 99-17 is in") is closed: the route calls the three-argument function.
- The loaders now read `gnet_partner_events.driver_id` and `gnet_bookings.reference_calc_state`, both from migration 116, which plan 99-11 applies.
- The list and board chips are plan 99-19.

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-22*

## Self-Check: PASSED

The changed files, this summary and the six task commits were found.
