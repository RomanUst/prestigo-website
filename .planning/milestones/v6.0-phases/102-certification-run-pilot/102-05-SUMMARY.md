---
phase: 102-certification-run-pilot
plan: 05
subsystem: documents
tags: [gnet, certification, owner-procedure, second-sender, pilot, sign-off, purge]

requires:
  - phase: 102-certification-run-pilot (plans 01, 02, 04)
    provides: the frame of the procedure and its test, the record templates, S0 to S8 and RB-01 to RB-21
  - phase: 95-reliable-intake-partner-mapping
    provides: partner records, the new-partner mark and e-mail
  - phase: 100-certification-tooling-evidence
    provides: test sender switch, evidence hold, scripts/gnet-test-purge.sh
provides:
  - "Sections S9 to S13 of the procedure: second test sender (FI-8), newly connected partner, pilot trip (LV-1), sign-off, removal of the test reservations"
  - "Assumption RB-22 (the sign-off comes as a reply to our e-mail)"
affects: [102-06, 102-07, 102-10, 102-11, 102-12, 102-13]

actuals:
  tokens: 8458
  tasks: 3
  commits: 3
commits: 3
plan_head_before: 80854412fa0233561437a8c4d97bc0548813c4e2
plan_head_after: 9f4b1a6859fe360a68332426709c61088ede36bf

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md

key-decisions:
  - "The proof for FI-8 is a row of the second sender whose account number differs from every robot row: the robot already has two partner records, so 'two test-sender rows' proves nothing"
  - "A purge of more than 500 removable reservations is blocked as a whole (migration 122); the procedure says to stop, not to run it again"
  - "S13 names the fourth choice of plan 102-13 (keep the test reservations) beside the three ways of Q-05"
  - "The pilot is asked for sign-off only with fi8_grade=Pass and lv1_grade=Pass, as plan 102-12 requires"

requirements-completed: []

coverage:
  - id: D1
    description: "S9 and S10: the second sender in both variants of D-12 with FI-8, and the newly connected partner as our reading"
    requirement: "CERT-03"
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-certification-procedure.test.ts (14 passed)"
        status: pass
    human_judgment: true
    rationale: "The test proves labels, markers and forbidden content. How GNet's second sender behaves is not known from the repo (RB-12, RB-17)."
  - id: D2
    description: "S11: the pilot trip from arrival to CLOSE with LV-1 and what GNet must see at each status"
    requirement: "CERT-03"
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-certification-procedure.test.ts (14 passed)"
        status: pass
    human_judgment: true
    rationale: "A real trip with a real partner; GNet's grade and its pilot process are unknown (RB-14)."
  - id: D3
    description: "S12 and S13: the sign-off request and the guarded removal of the test reservations"
    requirement: "CERT-03"
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-certification-procedure.test.ts (14 passed)"
        status: pass
    human_judgment: true
    rationale: "The delete is one-way on production and was not run; the script's lines were read from its source."

duration: about 7 min
completed: 2026-12-23
status: complete
---

# Phase 102 Plan 05: Second sender, pilot trip, sign-off and purge Summary

**The run procedure now goes to the end of the certification: the second test sender and FI-8, the newly connected partner, the real pilot trip and LV-1, GNet's sign-off, and the removal of the test reservations behind the pilot-partner check.**

CERT-03 is not marked complete: only GNet's recorded sign-off meets it. No script was run, nothing was sent or pushed.

## Performance

- **Duration:** about 7 min (start recorded 2026-12-23T18:19:07Z)
- **Completed:** 2026-12-23T18:25Z
- **Tasks:** 3
- **Files modified:** 1

## Task Commits

1. **Task 1: second test sender and newly connected partner (S9, S10)** - `e767099e` (docs)
2. **Task 2: the pilot trip (S11)** - `37fc958b` (docs)
3. **Task 3: sign-off and removal (S12, S13)** - `9f4b1a68` (docs)

## Accomplishments

- S9 has both variants of D-12, the two-row check and the FI-8 report step; S10 states that the definition is our reading (RB-17).
- S11 opens with the rule that the pilot partner is never marked as test and the trip is never removed; every status has its "what GNet must see" line; no figure, name or phone number.
- S12 has the owner send the e-mail himself and report one sentence word for word.
- S13 puts the sign-off first, then the hold (open question Q-05, three ways, the first recommended and provisional, nothing released until answered), the pilot record check, the listing, the delete and the listing again. It makes plain that the pilot partner and real partners are never released, that the hold goes back when anything real or blocked is listed, and that the purge also removes the exchange log of those trips.

