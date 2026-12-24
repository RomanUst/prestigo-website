---
phase: 101-driver-gps-to-gnet
plan: 23
subsystem: docs
tags: [owner, documents, driver-position, gap-closure]

requires:
  - phase: 101-driver-gps-to-gnet (plan 12)
    provides: the owner page 101-OWNER-ACTIONS.md
  - phase: 101-driver-gps-to-gnet (plans 15 to 22)
    provides: the code and the migration as they are after the code review
provides:
  - "The owner page describes the code after the review fixes: nine items corrected, items 39 to 49, section 2E, new checks"
  - "The hold file and apply plan 101-11 count ten gps_ columns and 37 smoke steps"
affects: [101-11, 101-12, phase-102]

actuals:
  tokens: 6700
  tasks: 3
  commits: 3
commits: 3
plan_head_before: f07e092f13dc0317dce9408c219cb06c29d64438
plan_head_after: 49a2afa8345838200e5c95f30b35bc661ce41668

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - .planning/phases/101-driver-gps-to-gnet/101-OWNER-ACTIONS.md
    - .planning/phases/101-driver-gps-to-gnet/101-11-LIVE-APPLY.md
    - .planning/phases/101-driver-gps-to-gnet/101-11-PLAN.md

key-decisions:
  - "Owner page: the deploy-day check of the position address is 200, not 408 or 413; nothing about 411"
  - "One new owner question (item 39): a sentence of its own about Precise Location; provisionally none"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "Owner page: corrected items, items 39 to 49, section 2E, the new sentence and the redirect code"
    requirement: "STAT-08"
    verification:
      - kind: other
        ref: "grep checks of Task 1 of 101-23-PLAN.md"
        status: pass
    human_judgment: true
    rationale: "The greps show that the words are there. Whether the page reads right to the owner is for the owner."
  - id: D2
    description: "Owner page: script bullets, deploy-day check, phone checks 13 to 19, six new deferred items, nothing ticked"
    requirement: "STAT-08"
    verification:
      - kind: other
        ref: "grep checks of Task 2 of 101-23-PLAN.md, the 411 grep replaced by 'answered 200, not 408 or 413'"
        status: pass
    human_judgment: true
    rationale: "No check on the page has been run by anyone."
  - id: D3
    description: "Apply plan and hold file: ten columns, 37 steps, still NOT APPLIED with decision=hold"
    requirement: "STAT-08"
    verification:
      - kind: other
        ref: "grep checks of Task 3 of 101-23-PLAN.md"
        status: pass
    human_judgment: false

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 23: The Documents After the Code Review Summary

**The owner page now tells what is built after plans 101-15 to 101-22, asks one new question, and the apply-day documents count the ten columns and 37 smoke steps of migration 123.**

Documents only. Nothing was run against a database or GNet, no setting was changed, no result line was written and nothing was ticked.

## Performance

- **Duration:** about 5 min from the start record to the last task commit (reading before it is not counted)
- **Started:** 2026-12-23T02:17:38Z
- **Completed:** 2026-12-23T02:22Z
- **Tasks:** 3
- **Files modified:** 3

## Task Commits

1. **Task 1: owner page, choices and the new sentence** - `f1a2c2b1` (docs)
2. **Task 2: owner page, script, deploy day, phone checks, deferred list** - `6ce4629f` (docs)
3. **Task 3: ten columns and 37 steps** - `49a2afa8` (docs)

## Items corrected in place

9, 12, 23, 24, 27, 28, 31, 33 and 35. Each ends its "Code today" line with "changed after the code review".

Items 4 and 11 got a pointer to notes a and c. Nothing built changed there, so they are not marked.

## New items of section 2D

| No | Title |
|----|-------|
| 39 | Question for you: a sentence of its own about Precise Location? |
| 40 | A new sentence while the office does not pass positions on yet |
| 41 | Two refused sends in a row read as "no connection" |
| 42 | A "cannot share" report is repeated until the site takes it |
| 43 | A hidden page is not held against the phone, and "paused" only after sharing |
| 44 | A request that does not declare its length is read, not refused |
| 45 | An "accepted" answer that names no trip stops sharing |
| 46 | A redirect from GNet's location service is never followed |
| 47 | [SQL] Every recorded refused token starts the pause |
| 48 | A phone that stays silent after a refusal keeps "Location is off" |
| 49 | Your script judges GNet's answer like the site |

## The new sentence

