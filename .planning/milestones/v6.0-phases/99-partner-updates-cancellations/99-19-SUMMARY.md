---
phase: 99-partner-updates-cancellations
plan: 19
subsystem: admin
tags: [gap-closure, gnet, admin, ui, security]

requires:
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-06: partner chips; plan 99-07: change history; plan 99-17: partner change summary"
  - phase: 99-partner-updates-cancellations
    provides: "plans 99-13 to 99-18 and 99-20: the provisional choices recorded in the owner's list"
provides:
  - "short wrapping partner chips, time on a second line for the two partner cancel kinds"
  - "BadgeShell wrap prop (default unchanged)"
  - "change history: no badge on the reviewed row, 'Other note', Europe/Prague"
  - "history route: 400 for a non-uuid id, error code only in the log"
  - "99-OWNER-ACTIONS.md: state after the gap plans, choices 10-19, one open gap, apply-day corrections"
affects: [99-11, deploy-day checks]

actuals:
  tokens: 10826
  tasks: 3
  commits: 6
plan_head_before: 1d5b7794bcf8c8d57b75adb23b2ddd2717b537ee
plan_head_after: bfb06e03d7c0052306dff09ad93aa3b1e86fe683
commits: 6

tech-stack:
  added: []
  patterns:
    - "A chip in a narrow column has a short fixed label with length bounds in a test; the long sentence stays in the title"

key-files:
  created: []
  modified:
    - components/admin/StatusBadge.tsx
    - components/admin/gnet/GnetPartnerChangeMarker.tsx
    - lib/gnet-partner-change.ts
    - components/admin/BookingChangeHistory.tsx
    - app/api/admin/bookings/[id]/audit-log/route.ts
    - tests/gnet-partner-marker.test.tsx
    - tests/gnet-partner-change.test.ts
    - tests/gnet-partner-changes-block.test.tsx
    - tests/booking-change-history.test.tsx
    - tests/admin-bookings.test.ts
    - .planning/phases/99-partner-updates-cancellations/99-OWNER-ACTIONS.md

key-decisions:
  - "Partner chips use short wrapping labels in a shrinking wrapper (UWR-06, owner choice 9 narrowed, provisional); the layout is asserted on styles only"
  - "The change history shows no badge on the 'Partner changes reviewed' row and reads note:other as 'Other note' (owner choices 1 and 2, provisional)"

requirements-completed: [CHG-01, CHG-02]

coverage:
  - id: D1
    description: "Partner chips have short labels, may wrap and shrink; the two partner cancel kinds show the Prague time under the chip"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-marker.test.tsx#lets the chip shrink and wrap, so it can never widen the status column or a board card"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#PARTNER_CHANGE_MARKER_SHORT_LABELS (UWR-06)"
        status: pass
    human_judgment: true
    rationale: "Nothing was rendered in a browser; the look at 1280px and on the board is deploy-day check 11"
  - id: D2
    description: "No notification badge on the reviewed row, 'Other note', Prague timestamps"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/booking-change-history.test.tsx#the 'Partner changes reviewed' row has no badge: an office press tells nobody"
        status: pass
      - kind: unit
        ref: "tests/booking-change-history.test.tsx#UIN-01: the history prints Prague time"
        status: pass
    human_judgment: false
  - id: D3
    description: "The history route answers 400 to a non-uuid after the session check and logs the database error code only"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/admin-bookings.test.ts#GET /api/admin/bookings/[id]/audit-log"
        status: pass
    human_judgment: false
  - id: D4
    description: "The owner's list says what the gap plans built, what is open and what the live apply must correct"
    verification: []
    human_judgment: true
    rationale: "Prose for the owner; only its section headings and counts were checked by command"

duration: 6min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 19: Office List, History and Owner's List Summary

**Partner chips now carry short labels that wrap inside a narrow column, the change history reads in Prague time without a badge on the "Reviewed" row, its route checks the booking id, and the owner's list matches what the gap plans built.**

