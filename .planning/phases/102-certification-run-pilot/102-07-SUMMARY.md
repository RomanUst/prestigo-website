---
phase: 102-certification-run-pilot
plan: 07
subsystem: documents
tags: [gnet, certification, owner-actions, decisions, questions]

requires:
  - phase: 102-certification-run-pilot (plans 01 to 06)
    provides: the run procedure with RB-01 to RB-22, the record files, 102-READINESS.md with F-01 to F-36, the questions of each summary
provides:
  - "102-OWNER-ACTIONS.md: 23 provisional choices, 14 owner questions with empty answer lines, assumptions, findings, the nine steps, questions 11 to 19 for GNet, what stays open"
  - "The FI-8 record and plan 102-10 aligned with the procedure"
affects: [102-08, 102-09, 102-10, 102-11, 102-12, 102-13]

actuals:
  tokens: 8400
  tasks: 3
  commits: 3
commits: 3
plan_head_before: 5768df71138c6f0b31451ce139bf1d6df520d8d7
plan_head_after: aedd866db7acb44ee7c8bc99c302c9f971edf86e

tech-stack:
  added: []
  patterns: []

key-files:
  created:
    - .planning/phases/102-certification-run-pilot/102-OWNER-ACTIONS.md
  modified:
    - .planning/phases/102-certification-run-pilot/102-10-PLAN.md
    - .planning/phases/102-certification-run-pilot/102-FI8-SECOND-SENDER.md

key-decisions:
  - "Every choice on the owner page is provisional (owner_choices=provisional); no answer line is filled"
  - "Questions for GNet beyond the planned five stand on the page as 16 to 19; 16 and 17 are sent only if a report calls for them"
  - "Questions the plans raised beyond Q-01 to Q-14 are attached under the matching question, so the fourteen numbers and answer lines stay"
  - "The owner page says that where the Phase 98, 99 and 101 pages differ from the run procedure, the procedure wins"
  - "CERT-03 is not marked complete: only GNet's recorded sign-off meets it"

requirements-completed: []

coverage:
  - id: D1
    description: "The owner page with choices, questions, assumptions, findings, steps and GNet questions"
    requirement: "CERT-03"
    verification:
      - kind: other
        ref: "verify commands of Tasks 1 and 2 and a cross-check script: questions 1 to 14 and 11 to 15 word for word, RB and F sets equal to the procedure and the readiness list, fourteen empty answer lines, no forbidden content"
        status: pass
      - kind: unit
        ref: "npx vitest run tests/gnet-certification-procedure.test.ts (15 passed)"
        status: pass
    human_judgment: true
    rationale: "Whether the owner understands the page and agrees with the choices is his to say."
  - id: D2
    description: "The bracket line of the FI-8 record and the read_first of plan 102-10 agree with section S9"
    verification:
      - kind: other
        ref: "frontmatter.validate and verify.plan-structure valid; procedure test passed"
        status: pass
    human_judgment: false

duration: about 6 min
completed: 2026-12-23
status: complete
---

# Phase 102 Plan 07: Owner page Summary

**`102-OWNER-ACTIONS.md` gives the owner, on one page, 23 provisional choices, 14 questions with empty answer lines, the assumptions RB-01 to RB-22, the findings F-01 to F-36, his nine steps in order and questions 11 to 19 for GNet.**

Nothing was run, sent, applied or pushed. No product code and no file of Phases 95 to 101 was changed.

## Performance

- **Duration:** about 6 min (from the last commit of 102-06, 18:35Z, to 18:40Z and the summary)
- **Completed:** 2026-12-23
- **Tasks:** 2 of the plan and the orchestrator's addition
- **Files:** 1 created, 2 modified

## Task Commits

1. **Task 1: choices, questions, assumptions, findings, questions for GNet** - `3b7c96ab` (docs)
2. **Task 2: the owner's steps in order and the open live days** - `a52c6759` (docs)
3. **Orchestrator addition: FI-8 record and plan 102-10** - `aedd866d` (docs)

## Questions for the owner (word for word)

