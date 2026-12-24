---
phase: 100-certification-tooling-evidence
plan: 18
subsystem: ui
tags: [gnet, admin-ui, dispatch, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-17: GnetTestBadge and AdminBooking.is_test"
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-06: lib/gnet-test-flag.ts (isTestBooking, TEST_MARK, TEST_BOOKING_LABEL)"
provides:
  - "Board card and drag overlay: a TEST row under the reference (board-test-{id}), outside the three-flag budget"
  - "In-app calendar: TEST before the reference, dashed status border, data-test-booking, title and aria-label; day, week and month"
  - "Booking view header: TEST chip (booking-panel-test) beside the heading; BookingSidePanel takes an optional isTest"
affects: [100-19, 100-27]

estimate:
  tokens: 60000
  tasks: 3
actuals:
  tokens: 4668
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 050ed097ec2b9a2ea2103f0a4409b60818596998
plan_head_after: 210e4d76d96c50da3cc76fd1f5dc7a3153d9b58d

tech-stack:
  added: []
  patterns:
    - "calendarMark() in DispatchCalendar gives the block and the month item one source for text, title, label and border"

key-files:
  created:
    - tests/booking-panel-test-mark.test.tsx
  modified:
    - components/admin/dispatch/BoardCard.tsx
    - components/admin/dispatch/DispatchCalendar.tsx
    - components/admin/BookingSidePanel.tsx
    - components/admin/BookingPanelProvider.tsx
    - tests/dispatch-board.test.tsx
    - tests/dispatch-calendar.test.tsx

key-decisions:
  - "A test calendar block gets an aria-label (the contract's month item string); a block that is not test still has none and is named by its own text"
  - "The calendar border stays in the status colour and only turns dashed, as the UI contract says"

patterns-established: []

requirements-completed: []

coverage:
  - id: D1
    description: "TEST on its own row of the board card and drag overlay, never a flag, visible with five flags"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/dispatch-board.test.tsx#DispatchBoard - TEST mark (Phase 100 plan 18) (T8)"
        status: pass
    human_judgment: true
    rationale: "The narrowest board column has not been seen in a browser."
  - id: D2
    description: "Calendar block and month item of a test booking read TEST, have a dashed border, data-test-booking, title and aria-label; others unchanged"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/dispatch-calendar.test.tsx#DispatchCalendar TEST mark (Phase 100 plan 18) (T9)"
        status: pass
    human_judgment: true
    rationale: "Overlapping narrow blocks and how visible the dashed border is need a browser."
  - id: D3
    description: "TEST chip beside the heading of the booking view; panel label and heading text unchanged"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/booking-panel-test-mark.test.tsx (T10)"
        status: pass
    human_judgment: true
    rationale: "Styles are asserted in jsdom only; the header at 375px has not been seen."

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 18: TEST mark on the board, the calendar and the booking header Summary

**A test reservation now says TEST on the dispatch board (its own row under the reference), in the in-app calendar (word plus dashed border) and in the header of the booking view; other reservations look and read as before.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T16:20:02Z
- **Completed:** 2026-12-22T16:25Z
- **Tasks:** 3
- **Files:** 1 created, 6 modified

## Accomplishments

- Board: `board-test-{id}` between the header block and the route line, holding the shared chip; `flagsOf` is untouched, so the mark can never fall into `+N`.
- Calendar: `{HH:MM} TEST {reference}`, `data-test-booking="true"`, `1px dashed var(--status-{family}-border)`; status background and text colour unchanged.
- Booking view: `BookingSidePanel` got an optional `isTest`, passed by the provider from the selected booking; the header's left side is now a flex row with the heading and the chip.

## Task Commits

1. **Task 1 (tracer): board card** - `8b881664` (test), `2dd18271` (fix)
2. **Task 2: calendar** - `d22ae8c4` (test), `5a512cff` (fix)
3. **Task 3: booking view header** - `a9949a2a` (test), `210e4d76` (fix)

Tracer gate: the Task 1 verify was re-run after its commit (132 of 132 passed, with the tour-display file added) before Tasks 2 and 3.

## Decisions Made

- The plan asks for "title and aria-label of the UI contract" on a test block; the contract writes an aria-label only for the month item. A test block therefore carries that same string as its aria-label. One side effect: for a test block that runs past midnight, the accessible name no longer includes "continues" (the visible text still does).
- The border colour is the status family's border, as the UI contract says (S4 point 2); only the line style changes.
- The inner chip of the board row has the test id `board-test-badge-{id}`; `board-test-{id}` is the row the contract names.

## Provisional owner choices

Built as the plan says; the owner has not confirmed them.

1. **UI choice 5:** on the board the mark is its own row under the reference, not one of the flags.
2. **UI choice 6:** in the calendar the mark is the word `TEST` plus a dashed border, not a chip and not a new colour.

## Deviations from Plan

None - plan executed exactly as written.

## TDD Gate Compliance

Each task has a `test(100-18)` commit before its `fix(100-18)` commit (the plan asks for `fix`, not `feat`). Each RED run failed on assertions about the missing mark; the "not test stays unchanged" cases passed already, as intended.

## Verification

- 13 files that cover or mention the changed modules: 489 passed, 2 failed. The two failures are the known cancel-dialog cases of `tests/BookingsTable.test.tsx`; that file was not edited.
- `npx tsc --noEmit`: 25 errors, the baseline, all in `tests/`. ESLint on the changed files: clean.
- Not checked (no dev server for executors): the narrowest board column, overlapping calendar blocks, the header at 375px - deploy-day list of plan 100-27.

## Requirements

`CERT-01` is not marked complete: sibling plans that declare it are still open.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Plan 100-19 can add the note at the top of the booking view and the `Test sender` chip; neither was built here. Nothing on these three surfaces needs migration 118 to render: before it the rows carry no `is_test`, so no mark appears.

## Threats

T-100-79 (mark hidden) is mitigated and tested on all three surfaces (T8, T9, T10). T-100-80: the colour guard passes. No new surface outside the threat model.

## Self-Check: PASSED

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*