**The chip layout was not seen in a browser.** It is asserted on rendered styles and label lengths only and stays on the deploy-day list (check 11). No database was used.

## Performance

- **Duration:** about 6 min of edits and tests (after reading)
- **Started:** 2026-12-22T02:04:57Z
- **Completed:** 2026-12-22T02:10:12Z
- **Tasks:** 3
- **Files modified:** 11

## Accomplishments

- UWR-06: six short chip labels (20 characters at most, no word over 9), wrapping allowed on these chips only, wrapper with min-width 0 and max-width 100%. The long sentence and the Prague time stay in the title.
- D-05, D-17: the refused partner cancel and the partner cancel show their time on a second muted line.
- UIN-06 b: the chip formats time with `formatPushTime`; its own formatter is gone.
- UIN-01 and owner choices 1 and 2 in the change history.
- IN-03 (history route): uuid check with 400 before any read; the log carries the error code.
- `99-OWNER-ACTIONS.md`: choices 1-3 and 5-9 updated, choices 10-19 added, check 11 reworded, checks 14-16 added, "Apply-day corrections", and the lost-e-mail gap marked "open, fix in progress".

## Task Commits

1. **Task 1 (tracer): partner chips** - `1bb606e9` (test, RED: 12 failed), `b8f277b2` (fix)
2. **Task 2: change history and its route** - `8fee9538` (test, RED: 9 failed), `3fce6164` (fix), `fe596b57` (security)
3. **Task 3: owner's list** - `bfb06e03` (docs)

Tracer gate: the Task 1 verify passed on the final code before Task 2.

## Verification

- `npx vitest run` on 13 files (the plan's five plus the push marker, changes block, notes block, reservation display, partner notify, notice catch-up, booking panel and payment panel tests): 851 tests passed.
- `npx tsc --noEmit`: 25 errors, the baseline, all under `tests/`.
- `npx eslint --quiet` on the changed source and test files: exit 0.
- No full suite (the orchestrator runs it), no browser.

## Provisional owner choices

The owner reviews these later.

- **Choice 1 (built):** no "Notified / Not notified" badge on the "Partner changes reviewed" row.
- **Choice 2 (built):** "Other note" in the history and the Partner changes block. The office change e-mail uses the same label function, so it says "Other note" too. The notes block of a booking is unchanged.
- **Choice 9 (built):** short chip labels now, the browser check stays.

## Decisions Made

None beyond the plan. See `key-decisions`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] One more test listed chips by the test-id prefix**
- **Found during:** Task 1
- **Issue:** the plan's time line has the test id `gnet-partner-marker-time-...`, which `tests/gnet-partner-changes-block.test.tsx` (not in the plan's file list) would count as a chip.
- **Fix:** its helper, and the one in the marker test, skip `-time-` ids.
- **Committed in:** `1bb606e9`

**Total deviations:** 1 auto-fixed (1 blocking). **Impact:** test helpers only.

Small notes: the history test's placeholder booking id got a real v4 shape (the new uuid check is strict), and one older assertion in `tests/gnet-partner-change.test.ts` that equated `note:other` with the notes-block caption was changed with the label.

## Issues Encountered

None.

## Known Stubs

None.

## For the orchestrator

- **Open, to fix next:** the e-mail log writes its row before the send (99-16). It is recorded in the owner's list as "open, fix in progress"; update that section when the fix is in.
- **Apply-day hint not in the owner's list** (the plan fixed that note at three points): from 99-20, smoke step `refused_no_calendar_call` can fail if another session's call leaves `net.http_request_queue` between its two counts; run the smoke again.
- Checks 14-16 are in the table of section 5; the "Deferred to deploy day" checklist was left as it was.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- This was the last gap plan of wave 6. Plan 99-11 (live apply) stays open by owner decision.

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-22*

## Self-Check: PASSED

The changed files and the six task commits were found.
