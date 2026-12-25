---
phase: 102-certification-run-pilot
plan: 03
subsystem: documents
tags: [gnet, certification, owner-procedure, full-lifecycle, driver-position]

requires:
  - phase: 102-certification-run-pilot (plan 01)
    provides: the frame of the procedure, its consistency test, RB-01 to RB-18
  - phase: 100-certification-tooling-evidence
    provides: the GNet evidence section, the exchange log, the test driver rule
  - phase: 101-driver-gps-to-gnet
    provides: the position feed, its screen lines and the read-only position check
provides:
  - "Section S6.1 of the procedure: the robot case Full lifecycle with its sixteen checks"
  - "Assumptions RB-19 (corrected CLOSE) and RB-20 (time on the way)"
  - "The answer from the code on FI-17 for a robot reservation"
affects: [102-04, 102-05, 102-06, 102-07, 102-09]

actuals:
  tokens: 7200
  tasks: 2
  commits: 2
commits: 2
plan_head_before: d57f3e6490163c3d1fcf70a400d38430325860e9
plan_head_after: 13a2ccf71360934b83adcf159d60cc308eb6e095

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md

key-decisions:
  - "The office status 'En Route' is enough to start position sharing on an open trip screen, so FI-17 can be shown on a robot reservation; only 'On my way' is time-locked, the later driver buttons work"
  - "A booking is Assigned the moment the office assigns; the driver's Accept is not needed and the procedure does not ask for it"
  - "For FI-16 the proof of delivery is the exchange log row 'Details update', not the delivery block, which shows time to the minute only"
  - "The corrected close stays outside the graded robot case (RB-19)"

requirements-completed: []

coverage:
  - id: D1
    description: "S6.1 walks the eight robot steps and carries the sixteen check markers; every quoted label is registered and found in its source"
    requirement: "CERT-03"
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-certification-procedure.test.ts (14 passed)"
        status: pass
    human_judgment: true
    rationale: "The test proves labels, markers and forbidden content. Whether the steps fit the robot's clock and the live admin is seen only in a run."
  - id: D2
    description: "FI-17 written for position sharing on and off, with the three questions answered from the code"
    requirement: "CERT-03"
    verification: []
    human_judgment: true
    rationale: "Read from the code; GNet accepting the position and the phone's permission prompt are seen only in a real run."

duration: about 7 min
completed: 2026-12-23
status: complete
---

# Phase 102 Plan 03: The case "Full lifecycle" Summary

**Section S6.1 of the run procedure now takes a robot reservation from arrival to CLOSE with sixteen checks, and the code shows that FI-17 can be shown on a robot reservation when the office sets "En Route" and the driver's trip screen is open.**

CERT-03 is not marked complete: only GNet's recorded sign-off meets it. Nothing was run, sent or pushed.

## Performance

- **Duration:** about 7 min (measured from the last commit of 102-02; the start time was not recorded)
- **Completed:** 2026-12-23T18:09Z
- **Tasks:** 2
- **Files modified:** 1

## Task Commits

1. **Task 1: the case from the arriving reservation to the close** - `dafdea63` (docs)
2. **Task 2: what the reservation holds and where the driver is** - `13a2ccf7` (docs)

## The three questions about FI-17 on a robot reservation

**1. Can the test driver open the trip screen that far ahead? Yes.**
`TripScreenForToken.tsx` with `lib/trip-token.ts` shows the screen for the booking's current, not declined driver while the booking is not completed, cancelled or no-show. No time check. The link is the office's "Copy Trip Link" and needs no sign-in. Only the first step is time-locked ("Too early to start"): `lib/driver-trip-step.ts` checks the start gate for `en_route` alone.

**2. When the office sets "En Route", does the open screen start sharing? Yes.**
`TripScreen.tsx` re-reads the server view every 30 s while visible. `useDriverPosition.ts` starts when the status is `en_route` or `on_location`, whoever set it. The route asks `driver_position_report` (migration 123), which needs: a GNet booking, the exchange open, status `en_route` or `on_location`, no later code planned, and EN_ROUTE in state `delivered`. It has no time parameter and ignores the test flag. The office status change pushes EN_ROUTE (`lib/booking-status-service.ts`). Position sharing must be switched on. After "En Route" the other driver buttons work on the phone.