- **Q-01.** Do you start each robot case yourself in GNet's dashboard, and is the place "Integration robot > Certification"? The earlier pages say you do; one note calls the place "GNet Connect > Integration robot".
- **Q-02.** Has GNet answered the request of 2026-12-14 for the second test sender and the pilot? If yes: is the second sender ready, which account number does it use, and how is its scenario started?
  - With it: does the second sender send an account number of its own at all? Without one its reservations cannot be marked as test or removed (finding F-30).
- **Q-03.** Which partner records in Admin > GNet > Partners are the robot's? On 2026-12-22 two records held all GNet reservations (23 and 4); the Phase 100 page calls both the robot's.
- **Q-04.** Which two drivers become test drivers, and which two vehicles in Fleet fit the class the robot books? Answer with the drivers' first names only and the vehicles by make and model - no phone number, no surname, no plate. (Both drivers need a phone you can see during the run; the number itself stays in the admin and is never written here.)
- **Q-05.** How is the evidence hold released after the sign-off (finding F-01): by the assistant on your yes, by you in the database console, or with a small script planned and built first?
  - You may also decide to keep the test reservations; then nothing is released. With your answer, say whether the hold is put back on after the removal: today nothing puts it back and no screen shows it (finding F-31).
- **Q-06.** The pilot: on which platform is the partner (the platform's name only - not the partner company's name, no contact person), on which day, with which driver (first name only) and which vehicle (make and model)? No phone number and nothing about the passenger belongs in this answer. (The price is typed by you on the day and is never written in the repo.)
  - With it: which vehicle type will the pilot partner book, so that it has a mapping before the day? Check days before that the pilot driver is not marked as test driver (finding F-34).
- **Q-07.** If GNet opens the pilot before the second sender is ready: wait, as the decided order says, or run the pilot first?
- **Q-08.** Do you want the optional test calendar for the calendar checks on robot reservations?
- **Q-09.** After the purge, do the CRM, identity and chat records that the old robot bookings created stay as they are (finding F-11)?
- **Q-10.** On which day is the hold on migrations 116, 117, 121, 122 and 123 lifted?
- **Q-11.** Has the ten-question e-mail to GNet been sent? If not, when - and with the five more questions of this page?
  - The procedure relies on its questions 1 and 4 for the update case, the cancel case and the evidence (S6.2, S6.3, S7).
- **Q-12.** Has GNet answered the Phase 98 e-mail of 2026-12-20 (waiting fee code, FI-13)?
- **Q-13.** Is e-mail to support@grdd.net the right way to ask for the sign-off, and who signs at GNet?
  - A role or a first name is enough.
- **Q-14.** If the position check is refused by GNet, do you accept FI-17 as a warning (the provisional choice), or wait for GNet's answer before the robot run?

Also asked, without a number: where the evidence folder is (`evidence_folder=`); which RB numbers he can already confirm (`rb_confirmed=`); a screenshot of the robot's page before the first run (under Q-01).

Answers needed for deploy day: Q-03, Q-04, Q-10. Q-02, Q-06, Q-07 can wait for GNet. Q-05 and Q-09 are needed only after the sign-off.

## Questions for GNet

The ten of the unsent e-mail are in `99-OWNER-ACTIONS.md` section 1. On the Phase 102 page:

11. If our Farm In endpoint answers HTTP 503 during an outage on our side, does GNet retry the request, and does the Integration Robot count it against us?
12. FI-30 "Lost NEW acknowledgement" reads "Needs review" in report 0494892c-43b5-469e-a06a-87c3073e9e72, and the robot's Farm In list has no case for it. How is this check graded, and what should we send you?
13. FI-8: once the second test sender is enabled, how is the account-number scenario started, and which account number will the second sender use, so that we can register it in advance?
14. Where do we hand over the evidence for "Needs review" items: in the dashboard, or by e-mail to this address?
15. LV-1: how is the pilot trip opened - do you name the partner on another platform or do we propose one - and who grades it?
16. FI-18 "Expected outcome": the Integration Robot has no case for a reservation we decline or for a skipped step. How is this check graded for those two, and is anything needed from us? (only if the report leaves it unclear)
17. FI-17 "GPS during the trip" is still a warning in our report. Does this warning block the sign-off of the Farm In direction? (only if the warning stays)
18. What do you mean by the "newly connected partner" scenario: the first reservation from a sender whose account number we have not seen before, or something else? Must it be shown on its own, or does the pilot cover it?
19. How do you give the sign-off of the Farm In direction: as a reply to our e-mail to this address, or another way, and who signs it (a name or a role)?

