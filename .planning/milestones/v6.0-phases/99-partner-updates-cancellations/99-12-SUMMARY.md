---
phase: 99-partner-updates-cancellations
plan: 12
subsystem: planning
tags: [owner-actions, uat, gnet-robot, checkpoint]

requires:
  - phase: 99-partner-updates-cancellations
    provides: "deploy order in 99-11-LIVE-APPLY.md and the owner items of plans 99-01, 99-05 to 99-10"
provides:
  - "99-OWNER-ACTIONS.md: GNet support email draft, robot lead-time fact, robot pass FI-19 to FI-24, reminder question, deploy-day checks, deferred list, nine owner choices"
affects: [99-verification, 99-11, deploy-day, roadmap-backlog]

actuals:
  tokens: 3416
  tasks: 3
  commits: 4
commits: 4
plan_head_before: f7a38a4553230c37495ff36800add311fbde73dc
plan_head_after: 45dcd9accd6b253cfcc420cbf9db8d5a1e55c5ad

tech-stack:
  added: []
  patterns: []

key-files:
  created:
    - .planning/phases/99-partner-updates-cancellations/99-OWNER-ACTIONS.md
  modified: []

key-decisions:
  - "support_email=later, provisional: the GNet support email is drafted and has not been sent; the owner sends it when he reviews the file"
  - "reminder_decision=follow_up, provisional and awaiting owner confirmation: re-scheduling the driver's 2-hour reminder after a partner time change is a backlog candidate, not built in Phase 99"

patterns-established: []

requirements-completed: []  # CHG-01, CHG-02, CHG-03: plan 99-11 is open and nothing is live; they stay open.

coverage:
  - id: D1
    description: "Owner actions file with the support email draft, the robot lead-time fact, the robot procedure and the deploy-day checks"
    verification:
      - kind: other
        ref: "Task 1 grep loop over 99-OWNER-ACTIONS.md (7 required strings); forbidden-string count 0"
        status: pass
    human_judgment: true
    rationale: "The greps show the sections exist; whether the email and the steps are right is the owner's call, and no step has been run."
  - id: D2
    description: "Owner checkpoint recorded with provisional answers"
    verification: []
    human_judgment: true
    rationale: "The owner has not answered. Both lines were set by the orchestrator and wait for his confirmation."
  - id: D3
    description: "Unchecked deferred list naming plans 99-05, 99-06, 99-08, 99-09 and 99-10, and the backlog candidate line"
    verification:
      - kind: other
        ref: "Task 3 verify command and a per-plan grep of the deferred section"
        status: pass
    human_judgment: false
  - id: D4
    description: "Nine owner choices with recommendation, alternative and state of the code"
    verification: []
    human_judgment: true
    rationale: "Product choices; none is decided and none of the proposed changes is built."

duration: 2min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 12: Owner Actions Summary

**One owner file for Phase 99: the GNet support email (not sent), the robot pass FI-19 to FI-24, the deploy-day checks and nine open choices. The checkpoint answers in it are provisional, and plan 99-11 (live apply of 116 and 117) is still open.**

## Read this first

- **The checkpoint answers are provisional.** `support_email=later` and `reminder_decision=follow_up` were set by the
  orchestrator on 2026-12-22 on the owner's instruction to proceed with recommended options. The owner has not chosen
  either one and can change both.
- **The support email has not been sent.**
- **99-11 is still open** (decision=hold). Migrations 116 and 117 are not applied and the Phase 99 code is not deployed.
  Every robot step and device check in the file is after 116, 117 and the code are live.
- **Nothing is marked passed.** All result lines and check boxes are blank.

## Performance

- **Duration:** about 2 min from the recorded start (context reading came before it)
- **Started:** 2026-12-21T23:46:28Z
- **Completed:** 2026-12-21T23:47:47Z
- **Tasks:** 3
- **Files modified:** 1

## Accomplishments

- Wrote the English email to support@grdd.net on FI-20, FI-23, the reply to a refused UPDATE and the robot's timing, with
  the baseline report id and no price, credential or passenger data.
- Recorded the lead-time fact of 2026-12-20 (no database was queried in this plan) and the robot procedure for
  `gnettest` bookings.
- Listed 13 deploy-day checks, the deferred list by plan, and the nine choices raised by the executors.

## Task Commits

1. **Task 1: write the owner actions file** - `fb2246e5` (docs)
2. **Task 2: owner checkpoint, provisional answers** - `b4ec3605` (docs)
3. **Task 3: deferred-to-deploy-day list** - `7cfdfe1f` (docs)
4. **Extra section: owner choices awaiting confirmation** - `45dcd9ac` (docs)

## Files Created/Modified

- `.planning/phases/99-partner-updates-cancellations/99-OWNER-ACTIONS.md` - everything the phase needs from the owner,
  GNet and real devices

## Decisions Made

See `key-decisions`. No product choice was taken as final.

## Deviations from Plan

**1. Task 2 checkpoint did not stop for the owner** (orchestrator instruction)
- The plan has a blocking `checkpoint:human-action`. The orchestrator relayed that the owner asked for the phase to run
  without him, with recommended options and the choices sent to him afterwards.
- The answers are recorded as provisional. No email was sent and no code changed.

**2. Additions beyond the plan's sections** (orchestrator instruction and earlier summaries)
- Added the section "Owner choices awaiting confirmation" (nine items), in its own commit.
- Added checks from the summaries of 99-06, 99-07 and 99-09 (bookings list and board on real data, change history,
  refused update, class change), and the test-driver conditions for the robot pass (accepted assignment, fleet vehicle).

**Total deviations:** 2, both instructed. No auto-fixes.
**Impact on plan:** documentation only.

## Issues Encountered

- To produce a refused CANCEL or UPDATE on purpose, the file proposes a second robot run with the trip moved to En route
  first. It follows from the rule (D-01, D-06) and has not been tried; the robot's timing is not documented.
- No known robot case changes the vehicle class, so check 10 may stay blank.
- The commits are on `docs/97-context`, as the orchestrator pinned, like the earlier Phase 99 plans.

## Known Stubs

None. The blank result lines are for the owner.

## User Setup Required

None - no external service configuration required. The owner actions are in `99-OWNER-ACTIONS.md`.

## Next Phase Readiness

- Phase 99 is not finished: 99-11 has no SUMMARY, and the live apply, the deploy and every human check are open.
- **For the orchestrator:** send the owner the two provisional answers and the nine choices. Choice 7 and the alternative
  of choice 8 change migration 116, so they must be decided before the apply.

## Self-Check: PASSED

- FOUND: 99-OWNER-ACTIONS.md
- FOUND: commits fb2246e5, b4ec3605, 7cfdfe1f, 45dcd9ac