**3. So FI-17 can be shown on a robot reservation.** There is no "cannot" finding.

**What only a real run can show:** that GNet accepts our login and a position for a reservation whose pickup is days ahead; that the phone asks for Location when sharing starts without a tap; that the robot leaves the trip on its way long enough (RB-20); what the robot reads (RB-08). Migration 123 and the code are not live yet.

## When a booking becomes Assigned

At once, on the office's assignment: `app/api/admin/bookings/[id]/assign/route.ts` moves a `confirmed` booking to `assigned` through `advanceBookingStatus`. The driver's answer (`lib/driver-offer.ts`) changes only the assignment row. A booking still `Pending` gets the assignment row but keeps its status.

## Findings for plan 102-06 (no F- number given here)

1. **The "en route" window is crowded.** FI-16 (two changes, then a new link for the second driver) and FI-17 (about five minutes on the way) share one robot step of about five minutes (RB-20). Practical aid written: the second driver's link can be opened on the same phone.
2. **No screen of ours shows FI-14.** It is read only in the robot's report.
3. **The delivery block has no line for a driver or vehicle update** and shows time to the minute. The proof is the exchange log.
4. **A status cannot be moved back** from the admin: `lib/booking-transitions.ts` has forward moves only.
5. **`98-OWNER-ACTIONS.md` section 2, step 5 tells the owner to press "Correct close" during a robot pass.** The procedure says not to in the graded case (RB-19). The older page is not edited.
6. **S4, item 5 (plan 102-01) has the driver press "Accept".** The code does not require it; harmless, but one step too many.
7. **Waiting at pickup is prefilled with zero in a robot run** (on board long before the scheduled pickup), so the owner types the minutes. If the waiting rate is not set in Pricing, no waiting line is possible.

Every step of S6.1 has a screen or a tool; none was found without one.

## Assumptions

Added **RB-19** and **RB-20** as planned. **RB-18** was widened to cover how the robot shows what it sent. S0's list of numbers now names RB-19 and RB-20. The next free number is RB-21.

## Provisional owner choices

- The Russian wording of S6.1 and the order of its blocks.
- "If reading the evidence takes over two minutes, confirm first and read afterwards."

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Wrong instruction] "Reload evidence" does not re-read the five items**
- **Found during:** Task 2
- **Issue:** the plan has the owner press the section's reload control when an item cannot be read. It re-reads only the partner changes, the cancel and the exchange; items 1 to 5 come from the bookings list.
- **Fix:** the step says to reload the page for items 1 to 5, and "Reload evidence" or "Try again" for the lower part.
- **Committed in:** `13a2ccf7`

**2. [Rule 1 - Wrong premise] No way to move a status back by mistake**
- **Found during:** Task 1
- **Issue:** the plan asks what the block shows after a status was moved back. The admin offers no backward move.
- **Fix:** the step says so, names the line "Partner has" and says to leave it as it is.
- **Committed in:** `dafdea63`

**3. [Rule 1 - Unreliable proof] Time to the minute in the delivery block**
- **Found during:** Task 1
- **Issue:** an update within the same minute as EN_ROUTE leaves the shown time unchanged.
- **Fix:** both FI-16 steps read the exchange log.
- **Committed in:** `dafdea63`

The plan's text also expects the test driver to be signed in for FI-17; the trip link needs no sign-in, and the procedure says so.

**Total deviations:** 3 auto-fixed. No product code, test or other section's text was changed apart from S0's list and appendices A and B.

## Issues Encountered

None.

## Verification

- `npx vitest run tests/gnet-certification-procedure.test.ts`: 14 passed after each task.
- The grep loops of both tasks: nothing missing. After Task 1 the machine line of S6.1 was still there; after Task 2 it is gone and the twelve other not-yet-written lines remain.
- Each new label was matched to a shown string or element text in its source line.

## Known Stubs

None that block this plan. S6.1 points forward to S7 (evidence) and S12 (sign-off), written by 102-04 and 102-05.

## Next Phase Readiness

102-04 writes S6.2, S6.3, S6.5, S6.6, S7 and S8; its assumptions start at RB-21.

## Self-Check: PASSED

- FOUND: docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md
- FOUND: dafdea63
- FOUND: 13a2ccf7
