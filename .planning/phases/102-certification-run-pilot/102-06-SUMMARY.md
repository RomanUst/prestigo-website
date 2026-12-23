---
phase: 102-certification-run-pilot
plan: 06
subsystem: documents
tags: [gnet, certification, owner-procedure, readiness, findings, vitest]

requires:
  - phase: 102-certification-run-pilot (plans 01 to 05)
    provides: the procedure S0 to S13, its test, the record files, the findings of each summary
provides:
  - "Section S14 and a table of contents; the run procedure is complete"
  - "A test case that fails when any section of the procedure is unwritten"
  - "102-READINESS.md: what exists and what is open for every part, and findings F-01 to F-36"
affects: [102-07, 102-08, 102-09, 102-10, 102-11, 102-12, 102-13]

actuals:
  tokens: 13500
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 0d9defc16d58e0146c1055b675809bb7ce29688f
plan_head_after: 54ecfd735b2e03724212dc796536c4b9595e8e95

tech-stack:
  added: []
  patterns: []

key-files:
  created:
    - .planning/phases/102-certification-run-pilot/102-READINESS.md
  modified:
    - docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md
    - tests/gnet-certification-procedure.test.ts
    - .planning/phases/102-certification-run-pilot/102-10-PLAN.md
    - .planning/phases/102-certification-run-pilot/102-13-PLAN.md

key-decisions:
  - "S14 makes a wrongly marked real partner a three-step case: stop and confirm the record, switch off, restore; this agrees with S11 and S13"
  - "Findings are F-01 to F-36; F-36 (a restore can be blocked by an assigned test driver) was found while writing S14"
  - "CERT-03 is not marked complete: only GNet's recorded sign-off meets it"

requirements-completed: []

coverage:
  - id: D1
    description: "S14, the table of contents and the case 'no unwritten section'; every robot check has its marker"
    requirement: "CERT-03"
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-certification-procedure.test.ts (15 passed; the new case failed before S14)"
        status: pass
    human_judgment: true
    rationale: "Whether the owner can follow S14 under stress on the live admin is not provable by a test."
  - id: D2
    description: "Readiness list by part of the procedure, S3 to S14, with the state of 2026-12-23"
    requirement: "CERT-03"
    verification:
      - kind: other
        ref: "grep loop of the plan's Task 2 verify: nothing missing, no ticked item"
        status: pass
    human_judgment: true
    rationale: "The grep proves that the parts and tools are named, not that each open item is complete."
  - id: D3
    description: "Findings F-01 to F-36 in the fixed form, nothing built for any"
    requirement: "CERT-03"
    verification:
      - kind: other
        ref: "Task 3 verifies: 36 entries, 36 'Built in this phase: no', every number in the table, no amount, token or phone-looking number"
        status: pass
    human_judgment: true
    rationale: "Recommendations are provisional; the owner decides."
  - id: D4
    description: "Two corrections in the procedure and two in the live plans 102-10 and 102-13"
    verification:
      - kind: other
        ref: "procedure test passed after each; frontmatter.validate and verify.plan-structure valid for both plans"
        status: pass
    human_judgment: false

duration: about 8 min
completed: 2026-12-23
status: complete
---

# Phase 102 Plan 06: Finished procedure and readiness list Summary

**The run procedure is complete from S0 to S14 with a table of contents and a test that keeps every section written, and `102-READINESS.md` says part by part what stands between 2026-12-23 and the first robot run, with 36 findings for the owner.**

Nothing was run, sent, applied or pushed. No product code was changed.

## Performance

- **Duration:** about 8 min (2026-12-23T18:27:14Z to 18:35Z)
- **Tasks:** 3, plus two corrections and the orchestrator's addition
- **Files:** 1 created, 4 modified

## Task Commits

1. **Task 1: S14, table of contents, final test case** - `479ac9c4` (test)
2. **Correction: step 0 no longer asks the driver to press "Accept"** - `12612d40` (docs)
3. **Correction: S6.1 reminds of the two pictures** - `380a5509` (docs)
4. **Task 2: the readiness list** - `8a1fa53f` (docs)
5. **Task 3: findings F-01 to F-36** - `d10a60ab` (docs)
6. **Orchestrator addition: live plans 102-10 and 102-13** - `54ecfd73` (docs)

## Numbers for plan 102-07

**Assumptions:** RB-01 to RB-22. No number was added by this plan.

**Findings (102-READINESS.md):**

