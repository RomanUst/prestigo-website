---
phase: 102-certification-run-pilot
plan: 04
subsystem: documents
tags: [gnet, certification, owner-procedure, partner-update, partner-cancel, evidence, grading]

requires:
  - phase: 102-certification-run-pilot (plan 01)
    provides: the frame of the procedure, its consistency test, the empty run record
  - phase: 102-certification-run-pilot (plan 03)
    provides: S6.1, RB-19 and RB-20
  - phase: 99-partner-updates-cancellations
    provides: partner change and cancel screens, chips and notices
  - phase: 100-certification-tooling-evidence
    provides: the GNet evidence section, the exchange list and its copy control
provides:
  - "Sections S6.2, S6.3, S6.5, S6.6, S7 (S7.1 to S7.3) and S8 (S8.1 to S8.3) of the run procedure"
  - "Assumption RB-21 (what the robot changes in the update case)"
affects: [102-05, 102-06, 102-07, 102-09]

actuals:
  tokens: 14500
  tasks: 3
  commits: 3
commits: 3
plan_head_before: f25b577293b62ff2a11e694269c26d2b12241c89
plan_head_after: 4856ebb4126476e0e945be5f191bd6fb148e6aca

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md

key-decisions:
  - "In the update and cancel cases the driver's Accept IS required: without it he gets no change or cancel notice (S6.1 does not need it)"
  - "A cancelled booking is hidden from the Future list, so S6.3 has the owner choose the period All"
  - "The decline and step-skip checks of the Phase 97 deploy day run on separate robot reservations, after the graded report is requested and its id recorded"
  - "Two pieces of evidence exist only for a moment: the delivery block showing ASSIGNED and the position line while the trip is on the way"

requirements-completed: []

coverage:
  - id: D1
    description: "S6.2 and S6.3 walk the update and cancel cases with FI-19, FI-20, FI-22, FI-23, FI-24"
    requirement: "CERT-03"
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-certification-procedure.test.ts (14 passed)"
        status: pass
    human_judgment: true
    rationale: "The test proves labels, markers and forbidden content. Whether the steps fit the robot's clock is seen only in a run."
  - id: D2
    description: "S6.5 and S6.6 cover FI-27, FI-18, FI-30, CX-1 and CX-3"
    requirement: "CERT-03"
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-certification-procedure.test.ts (14 passed)"
        status: pass
    human_judgment: true
    rationale: "How the robot grades the checks without a case is not known from the repo."
  - id: D3
    description: "S7 lists the evidence of the eleven baseline items; S8 gives the grading steps, the three kinds of an open item, FI-17 and the re-run rule"
    requirement: "CERT-03"
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-certification-procedure.test.ts (14 passed)"
        status: pass
    human_judgment: true
    rationale: "Which form of evidence GNet accepts is its answer to question 4, not yet received."

duration: about 6 min
completed: 2026-12-23
status: complete
---

# Phase 102 Plan 04: Update and cancel cases, the remaining checks, evidence and grading Summary

**The robot part of the run procedure is complete: the update, cancel and unsupported-vehicle cases, the checks without a case, one evidence row for each of the eleven baseline items, and the rules for grading the report.**

CERT-03 is not marked complete: only GNet's recorded sign-off meets it. Nothing was run, sent or pushed.

## Performance

- **Duration:** about 6 min (start recorded 2026-12-23T18:11:09Z)
- **Completed:** 2026-12-23T18:17Z
- **Tasks:** 3
- **Files modified:** 1

## Task Commits

1. **Task 1: the update and cancel cases (S6.2, S6.3)** - `7558d398` (docs)
2. **Task 2: the second rejection case and the checks without a case (S6.5, S6.6)** - `1be76c3c` (docs)
3. **Task 3: evidence and grading (S7, S8)** - `4856ebb4` (docs)

## Accomplishments

- S6.2 and S6.3 say to leave the trip as it is, why, and what each of the list, the booking view, the delivery block, the exchange log and the driver's phone must show.
- S6.6 says plainly that FI-30 has no robot case and no tool of ours, and that the decline and step skip are outside the graded cases.
- S7 names per item the case, the exchange entries to copy and the screen to photograph. S8 gives the order of D-11, FI-17 (D-10) and the re-run rule (D-06).
- Every new quoted label is registered in appendix B and found in its source as shown text.

## Assumptions

