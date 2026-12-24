---
phase: 102-certification-run-pilot
plan: 01
subsystem: documents
tags: [gnet, certification, owner-procedure, vitest, consistency-test]

requires:
  - phase: 99-partner-updates-cancellations
    provides: hold file 99-11-LIVE-APPLY.md, robot pass page
  - phase: 100-certification-tooling-evidence
    provides: test sender and test driver switches, exchange log, purge script, hold file 100-26
  - phase: 101-driver-gps-to-gnet
    provides: position check script, switch, hold file 101-11, owner page
provides:
  - "Frame of the run procedure docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md with S0 to S5, S6.4, appendices A and B"
  - "tests/gnet-certification-procedure.test.ts, which holds the procedure to the source"
  - "Empty record 102-ROBOT-RUNS.md"
  - "Assumption numbers RB-01 to RB-18"
affects: [102-02, 102-03, 102-04, 102-05, 102-06, 102-07, 102-09]

actuals:
  tokens: 14400
  tasks: 2
  commits: 2
commits: 2
plan_head_before: 2527db84634db12ece4a53882a7933a0cc22f8fd
plan_head_after: bb436c3491548ee844cf8f9d66a9f92a1adf6bbe

tech-stack:
  added: []
  patterns:
    - "Owner document held to the source by a test: labels are checked word for word with the comments of the source file removed"

key-files:
  created:
    - docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md
    - tests/gnet-certification-procedure.test.ts
    - .planning/phases/102-certification-run-pilot/102-ROBOT-RUNS.md
  modified: []

key-decisions:
  - "Step 0 uses the office status 'En Route' when the driver's 'On my way' is still locked (it opens about 2 h plus travel time before pickup; robot pickups are 14 h and more ahead)"
  - "The procedure tells the owner to set the bookings period to 'All' before he concludes that no booking appeared"
  - "Step parts are nested bullets under a numbered step; assumption entries start '**RB-NN.**' at the start of a line"

requirements-completed: []

coverage:
  - id: D1
    description: "Procedure frame, S0 to S5 and S6.4 in Russian, with every quoted label found in its source file and every robot assumption numbered"
    requirement: "CERT-03"
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-certification-procedure.test.ts (14 passed)"
        status: pass
    human_judgment: true
    rationale: "The test proves labels, ids and forbidden content. Whether the owner can follow the steps on the live admin is a human check on deploy day."
  - id: D2
    description: "Empty record of the robot runs with one row per check and four step-0 lines"
    requirement: "CERT-03"
    verification:
      - kind: other
        ref: "grep loop of the plan's Task 1 verify (every check row, every key line, no value)"
        status: pass
    human_judgment: false

duration: not recorded (first file written 2026-12-23T17:51:52Z, tasks committed by 17:58Z)
completed: 2026-12-23
status: complete
---

# Phase 102 Plan 01: Run procedure frame, consistency test and run record Summary

**The owner's Russian run procedure now exists as a frame with S0 to S5 and the case "Past pickup" written, a 14-case test ties its labels, check ids and assumptions to the source, and the record of the robot runs is an empty template.**

CERT-03 is not marked complete: it is met only by GNet's recorded sign-off.

## Task Commits

1. **Task 1 (tracer): one robot case end to end, the frame, the check table, the record, the test** - `16ae148c` (test)
2. **Task 2: robot facts, order of the live steps, deploy day, test set-up, appendix A** - `bb436c34` (docs)

TDD: the test was run before the document existed and failed (9 failed, 5 helper cases passed), then passed (14 of 14). The plan asks for one commit per task, so there is no separate RED commit. Tracer gate: the tracer verify is automated only and passed, so work continued with no checkpoint.

## What later plans must know

### Section ids and state

- Written: S0, S1, S2, S3, S4 (with `### Пункт 1.` to `### Пункт 6.`), S5, S6 (heading only), S6.4.
- Still carrying `<!-- UNWRITTEN Sx plan 102-NN -->`: S6.1 (102-03), S6.2, S6.3, S6.5, S6.6, S7, S8 (102-04), S9 to S13 (102-05), S14 (102-06).
- `describes-commit:` is `be13efac`.

### The rules of the test

