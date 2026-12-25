---
phase: 100-certification-tooling-evidence
plan: 41
subsystem: ui
tags: [gap-closure, gnet, admin-ui, assignment, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-28: the Test driver rule in AssignDriverDialog and DriverAssignmentSection"
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-09: the refusals test_driver_required and test_driver_not_allowed of the assign route"
provides:
  - "AssignDriverDialog takes driversUnavailable: its own sentence and a disabled select, never the claim that no driver is marked (UWR-07)"
  - "AssignDriverDialog takes onStale: the section reads the drivers again after a refusal by the rule (UIN-05)"
  - "Two sentences in ASSIGN_DRIVER_TEXT: listNotLoadedLine, listNotLoadedOption"
affects: [100-27]

estimate:
  tokens: 70000
  tasks: 2
actuals:
  tokens: 4590
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 077e41a3b9b23317b6f6f3cd775e533c5dabe631
plan_head_after: c4a23b8f530567b708d91ba448c8d97b592c7e9a

tech-stack:
  added: []
  patterns:
    - "An empty list and a list that was never read are passed to a picker as two different states"

key-files:
  created: []
  modified:
    - components/admin/AssignDriverDialog.tsx
    - components/admin/DriverAssignmentSection.tsx
    - lib/gnet-test-flag.ts
    - tests/assign-driver-dialog.test.tsx
    - tests/DriverAssignmentSection.test.tsx
    - tests/gnet-test-flag.test.ts

key-decisions:
  - "The assignment dialog says the drivers could not be loaded for every booking; in Change vehicle the sentence stands under the driver's name (provisional owner copy)"
  - "A re-read of the drivers replaces the list only; a failed re-read keeps the list on screen"
  - "A selected driver who is no longer offered is dropped at render time, so the browser cannot show another driver in his place"

patterns-established: []

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "A failed read of the drivers is shown as such, from the section's fetch to the sentence (UWR-07)"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/DriverAssignmentSection.test.tsx#DriverAssignmentSection - the driver list could not be read"
        status: pass
      - kind: unit
        ref: "tests/assign-driver-dialog.test.tsx#AssignDriverDialog - the driver list could not be read"
        status: pass
    human_judgment: false
  - id: D2
    description: "After test_driver_required or test_driver_not_allowed the dialog works on a fresh list (UIN-05)"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/assign-driver-dialog.test.tsx#AssignDriverDialog - a fresh list after a refusal by the rule"
        status: pass
      - kind: unit
        ref: "tests/DriverAssignmentSection.test.tsx#DriverAssignmentSection - a fresh driver list after a refusal by the rule"
        status: pass
    human_judgment: false
  - id: D3
    description: "The disabled select and its sentence at 375px in a browser"
    requirement: CERT-01
    verification: []
    human_judgment: true
    rationale: "No dev server or browser for executors; deploy-day list of plan 100-27."

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 41: Unread driver list and fresh list after a refusal Summary

**The assignment dialog now says when the drivers could not be loaded instead of claiming that no test driver exists, and it reads the list again after the Test driver rule refuses an assignment (UWR-07, UIN-05).**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T20:06Z (approximate)
- **Completed:** 2026-12-22T20:11Z
- **Tasks:** 2
- **Files modified:** 6

## Accomplishments

- The section passes "loading ended and the list was never read" to the dialog. The select is disabled with `Drivers unavailable`, the sentence is under it and in its description, and neither `No driver is marked Test driver.` nor the link to Drivers is shown.
- With a list that was read nothing changed.
- On `test_driver_required` and `test_driver_not_allowed` the section reads `/api/admin/drivers` again while the dialog stays open with its vehicle choice and error line.
- The rule itself (`assignmentRuleError`), the routes and the background refresh of the assignment were not changed. `tests/admin-live-status.test.tsx` passes.

## Task Commits

1. **Task 1 (tracer): unread list** - `2c166534` (test, 7 cases red), `3d6a4b13` (fix)
2. **Task 2: fresh list after a refusal** - `95d46a88` (test, 6 cases red), `c4a23b8f` (fix)

Tracer gate: the verify of Task 1 is automated only; it was re-run after its commit (164 of 164 with the background-refresh test) before Task 2. The GREEN commits use `fix(100-41):` as the plan says, not `feat`.

## Mount places

- `AssignDriverDialog` is mounted only by `DriverAssignmentSection`, which passes both new props.
- `DriverAssignmentSection` is mounted by `components/admin/BookingDetailPanel.tsx` and `components/admin/DriverPickerDialog.tsx` (the board picker, opened from `useBookingMoves.tsx`). Neither needed a change.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The vocabulary test pins the whole object**
- **Found during:** Task 1
- **Issue:** `tests/gnet-test-flag.test.ts` compares `ASSIGN_DRIVER_TEXT` with `toEqual`; the two new keys would fail it. The file is not in `files_modified`.
- **Fix:** the two keys were added to the expected object.
- **Committed in:** `2c166534`

**2. [Rule 1 - Bug] A dropped driver made the select show another one**
- **Found during:** Task 2 (RED: `expected 'd-boris' to be ''`)
- **Issue:** a controlled select whose value matches no option shows the first enabled option. After a re-read the office would have seen a driver it did not choose.
- **Fix:** the select's value is empty unless the selected driver is offered (the plan asks for the selection to be cleared; this is how it was built).
- **Committed in:** `c4a23b8f`

---

**Total deviations:** 2 auto-fixed. No scope change.

## TDD Gate Compliance

Each task has a `test(100-41)` commit with assertion failures before its `fix(100-41)` commit.

## Verification

- The plan's Task 2 files plus `admin-no-hardcoded-colors`: 8 files, 405 tests passed.
- Importers of the vocabulary module: 5 files, 106 tests passed.
- `npx tsc --noEmit`: 25 errors, the baseline, all under `tests/`. ESLint clean on the three source files.
- `verify` skill before the last source commit: PASS (types, lint, 368 related tests, price and secret check; i18n not in scope; browser skipped). The full suite was not run here.

## Provisional owner choices

- Sentence under the driver select when the list was not read: `Could not load the drivers. Close this window and open the booking again.`
- The one option of the disabled select: `Drivers unavailable`
- On a TEST booking the existing hint `Test booking: only drivers marked Test driver are listed.` stays above the new sentence.
- In Change vehicle the sentence stands under the driver's name (there is no driver select there).

## Declared limits

- Closing only the assignment dialog and opening it again does not read the drivers again: the section reads them when it is mounted. The office has to close the booking view (from the board: the picker too), which is what `open the booking again` asks for.
- The list is read again only after the two rule codes. After the trigger's refusal (`test_driver_rule`) the sentence on screen still asks for a reload.
- A 200 answer without a `data` array is still read as an empty list, as before.

## Check left for a browser

The disabled select and its sentence at 375px, from the booking view and from the board picker (deploy-day list of plan 100-27).

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Threats

T-100-165 and T-100-166 are mitigated as planned. No new surface outside the threat model.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The six changed files, this summary and the four task commits exist.