> Your phone has a position, but it is not shared with the partner yet. There is nothing to change on your phone. Sharing starts by itself.

It is in the driver table of section 3 with "waiting for the office" as its "When". Section 3 also names the code `redirect` and says that the line's place exists, empty, before its first sentence.

## Notes of section 2E

- **a.** A position can reach GNet just after "Passenger on board".
- **b.** The one log row of a first delivery or first refusal can be lost.
- **c.** The stated age of a position is approximate.
- **d.** The phone may keep reading its position while the page is hidden (privacy note).
- **e.** "Sharing your position with the partner" is our server's word, not GNet's.
- **f.** The board chip has one label.

## New checks

**Phone table rows** (results blank): 13 approximate location only; 14 a screen reader speaks the first sentence; 15 the empty line adds no gap at 360 px; 16 silence after a refusal stays "Location is off"; 17 a return before the first position reads "Getting your position…"; 18 a return after more than a minute; 19 the new sentence on a narrow screen, only when it happens.

**Deferred list** (25 open items, none ticked), six new:

1. The first position of the test trip is answered 200, not 408 or 413.
2. Approximate location only ends in "no position" and "not shared".
3. A screen reader speaks the first sentence.
4. A driver put on a running trip reads "waiting for the first position" for two minutes.
5. After a refused token the newest code is shown and the sign-in comes again after 15 minutes at the earliest.
6. The other phone checks of the review fixes (15 to 19).

The first item of the list now also names 37 smoke steps and ten columns. Section 4 has two new bullets about the script; the table of verdict lines is byte for byte unchanged. Section 6 step 4 has the new "You see also" line.

## The two files of plan 101-11

- `101-11-PLAN.md`: seven lines, all about the column count. Nine became ten; the result line of the count ends in 10.
- `101-11-LIVE-APPLY.md`: the new section "Changed after the code review (2026-12-23)", and 36 steps became 37. Status stays NOT APPLIED, decision=hold, and `gps_columns_before=0` is as it was.

## Where a gap summary differed from the plan's table

| Plan text | What was written, from the summaries |
|-----------|--------------------------------------|
| A request without a declared length is refused (101-17) | It is read under 1000 bytes and 2 seconds (items 28, 44) |
| Deploy check "200 and not 411" | "200, not 408 or 413" (orchestrator decision) |
| The repeat is left out when no turn is free (101-16) | Also that in practice it rarely goes out: one position is usually lost when GNet's token expires (item 24) |
| Smoke: five rewritten steps (101-15) | Six rewritten, a seventh changed only its comment |
| A recovered phone loses its problem sentence at once (101-19) | With the two limits of 101-19 (item 40) |
| Not in the table (101-21) | Silence after a refusal keeps "Location is off" (item 48, check 16) |

101-16-SUMMARY says the booking view can show "Last error: http_401." until the next delivery. The code is shown only in the "none for N min" sentence, so items 24 and note e say it that way.

## Provisional owner choices

All choices on the page are provisional. This plan took none of its own; it recorded those of plans 101-15 to 101-22.

## Deviations from Plan

**1. [Orchestrator decision] No 411 on the owner page**
- The deploy-day check reads "answered 200, not 408 or 413". The plan's `grep -q "411"` was replaced by a grep for those words; the page holds no "411".

**2. Small additions**
- Section 1 names the new question; the intro of section 2 says how to spot a changed item.
- Phone rows 15 to 18 and a sixth deferred item, from the hand-over notes of 101-18 and 101-21.
- The hold file says that plan 101-11 still names thirty-six smoke tokens (the plan allowed only column-count lines there).

**3. [Orchestrator decision] ROADMAP.md, line of plan 101-17**
- Corrected by hand in the closing commit of this plan: a request without a declared length is not refused.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None.

## For the orchestrator

- The hand-over note of the executor brief that names 36 smoke steps is out of date: there are 37.
- `101-11-PLAN.md`, read_first of Task 2, still says "thirty-six smoke tokens". Left as the plan ordered; harmless, the smoke ends the same way.
- The owner has one new question: item 39.
- Plan 101-11 stays open under its hold. No 101-11-SUMMARY.md exists.

## Next Phase Readiness

Last gap plan of the phase. What is open needs the owner, the live apply, a deploy or a real phone: the deferred list of the owner page.

## Self-Check: PASSED

- Files present: the owner page, the hold file, the apply plan.
- Commits present: `f1a2c2b1`, `6ce4629f`, `49a2afa8`.