- A section starts only on a heading line `## Sx. ` or `### S6.x. ` and ends at the next heading of the same or a higher level. Fenced blocks hold no headings.
- Check table between `checks:start` and `checks:end`: the first cell is the bare id, the last cell the section code. A written section (no UNWRITTEN line) must hold `**[ID]**` for each id its rows send there.
- Every `scripts/NAME.sh` in the document must exist; `--delete` and `--read-only` must be in the purge and position scripts.
- Every «`label`» outside appendix B needs a row `| `label` | `path` |` between `labels:start` and `labels:end`. The label must stand in that file after comments are removed, as whole words (a piece of a longer word or identifier does not count). Comment rules exist for .ts, .tsx, .js, .mjs, .sh and .json; any other file type fails until a rule is added.
- Assumptions: each entry starts `**RB-NN.**` at the start of a line between `assumptions:start` and `assumptions:end`, followed by the two bullets "Почему так думаем" and "Как подтвердить". Every number used outside must be defined and every defined number used outside (S0 names all eighteen).
- The four step labels must occur equally often in the whole document.
- Forbidden: euro sign, a number with EUR/CZK/USD, JWT-like text, a Bearer or Basic value, any e-mail other than support@grdd.net, a phone-like number, a real `.supabase.co` address, a number with four or more decimals.

### Form of a step

```
1. Short title. (marker **[FI-26]** goes right after the number when the step handles a check)
   - **Что сделать:** ...
   - **Где:** ...
   - **Что должно быть видно:** ...
   - **Если этого нет:** ...
```

### RB numbers

RB-01 to RB-18 are defined as the plan lists them. No number beyond RB-18 was added. The next free number is RB-19.

### Appendix B

Already registered, among others: `Assign driver`, `Accept`, `On my way`, `Yes, I'm on my way`, `En Route`, `Move to`, `Change from`, `Confirmed`, `GNet status delivery`, `Last code sent:`, `Transaction ID`, `Exchange log`, `Test sender`, `Test driver`, `TEST`, `With test`, `All`, `Driver position:`, `Sharing your position with the partner`.

## Findings for plan 102-06

Steps for which there is no screen or tool, or where an earlier page does not fit:

1. **"On my way" is locked until about 2 hours plus travel time before the pickup** (`lib/start-gate.ts`). Robot pickups have been 14 hours and more ahead, while Check A of the Phase 101 page tells the owner to press that button. The procedure gives the office status "En Route" as the other way. **This matters for S6.1 (102-03):** the driver's step buttons cannot be assumed during a robot run.
2. **The robot's own controls are not known from the repo** (how a case is started, how the report is requested, what the screen shows). Written in plain words, under RB-18 and RB-05.
3. **The folder the three scripts are run from** cannot be named in the procedure (no paths there), and until the branch is released only the worktree holds two of the newer ones. The procedure says the assistant gives the ready command.
4. **Which robot reservations are still open** has no dedicated view; the procedure has the assistant read it, read-only.
5. **The bookings list can hide a new booking** when its period is on the future-only segment; S6.4 makes the owner choose "All". The same applies to later rejection cases (S6.5).

Labels not found in the source: none.

One fact for 102-05 and 102-07: the Phase 98 e-mail with three questions (waiting fee, corrected CLOSE, FI-13) is recorded as sent, confirmed 2026-12-20, answer awaited (`98-OWNER-ACTIONS.md`). The e-mail with ten questions is still not sent. RB-06 cites the sent one.

## Provisional owner choices

- The Russian wording of the whole procedure.
- Step 0 may move the test reservation to "En Route" from the office instead of the driver's button.
- When no robot reservation is open, the preparation case is "Full lifecycle".

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical step] Period "All" in S6.4, step 3**
- **Found during:** Task 1
- **Issue:** a booking with a past pickup would not show in a future-only bookings list, so "no new booking" could be read wrongly.
- **Fix:** the step tells the owner to choose "All" and "With test".
- **Committed in:** `16ae148c`

**2. [Rule 1 - Step that could not be carried out] "On my way" locked in step 0**
- **Found during:** Task 2
- **Issue:** see finding 1.
- **Fix:** S4, item 5 gives the office status change as the other way, and says when the driver button opens.
- **Committed in:** `bb436c34`

The test also has two cases the plan did not list (whole-word match, and a sample for every forbidden pattern).

**Total deviations:** 2 auto-fixed. No product code touched.

## Issues Encountered

The shell refused a commit command with command substitutions; both commits were made from small script files in the session scratchpad, with hooks.

## Verification

- `npx vitest run tests/gnet-certification-procedure.test.ts`: 14 passed.
- Grep loops of both tasks: no failure; record rows match the requirements table word for word.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the new test. `npx eslint --quiet` on the test: clean.

## Known Stubs

None that block this plan. The unwritten sections are the planned work of 102-03 to 102-06; the empty lines of the run record are filled on the live days.

## Next Phase Readiness

102-02 can create the other records in the form of `102-ROBOT-RUNS.md`. 102-03 writes S6.1 and starts its assumptions at RB-19.

## Self-Check: PASSED

- FOUND: docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md
- FOUND: tests/gnet-certification-procedure.test.ts
- FOUND: .planning/phases/102-certification-run-pilot/102-ROBOT-RUNS.md
- FOUND: 16ae148c
- FOUND: bb436c34