Added **RB-21** (what exactly the robot changes in "Pickup update after confirm": time, address or also the vehicle class). S0's list of numbers names it. The next free number is RB-22.

## Findings for plan 102-06 (no F- number given here)

1. **S6.1 does not tell the owner to take the two momentary pictures.** S7.3 says it, but during the run he reads S6.1: the delivery block with ASSIGNED (right after assignment) and the position line "Driver position: arriving." (only on the way) need a line there. S6.1 was not edited by this plan.
2. **The screen's note misleads on position entries.** They replace the coordinates with `[redacted]`, and the exchange list explains that marker as "a value that looked like a credential". S7.2 explains it to the owner; a GNet reviewer could still misread it. No product change (D-01).
3. **The Phase 99 owner page quotes the old list words.** Its section 3 says the list shows "Changed by partner" and "Cancelled by partner"; since 99-19 the list chips read "Partner change" and "Partner cancelled". The procedure follows the screen; the old page is not edited.
4. **The driver's notice depends on the robot's clock.** If the robot sends the update or cancel before the owner has confirmed, assigned and accepted, the driver gets no notice. The robot's timing is unknown (RB-02, RB-03).
5. **An update that changes the vehicle class would release the driver** (Phase 99 D-09). No robot case is known to do it; the procedure does not walk that branch (RB-21).
6. **The run record has no field of its own for an extra, not graded case.** S6.6 puts it into `run_1_cases_run=`.
7. **FI-30 cannot be shown on demand:** nothing of ours repeats a NEW. It needs a question to GNet.

No step of these sections was found without a screen or a tool, except FI-30 (finding 7).

## Questions for plan 102-07 (owner page)

1. For GNet: how is FI-30 graded without a robot case (RB-10)?
2. For GNet: how is FI-18 graded for a declined reservation and a skipped step, if the report leaves it unclear (RB-09)?
3. For GNet: does an FI-17 warning block the sign-off (only if it stays)?
4. For the owner: the e-mail with ten questions is still unsent; S6.2, S6.3 and S7 rely on its questions 1 and 4.
5. For the owner: agree that the decline and step-skip checks are done after the graded report, on separate robot reservations.
6. For the owner: where the evidence folder is (computer or work mailbox).

## Provisional owner choices

- The Russian wording of the six sections and the order of their steps.
- The decline and step-skip checks after the graded report (to keep them out of it).
- Evidence kept in a folder on the owner's computer or in the work mailbox.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Step that would fail] A cancelled booking is not in the Future list**
- **Found during:** Task 1
- **Issue:** the list asks to hide cancelled bookings; they show in Past, All, a search or a past date range.
- **Fix:** S6.3, step 5 has the owner choose "All".
- **Committed in:** `7558d398`

**2. [Rule 1 - Wrong premise] The plan's "if the price-check chip shows" and the chip words**
- **Found during:** Task 1
- **Issue:** the earlier page quotes long list words that the screen no longer shows.
- **Fix:** the list chips are quoted by their short words, the booking view by its long ones.
- **Committed in:** `7558d398`

**3. [Rule 1 - Unreliable proof] Position entries are not one per send**
- **Found during:** Task 3
- **Issue:** the log stores only the first delivery and the first refusal per driver.
- **Fix:** S7.3 says so, and the proof of repeated sends is the count in the position line.
- **Committed in:** `4856ebb4`

Added beyond the plan's list: in S6.2 and S6.3 the driver's "Seen" press, the "Reviewed" press on a cancel, and two FI-18 steps (decline, step skip) as deploy-day checks.

**Total deviations:** 3 auto-fixed. No product code, test, or Phase 95 to 101 file touched.

## Issues Encountered

None.

## Verification

- `npx vitest run tests/gnet-certification-procedure.test.ts`: 14 passed after each task.
- The grep loops of the three tasks: nothing missing. S9 to S14 still carry their not-yet-written lines.
- `npx tsc --noEmit`: 25 errors, the baseline.
- `describes-commit` stays `be13efac` (newest commit touching app, components, lib, scripts, supabase).

## Known Stubs

None that block this plan. S9 to S14 are the work of 102-05 and 102-06.

## Next Phase Readiness

102-05 writes S9 to S13; its assumptions start at RB-22.

## Self-Check: PASSED

- FOUND: docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md
- FOUND: 7558d398
- FOUND: 1be76c3c
- FOUND: 4856ebb4
