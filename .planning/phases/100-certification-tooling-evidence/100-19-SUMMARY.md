---
phase: 100-certification-tooling-evidence
plan: 19
subsystem: ui
tags: [gnet, admin-ui, test-flag, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-18: TEST chip in the booking view header, AdminBooking.is_test from plan 100-17"
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-06: lib/gnet-test-flag.ts (isTestBooking, TEST_MARK_TITLE, TEST_SENDER_LABEL)"
provides:
  - "AdminBookingGnet.partner.is_test, read by the GNet info select from gnet_partners (live since migration 104)"
  - "Booking view: Test sender chip (gnet-test-sender-{id}) under the partner's account number"
  - "Booking view: note line (booking-test-note-{id}) as the first element of a test reservation"
  - "Push block field label 'GNet status delivery'"
affects: [100-27, 100-28, 100-29]

estimate:
  tokens: 50000
  tasks: 2
actuals:
  tokens: 1994
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 4357a4195438c2b3f1030c4a2fea6d6e7f2b3e92
plan_head_after: d3aa252333c8c44bca5fbf64a99045f1e26b38c6

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - lib/gnet-booking-info.ts
    - components/admin/gnet/GnetBookingBits.tsx
    - components/admin/BookingDetailPanel.tsx
    - tests/gnet-booking-info.test.ts
    - tests/booking-detail-panel.test.tsx

key-decisions:
  - "The note has a 16px bottom margin, the same spacing as the no-show banner under it"
  - "The Test sender chip follows the partner's flag only; the note follows the booking's flag only"

patterns-established: []

requirements-completed: []

coverage:
  - id: D1
    description: "The GNet info carries the partner's is_test as a boolean; the select gains no column that needs migration 118"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/gnet-booking-info.test.ts#selects the test flag of the partner and nothing that exists only after migration 118"
        status: pass
    human_judgment: false
  - id: D2
    description: "Test sender chip under the account number for a test sender, none otherwise"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#shows the Test sender chip under the account number for a test sender"
        status: pass
    human_judgment: false
  - id: D3
    description: "Note line at the top of the booking view of a test reservation, plain text, no live region"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#shows the test note as the first element of a test booking, above the no-show banner"
        status: pass
    human_judgment: true
    rationale: "The look of the inset line in the light and dark theme and at 375px has not been seen in a browser."
  - id: D4
    description: "Push block field label reads GNet status delivery"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#labels the push block 'GNet status delivery'"
        status: pass
    human_judgment: false

duration: 3min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 19: Test note, Test sender chip and the push block label Summary

**The booking view of a test reservation opens with one line saying what a test booking means, a test partner carries the chip `Test sender` under its account number, and the push block's field is now called `GNet status delivery`.**

## Performance

- **Duration:** about 3 min
- **Started:** 2026-12-22T16:33:09Z
- **Completed:** 2026-12-22T16:35:55Z
- **Tasks:** 2
- **Files modified:** 5

## Accomplishments

- `GNET_INFO_SELECT` reads the partner's `is_test` and nothing else new; a missing or null value maps to `false`.
- `GnetPartnerValue` shows the neutral chip `Test sender` above `New partner`.
- `BookingDetailPanel` shows the note (the chip title's sentence) above the no-show banner when `is_test` is true.
- The field that holds `GnetPushBlock` is labelled `GNet status delivery`; the block is unchanged.

## Task Commits

1. **Task 1 (tracer): partner flag and chip** - `f8b28e05` (test), `4afdbb2e` (fix)
2. **Task 2: note and label** - `0f52da55` (test), `d3aa2523` (fix)

Tracer gate: the Task 1 verify was re-run after its commit (188 of 188 passed) before Task 2.

## Decisions Made

See `key-decisions`.

## Test pins of the old label

No test pinned the old field label `GNet exchange`, and no test file outside the plan's list was touched. The only test strings with those words are `GNet exchange status unavailable.` in `tests/gnet-push-status-block.test.tsx` (a text inside the block, which stays).

A code comment at the top of `components/admin/gnet/GnetPushBlock.tsx` (line 17) still calls it the "GNet exchange" field. The file is outside this plan and was not edited.

## Provisional owner choices

Built as the plan says; the owner has not confirmed them (numbers from "Owner choices awaiting confirmation" in 100-UI-SPEC.md).

1. **UI choice 7:** one line in the booking view says what a test booking means. Alternative: the chip alone.
2. **UI choice 12:** the old field is renamed `GNet status delivery`. Alternative: keep the old label.

## Deviations from Plan

None - plan executed exactly as written.

## TDD Gate Compliance

Each task has a `test(100-19)` commit before its `fix(100-19)` commit (the plan asks for `fix`, not `feat`). Task 1 RED: 6 assertion failures. Task 2 RED: 3 failures on the missing note and label; the two "not test shows no note" cases passed already, as intended.

## Verification

- 27 test files that cover or mention the changed modules, including the colour guard: all pass except the 2 known cancel-dialog cases of `tests/BookingsTable.test.tsx` (not edited).
- `npx tsc --noEmit`: 25 errors, the baseline, all in `tests/`. ESLint on the changed files: clean.
- Not checked (no dev server for executors): the look of the note and the chip in a browser - deploy-day list of plan 100-27.

## Requirements

`CERT-01` is not marked complete: sibling plans that declare it are still open (`requirements.ready-ids` answers 0 of 1).

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Plan 100-28 adds the assignment controls of the same view; neither the dialog nor the mismatch line was built here.
- Before migration 118 no booking carries `is_test`, so the note does not appear. The `Test sender` chip reads a live column and appears only for a partner already flagged.

## Threats

T-100-81 is mitigated: only the partner's `is_test` was added, pinned by a test on the select text. No new surface outside the threat model.

## Self-Check: PASSED

The five files and the four task commits exist.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*
