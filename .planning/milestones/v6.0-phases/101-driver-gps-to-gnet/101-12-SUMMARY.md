---
phase: 101-driver-gps-to-gnet
plan: 12
subsystem: infra
tags: [owner, uat, gnet-robot, checkpoint, privacy, docs]

requires:
  - phase: 101-driver-gps-to-gnet (101-01 to 101-10, 101-13, 101-14)
    provides: "provisional owner choices, on-screen sentences, deploy-day checks and the owner's script"
  - phase: 101-driver-gps-to-gnet (101-11)
    provides: "101-11-LIVE-APPLY.md: decision=hold and the deploy order (plan itself still open)"
provides:
  - "101-OWNER-ACTIONS.md: choices, copy, the position check, deploy-day order, phone checks, deferred checks"
  - "Six GNet questions (5 to 10) in the unsent support e-mail of 99-OWNER-ACTIONS.md, FI-17 in its subject"
affects: [101-11, phase-101-verification, phase-102]

actuals:
  tokens: 10700
  tasks: 3
  commits: 3
commits: 3
plan_head_before: f1b3b7279df08337579cb9ad8cc6c08572f20820
plan_head_after: 4212ec228ed0a5159a823e63abef0845f68e0198

tech-stack:
  added: []
  patterns: []

key-files:
  created:
    - .planning/phases/101-driver-gps-to-gnet/101-OWNER-ACTIONS.md
  modified:
    - .planning/phases/99-partner-updates-cancellations/99-OWNER-ACTIONS.md

key-decisions:
  - "Owner checkpoint recorded as owner_choices=provisional and support_email=later: the owner was not asked and nothing is confirmed or sent"
  - "The six GNet questions went into the unsent e-mail draft (gnet_questions=added); no second e-mail"

requirements-completed: []

coverage:
  - id: D1
    description: "One page with 38 provisional choices (alternative, cost, code today), every screen sentence, the owner's command with its verdict lines, deploy-day order, phone checks and deferred checks"
    requirement: "STAT-08"
    verification:
      - kind: other
        ref: "token and forbidden-content checks of plan 101-12 tasks 1 and 3; verdict lines compared with 101-10-SUMMARY.md and screen sentences with the two components"
        status: pass
    human_judgment: true
    rationale: "The checks prove presence and wording. Whether the choices are right and the page is clear is the owner's to say."
  - id: D2
    description: "Six questions added as numbers 5 to 10 to the drafted GNet e-mail, FI-17 in the subject line"
    requirement: "STAT-08"
    verification:
      - kind: other
        ref: "plan 101-12 task 1 verify (saveGPScache, Subject FI-17, gnet_questions=added); git diff of the 99 file: 8 insertions, 2 deletions"
        status: pass
    human_judgment: false
  - id: D3
    description: "The owner confirms or changes the choices and sends the e-mail"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "The owner has not been asked. The choices stay provisional and the e-mail is unsent."

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 12: Owner actions Summary

**The owner has one page for Phase 101: 38 provisional choices, the screen sentences word for word, his one position-check command and the deploy-day order; the unsent GNet e-mail now asks ten questions.**

Documents only. No code, no SQL, no request to GNet. The owner's script was not run.

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-23T00:32:26Z
- **Completed:** 2026-12-23
- **Tasks:** 3
- **Files:** 1 created, 1 modified

## Task Commits

1. **Task 1: owner actions page and e-mail questions** - `b9d09dfb` (docs)
2. **Task 2: owner checkpoint recorded as provisional** - `610c7e77` (docs)
3. **Task 3: checks deferred to deploy day** - `4212ec22` (docs)

## Checkpoint (Task 2)

Not answered by the owner. The task is a `checkpoint:human-action`; the plan's own fallback for an absent owner was
taken on the orchestrator's instruction: `owner_choices=provisional`, `support_email=later`. No change was requested.
Still the owner's: confirm or change the choices and sentences, send the e-mail.

## Verification

- Task 1: every required string present; no price, credential assignment, token or long decimal; 99 e-mail has the save
  call, FI-17 in its subject and `gnet_questions=added`.
- Task 3: the deferred section exists, names plans 101-01 to 101-11, 101-13 and 101-14, and has no ticked item.
- Extra: all 19 quoted script lines of 101-10-SUMMARY.md and all 18 screen sentences read from
  `PositionStatusLine.tsx` and `GnetPositionLine.tsx` are on the page word for word.
- No test suite run: no source file changed.

## Deviations from Plan

**1. [Orchestrator instruction] The checkpoint did not stop the run**
- See "Checkpoint (Task 2)". Nothing is presented as the owner's answer.

**2. [Rule 1 - Accuracy] Two statements are narrower than the plan's or an earlier summary's wording**
- The plan says positions cause a sign-in "at most once per trip". The code pauses a trip for 15 minutes after a
  refused token and each further refusal restarts the pause. The page says: once per trip while GNet keeps refusing and
  positions keep coming.
- See "Issues Encountered" for the `http_401` line.

**3. [Rule 2] Added from the summaries' "Not proven" lists**
- Phone checks 9 and 10 (standing car, long sentence on a narrow screen) and two browser checks (11, 12).

**Total deviations:** 3. No change of scope.

## Issues Encountered

101-14-SUMMARY.md says the booking view can show `http_401` next to a delivery that succeeded. Read from the code, not
run: `driver_position_result` stamps `gps_last_error_at` and `gps_last_delivered_at` with the same `now()`, and
`lib/gnet-position-info.ts` shows an error code only when it is strictly newer than the last delivery (and the line
prints it only in the "none" sentence). So that code is stored and starts the pause, but the office does not see it next
to that delivery. The owner page (item 24) describes what the code does. No code was changed; whether the office should
see it is a choice for the orchestrator or the owner.

## Provisional owner choices

All 38 items of section 2 of 101-OWNER-ACTIONS.md. This plan added no new choice and no new on-screen sentence.

## Known Stubs

None. The blank result lines of the owner page (`position_check=`, `position_switch=`, `upstash_check=`,
`legal_check=`, `fi17_wording=`) are the owner's to fill.

## User Setup Required

The owner page is the list: the GNet e-mail, the Upstash check, the legal check and the FI-17 wording can be done now;
the rest waits for the live apply.

## Next Phase Readiness

- Plan 101-11 stays open (decision=hold). STAT-08 is not marked complete: 101-11 has no summary and nothing has run
  live.
- Phase 102 needs section 10 of the owner page.

## Self-Check: PASSED

- Files present: 101-OWNER-ACTIONS.md, 101-12-SUMMARY.md, 99-OWNER-ACTIONS.md.
- Commits present: b9d09dfb, 610c7e77, 4212ec22.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*
