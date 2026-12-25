---
phase: 100-certification-tooling-evidence
plan: 28
subsystem: ui
tags: [gnet, admin-ui, assignment, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-06: lib/gnet-test-flag.ts (assignmentRuleError, canNotifyDriver, ASSIGN_DRIVER_TEXT, ASSIGNMENT_RULE_MESSAGES)"
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-09: the refusals test_driver_required, test_driver_not_allowed and test_driver_rule of the assign route"
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-10: drivers.is_test in the drivers list and on the driver form"
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-19: the test note of the booking view; AdminBooking.is_test from plan 100-17"
provides:
  - "Assignment dialog: only drivers that fit the Test driver rule are offered, with hint, empty state and link to Drivers"
  - "Assignment section: chip 'Not a test driver' and the sentence (assignment-test-mismatch) on a test booking with a real driver"
  - "AssignDriverDialog and DriverAssignmentSection take bookingIsTest; BookingDetailPanel and DriverPickerDialog pass it"
affects: [100-26, 100-27, 100-29]

estimate:
  tokens: 45000
  tasks: 2
actuals:
  tokens: 4600
  tasks: 2
  commits: 4
commits: 4
plan_head_before: cfe21300581cc9575d79fad61ab41a42279c89a4
plan_head_after: e198dbbf808bf529067c06929926410e8efa73f4

tech-stack:
  added: []
  patterns:
    - "A picker filters with the same pure rule the server enforces and still shows the server's refusal"

key-files:
  created: []
  modified:
    - components/admin/AssignDriverDialog.tsx
    - components/admin/DriverAssignmentSection.tsx
    - components/admin/BookingDetailPanel.tsx
    - components/admin/DriverPickerDialog.tsx
    - tests/assign-driver-dialog.test.tsx
    - tests/DriverAssignmentSection.test.tsx
    - tests/booking-detail-panel.test.tsx

key-decisions:
  - "The mismatch reads the flag from every driver in the loaded list, switched-off ones too, while the dialog still offers active drivers only"
  - "When the only test driver already has the trip, Change driver reads 'No test driver' without the line 'No driver is marked Test driver.', which would be false"
  - "Only an offered driver can be submitted, even if the selected one stops fitting while the dialog is open"

patterns-established: []

requirements-completed: []

coverage:
  - id: D1
    description: "The assignment dialog offers test drivers only for a test booking and none of them otherwise, with hint and empty state (T13)"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/assign-driver-dialog.test.tsx#AssignDriverDialog - the Test driver rule"
        status: pass
    human_judgment: false
  - id: D2
    description: "The three test-driver refusals of the assign route are shown with their sentences"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/assign-driver-dialog.test.tsx#a 422 test_driver_required shows its sentence and re-enables the buttons"
        status: pass
    human_judgment: false
  - id: D3
    description: "Mismatch chip and sentence for a real driver on a test booking only, with no new request (A-06)"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/DriverAssignmentSection.test.tsx#DriverAssignmentSection - test booking (A-06)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The booking view and the board picker hand the booking flag to the section"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#hands the test flag of the booking to the assignment section (A-06)"
        status: pass
      - kind: unit
        ref: "tests/DriverAssignmentSection.test.tsx#the board picker hands the flag of its booking to the section"
        status: pass
    human_judgment: false
  - id: D5
    description: "The look of the dialog with no test driver and of the mismatch line in a browser"
    requirement: CERT-01
    verification: []
    human_judgment: true
    rationale: "No dev server or browser for executors; on the deploy-day list of plan 100-27."

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 28: Test-driver rule in the assignment controls Summary

**The assignment dialog now offers only drivers the server will accept, and a test booking that still has a real driver shows the chip `Not a test driver` with the sentence that he gets no notices.**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-22T16:38:25Z
- **Completed:** 2026-12-22T16:42:17Z
- **Tasks:** 2
- **Files modified:** 7

## Accomplishments

- A test booking lists test drivers only, with the hint under the field. Any other booking lists none of them. A driver row without `is_test` counts as not test.
- With no test driver the select is disabled with `No test driver`, the line and the link `Open Drivers` show, and the primary button stays disabled.
- `test_driver_required`, `test_driver_not_allowed` and `test_driver_rule` are shown with their sentences. The route and the trigger stay the control.
- The assignment section shows the mismatch after the driver's name and under the row. Nothing is blocked; `Change driver` is the way out. No new request is made.

## Task Commits

1. **Task 1 (tracer): dialog filter** - `b1402aaf` (test), `ee887dee` (fix)
2. **Task 2: mismatch line** - `a36e5cf9` (test), `e198dbbf` (fix)

Tracer gate: the Task 1 verify was re-run after its commit (56 of 56 passed) before Task 2.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The two parents of the section had to pass the booking's flag**
- **Found during:** Task 2
- **Issue:** the plan says the section takes the flag from the booking object its parent holds, but `files_modified` lists neither parent. Without the flag the dialog treats every booking as not test, so a test booking would be offered real drivers only and the office could not assign it at all.
- **Fix:** one prop in `BookingDetailPanel.tsx` and in `DriverPickerDialog.tsx` (the board picker, whose booking type gained `is_test?`), with a test for each.
- **Files modified:** components/admin/BookingDetailPanel.tsx, components/admin/DriverPickerDialog.tsx, tests/booking-detail-panel.test.tsx
- **Committed in:** `a36e5cf9` (tests), `e198dbbf`

---

**Total deviations:** 1 auto-fixed (blocking).
**Impact on plan:** needed for the plan's goal; no other scope added.

One case of my own new test was corrected in the Task 2 fix commit: two buttons are named `Change driver` while the dialog is open, so the assertion now picks the one in the section.

## TDD Gate Compliance

Each task has a `test(100-28)` commit before its `fix(100-28)` commit (the plan asks for `fix`, not `feat`). Task 1 RED: 8 assertion failures. Task 2 RED: 7 assertion or missing-element failures; the "shows nothing" cases passed already, as intended.

## Verification

- The plan's four files (`assign-driver-dialog`, `DriverAssignmentSection`, `booking-detail-panel`, `admin-no-hardcoded-colors`): 227 of 227 passed.
- 16 test files that mention the changed components: 683 of 685 passed; the 2 failures are the known cancel-dialog cases of `tests/BookingsTable.test.tsx` (not edited).
- 25 static guard and component test files: 899 of 899 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, all in `tests/`. ESLint clean on the changed files.
- Not checked (no browser): the dialog with no test driver and the mismatch line in the booking view. Deploy-day list of plan 100-27.

## Provisional owner choices

Built as the plan says; the owner has not confirmed them.

- **UI choice 10 (rows 23, 24):** pickers offer only drivers that fit the booking. The alternative was to show all drivers with the unfit ones disabled.
- **A-06:** a real driver left on a TEST reservation is shown in the booking view only, with an amber chip; no board flag.
- **D-09:** the rule is two-sided; the office cannot override it.
- **Wording of `test_driver_rule`:** the UI contract has no sentence; the provisional one from plan 100-09 is shown.
- **Only test driver already assigned:** `Change driver` shows `No test driver` with the hint and without the "none marked" line (no contract text for this case).

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Before migration 118 no booking carries `is_test` and no driver can be marked, so the screens look as before.
- Plan 100-27: check in a browser the dialog of a test booking with and without a test driver, from the booking view and from the board, and the mismatch line.

## Threats

T-100-82 and T-100-83 are mitigated as planned. No new surface outside the threat model.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The seven changed files and the four task commits exist.