| No. | Title | Part |
|---|---|---|
| F-01 | Nothing releases a sender's evidence hold (open question Q-05) | S13 |
| F-02 | FI-30 has no robot case and no tool | S6.6, S7 |
| F-03 | The position check cannot be part of deploy day | S4 |
| F-04 | FI-16 needs a second test driver and vehicle | S4, S6.1 |
| F-05 | The robot's step time may not fit FI-17 | S6.1 |
| F-06 | The corrected close stays out of the graded case; the procedure wins over the Phase 98 page | S6.1 |
| F-07 | Evidence is copied by hand | S7 |
| F-08 | Five questions for GNet are not in the unsent e-mail | S6.6, S7, S9, S11 |
| F-09 | The robot's partner records are not named | S4, S9, S13 |
| F-10 | Decline and step skip have no robot case | S6.6 |
| F-11 | The purge leaves CRM, identity and chat records | S13 |
| F-12 | Check lists of Phases 95 to 98 are open too | S3 |
| F-13 | "On my way" is locked far ahead of the pickup | S4, S6.1 |
| F-14 | The robot's own controls are unknown | S5 |
| F-15 | The folder for the scripts cannot be named | S3, S4, S13 |
| F-16 | No screen lists open robot reservations | S4 |
| F-17 | The bookings list can hide the booking looked for | S6.3 to S6.5 |
| F-18 | The "en route" window is crowded | S6.1 |
| F-19 | No screen shows FI-14 | S6.1 |
| F-20 | No delivery-block line for a driver or vehicle update | S6.1, S7 |
| F-21 | A status cannot be moved back | S6.1, S11 |
| F-22 | Waiting minutes must be typed in a robot run | S6.1, S11 |
| F-23 | Position entries of the exchange log can be misread | S7 |
| F-24 | The Phase 99 page quotes old list words | S6.2, S6.3 |
| F-25 | The driver's notice depends on the robot's clock | S6.2, S6.3 |
| F-26 | A vehicle-class change releases the driver | S6.2, S11 |
| F-27 | No record field for an ungraded case | S6.6 |
| F-28 | The purge limit of 500 is all or nothing | S13 |
| F-29 | "Two test sender rows" proves nothing for FI-8 | S9 |
| F-30 | A sender without an account number cannot be marked test | S9, S13 |
| F-31 | The hold stays off after the purge | S13 |
| F-32 | A partner added ahead gets no "New partner" mark | S9, S10 |
| F-33 | No admin field shows GNet's reservation number | S11, S13 |
| F-34 | The pilot driver may still be a test driver | S11 |
| F-35 | The office cannot see the position switch before a trip | S4, S11 |
| F-36 | Restoring a wrongly marked partner can be blocked (cited by S14 case 10) | S14 |

**Questions for GNet beyond the ten of the unsent e-mail**
- The five of F-08: HTTP 503; grading of FI-30; how FI-8 is started and the second sender's account number; where evidence is handed over; how the pilot is opened and graded.
- How FI-18 is graded for a decline or a skipped step, if the report leaves it unclear.
- Whether an FI-17 warning blocks the sign-off (only if it stays).
- Who signs, and whether the sign-off arrives as a reply to our e-mail (RB-22, Q-13).
- What GNet means by "newly connected partner" (RB-17).

**Questions for the owner**
- Q-05: which way releases the evidence hold (no default); with it, should the hold be put back after the purge (F-31).
- Q-03: which partner records are the robot's (F-09). Q-06: which vehicle type the pilot partner books. Q-07: pilot before FI-8. Q-09: clean-up of CRM, identity and chat records (F-11).
- Name the second test driver and vehicle (F-04) and the pilot driver (F-34).
- Agree that the decline and step-skip checks run after the graded report, on separate robot reservations.
- Where the evidence folder is. A screenshot of the robot's page before the first run (F-14).
- The e-mail with ten questions is still unsent; S6.2, S6.3 and S7 rely on its questions 1 and 4.

The procedure already cites Q-05, Q-07, Q-09 and Q-13 by number: the owner page must keep those numbers.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

**1. [Rule 2 - Safety] A wrongly marked partner: stop before switching**
- **Found during:** Task 1
- **Issue:** the plan's first move was "switch it off", while S11 tells the owner not to switch anything himself.
- **Fix:** S14 case 8 stops and confirms the record first; cases 9 and 10 switch off and restore.
- **Commit:** `479ac9c4`

**2. [Rule 2 - Missing case] A restore that cannot finish**
- **Found during:** Task 1
- **Issue:** migration 121 refuses the restore while a test driver is assigned, and the admin cannot remove an assignment from a TEST booking.
- **Fix:** S14 case 10 says to stop and call the assistant; recorded as F-36. Nothing built.
- **Commits:** `479ac9c4`, `d10a60ab`

**3. One more sentence in 102-10** - the Task 1 `<verification>` sentence carried the old meaning of "two rows" and was corrected with step 4 (`54ecfd73`).

S14 also covers the admin's sign-in messages, not named in the plan. The test's section finder was already tied to heading lines; it was not changed. Task 1 has one commit for RED and GREEN, as the plan asks one commit per task.

**Total deviations:** 2 auto-fixed, 1 small scope note.

## Issues Encountered

None.

## Left for the orchestrator (not edited)

- `102-FI8-SECOND-SENDER.md`, the bracket line above `two_records_seen=`, still reads "two partner rows with two account numbers: what the owner saw". Plan 102-10 step 4 now defines what is meant.
- `102-10-PLAN.md` Task 2 `read_first` names "section S9, steps (d) and (e)"; S9 has numbered steps 1 to 6.

## Verification

- `npx vitest run tests/gnet-certification-procedure.test.ts`: 15 passed.
- Grep loops of the three tasks: nothing missing; no unwritten section.
- `npx tsc --noEmit`: 25 errors, the baseline; none in the test of this phase. `npx eslint --quiet` on the test: no error.
- `describes-commit` stays `be13efac` (newest commit touching app, components, lib, scripts, supabase).

## Known Stubs

None. The record files stay empty until their live days.

## Next Phase Readiness

102-07 writes the owner page from the numbers and questions above.

## Self-Check: PASSED

- FOUND: docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md
- FOUND: tests/gnet-certification-procedure.test.ts
- FOUND: .planning/phases/102-certification-run-pilot/102-READINESS.md
- FOUND: 479ac9c4, 12612d40, 380a5509, 8a1fa53f, d10a60ab, 54ecfd73