## Provisional owner choices (word for word: title, choice, alternative)

1. **One run procedure, in Russian, in the repo** (D-02). Choice: one document for you, with every screen label quoted in English as on screen. Alternative: a second language version, or a page kept outside the repo.
2. **One robot run right after deploy day, as the progress check** (D-06). Choice: Phases 97 to 101 are released together, so "a run after each phase" is one run. A run is repeated only after something changed. Alternative: no progress run; run the robot once, later, when the second sender is ready.
3. **You ask for the sign-off by e-mail; the repo keeps one quoted sentence** (D-16, D-17). Choice: you send the request to support@grdd.net after FI-8 and LV-1 are graded. The repo records the date, who signed, the sentence word for word and where the e-mail is kept. The e-mail stays in your mailbox. Alternative: ask another way, or keep a copy of the whole e-mail in the repo.
4. **The pilot partner is never marked as test and the pilot trip is never removed** (D-13). Choice: a real partner, a real driver and vehicle, a real price and real closing charges. Alternative: treat the pilot as a test. It would leave statistics and the office calendar and real drivers would get no notices.
5. **A failed position check leaves FI-17 as a warning, and GNet is asked about it** (D-10). Choice: the run goes on with position sharing off, the record says why, and GNet is asked whether the warning blocks the sign-off. Alternative: wait for GNet's answer before the robot run (question Q-14).
6. **CERT-03 is ticked after the sign-off, not after the removal of the test reservations** (D-18). Choice: GNet's recorded sentence closes the requirement. Alternative: tick it only after the test reservations are removed.
7. **A fifth record file opens the first robot run.** Choice: `102-DEPLOY-GATE.md` holds one line that says the gate is open. Alternative: no such file; the assistant judges from the three hold files.
8. **A test holds the procedure to the code.** Choice: an automatic test fails when the procedure quotes a screen label that is not in the code. Alternative: no test; the document is checked by hand before each run.
9. **The corrected close stays out of the graded case "Full lifecycle"** (F-06). Choice: "Correct close" is not pressed inside the graded case, until GNet answers whether a second CLOSE counts as an update after the end of the trip. Alternative: do it inside the case, as step 5 of section 2 of `98-OWNER-ACTIONS.md` says.
10. **The position check, the Upstash reading and the position switch are step 0 of the robot run** (F-03). Choice: after the gate is open and before any graded case. The check uses an open robot reservation, or else one robot case started only for it, as a preparation case that is not graded. Alternative: skip the check and switch position sharing on untested.
11. **How the evidence hold is released is not chosen for you** (F-01, Q-05). Choice: none. Until you answer Q-05, nothing is released. Recommended: one database change that the assistant prepares, shows you with a plain sentence of what it changes and for which senders, and runs only on your yes. Alternative: you run it yourself; or a small script is planned and built first.
12. **A decline and a skipped step are not tried inside a graded case** (F-10). Choice: they run on separate robot reservations, after the report of the graded run is requested and its id is recorded. Alternative: try them inside a graded case.
13. **The sign-off and the removal are two separate live steps.** Choice: plan 102-12 records the sign-off and closes CERT-03; plan 102-13 removes the test reservations. Alternative: one plan for both.
14. **The extra questions for GNet stand on this page.** Choice: section 7 of this page; the ten-question draft of Phase 99 is not edited. Alternative: write them into that draft, from number 11 on.
15. **The wording of the procedure, of the two e-mail texts and of the record files.** Choice: as written, including the order of the steps inside each section. Alternative: you name what to reword.
16. **The office moves a robot trip to "En Route" when the driver's button is still locked** (F-13). Choice: "On my way" opens only about two hours plus travel time before the pickup, so the procedure has the office set the status "En Route" in the admin. Alternative: wait for a robot reservation with a near pickup.
17. **When no robot reservation is open, the preparation case is "Full lifecycle".** Choice: it is the only case whose robot steps include "en route". Alternative: skip step 0.
18. **If reading the evidence takes more than two minutes, confirm first and read afterwards.** Choice: the robot's step time comes before the evidence. Alternative: read everything first and risk a step that runs out of time.
19. **The driver presses "Accept" only where a notice depends on it.** Choice: in the update case, the cancel case and the pilot. Without "Accept" the driver gets no notice of a change or a cancel. Not asked in "Full lifecycle". Alternative: ask for it in every case.
20. **The evidence is kept outside the repo.** Choice: a folder on your computer, or the work mailbox. The record only names the place. Alternative: another place you name.
21. **A mistake in a sent close of the pilot is corrected and reported.** Choice: use "Correct close" and tell the assistant, although GNet has not said how it counts. Alternative: leave the close as it is and agree the correction with the partner.
22. **The second sender's partner record is added ahead when its account number is known** (F-32). Choice: add it and mark it as test before its first reservation. If the number is not known, mark it right after the first reservation. Alternative: never add it ahead, so that the "new partner" mark and e-mail are seen with this sender.
23. **A real partner marked as test by mistake: stop first, then switch back.** Choice: confirm with the assistant that the record is a real partner, then switch test off, then restore its reservations. Alternative: switch it off at once.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