## Assumptions

Added **RB-22** (GNet signs off by replying to our e-mail; who signs). S0's list names it. The next free number is RB-23.

## Findings for plan 102-06 (no F- number given here; F-01 is used by S13 as planned)

1. **The 500 limit is all or nothing.** `gnet_test_purge_scan` (migration 122) answers `blocked / too_many` above 500; a second run does not help. Plan 102-13, Task 2, step 6 ("repeats steps 3 to 5") is wrong and no script or screen splits the set. Today there are far fewer reservations.
2. **"Two test-sender rows" is already true before the second sender.** The robot has two partner records. Plan 102-10, Task 1, step 4 and `two_records_seen=` should mean: the second sender's row differs from every robot row.
3. **A sender without an account number cannot be a test sender.** Its reservations land on the service record; they cannot be marked, and the purge does not list them.
4. **The hold stays off after the purge.** Nothing puts it back and no screen shows it, so later reservations of the released test senders are removable at once.
5. **A partner added ahead gives no "New partner" mark and no e-mail.** "Newly connected partner" is then seen only with the pilot partner, and not at all if that partner's record already exists.
6. **No field of our admin shows GNet's reservation number** (only the raw exchange body holds it). The procedure has the owner take the value of the column "Transaction ID" for the pilot record; plan 102-13 looks under both ids.
7. **The pilot driver may be marked Test driver** from the robot set-up. The switch cannot be turned off while he holds a live TEST reservation (for example an unfinished preparation case).
8. **The office has no screen that shows the position switch before the trip.** The driver sees it in the "On my way" dialog.

## Questions for plan 102-07 (owner page)

1. With Q-02: ask GNet whether the second sender sends its own account number.
2. For the owner: should the hold of the test senders be put back on after the purge (finding 4)?
3. With Q-06: which vehicle type the pilot partner will book, so that the mapping is there before the day.
4. Q-13 is also the way to confirm RB-22.

## Provisional owner choices

- The Russian wording of S9 to S13.
- The pilot driver presses "Accept", so that change and cancel notices reach him.
- A mistake in a sent CLOSE of the pilot is corrected with "Correct close" and reported (RB-19 is unknown for the pilot too).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Wrong instruction] "At most 500, run it again"**
- **Found during:** Task 3
- **Issue:** the database blocks the whole run above 500; nothing is removed in parts.
- **Fix:** S13 says so and tells the owner to stop.
- **Committed in:** `9f4b1a68`

**2. [Rule 1 - Check that proves nothing] "Two rows of test senders"**
- **Found during:** Task 1
- **Issue:** see finding 2.
- **Fix:** S9, step 4 compares the account number with every robot row.
- **Committed in:** `e767099e`

**3. [Rule 2 - Missing critical steps]**
- A second sender without an account number (S9, step 3); a pilot driver marked Test driver, the waiting rate and the vehicle mapping before the pilot day (S11); a blocked listing that does not end with the listing line, evidence to be copied before the delete, and the hold staying off (S13).
- **Committed in:** `e767099e`, `37fc958b`, `9f4b1a68`

**Total deviations:** 3 auto-fixed. No product code, test, Phase 95 to 101 file or live plan was edited.

## Issues Encountered

None.

## Verification

- `npx vitest run tests/gnet-certification-procedure.test.ts`: 14 passed after each task.
- The grep loops of the three tasks: nothing missing; only S14 still carries its not-yet-written line.
- Each new label was read in its source file as shown or printed text.
- `npx tsc --noEmit`: 25 errors, the baseline.
- `describes-commit` stays `be13efac` (newest commit touching app, components, lib, scripts, supabase).

## Known Stubs

None that block this plan. S14 is the work of 102-06. S13 names `102-READINESS.md` (102-06) and `102-OWNER-ACTIONS.md` (102-07), which do not exist yet; S13 also points to S14 for a partner marked as test by mistake, so 102-06 must write that case there.

## Next Phase Readiness

102-06 writes S14 and `102-READINESS.md`: F-01 must be the evidence hold release (S13 cites it), and S14 must cover a real partner switched to test by mistake.

## Self-Check: PASSED

- FOUND: docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md
- FOUND: e767099e
- FOUND: 37fc958b
- FOUND: 9f4b1a68