**1. [Rule 2 - Completeness] Questions and choices beyond the plan's lists**
- **Found during:** Task 1
- **Issue:** the summaries of plans 102-01 to 102-06 raised questions that neither Q-01 to Q-14 nor questions 11 to 15 cover.
- **Fix:** GNet questions 16 to 19 in a second quoted block; owner points as notes under the matching question; an `evidence_folder=` line; choices 15 to 23.
- **Commit:** `3b7c96ab`

**2. [Rule 2 - Safety] One sentence about the procedure's permission rule**
- **Found during:** Task 1
- **Issue:** the rules of the procedure say the assistant may change the database after the owner's yes, which is wider than D-19.
- **Fix:** section 8 of the owner page says this means the migrations and the two writes of Q-05, nothing else. The procedure was not edited.
- **Commit:** `3b7c96ab`

**Total deviations:** 2 auto-fixed. No scope beyond documents.

## Issues Encountered

None.

## For the orchestrator

- The Russian decision list outside the worktree was not touched: copy the questions and choices above into it.
- Procedure, section "Правила", the line about what the assistant may do, is wider than D-19 (deviation 2). Narrowing it there is a one-line change if wanted.
- One option of finding F-36 (a database change by the assistant) is allowed by no live plan; the owner page plans none.
- Plan 102-08 names the fourteen answers and the confirmation; the page also has `evidence_folder=`, `rb_confirmed=` and `extra_gnet_questions=` to fill on the same occasion.

## Verification

- Verify commands of both tasks: passed; 14 empty answer lines, no ticked item.
- Cross-check: RB-01 to RB-22 and F-01 to F-36 equal in the page and its sources; finding titles word for word.
- `npx vitest run tests/gnet-certification-procedure.test.ts`: 15 passed.
- `npx tsc --noEmit`: 25 errors, the baseline.
- `describes-commit` stays `be13efac`.

## Known Stubs

None. The empty answer lines are meant to stay empty until the owner answers (plan 102-08).

## Next Phase Readiness

All documents of the phase are written. 102-08 starts with the owner's answers; no live step can start while the hold on migrations 116, 117, 121, 122 and 123 stands.

## Self-Check: PASSED

- FOUND: .planning/phases/102-certification-run-pilot/102-OWNER-ACTIONS.md
- FOUND: .planning/phases/102-certification-run-pilot/102-10-PLAN.md
- FOUND: .planning/phases/102-certification-run-pilot/102-FI8-SECOND-SENDER.md
- FOUND: 3b7c96ab, a52c6759, aedd866d
