---
phase: 101-driver-gps-to-gnet
plan: 07
subsystem: ui
tags: [driver, trip-screen, driver-position, status-line, privacy, tdd]

requires:
  - phase: 101-driver-gps-to-gnet
    provides: "101-06: useDriverPosition and its seven states; 101-03: isGnetPositionEnabled and the window statuses; 101-05: the position route"
provides:
  - "PositionStatusLine: the driver's status line on the trip sheet (six sentences, one per state)"
  - "Optional prop positionSharing of TripScreen, set by the loader for a partner trip while the switch is on"
  - "Optional prop positionNotice of ConfirmStepDialog: one sentence before 'On my way'"
affects: [101-10, 101-12]

actuals:
  tokens: 9323
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 574e98ab2e0ff579a2b4ee34c55cdb54c6a8f8c6
plan_head_after: 602438d322a067d35ff75f8fed3b1e4a09afad05

tech-stack:
  added: []
  patterns:
    - "A server-only switch reaches a client screen as one optional boolean prop, passed only when true"
    - "The status the server answered a step with is held until the view moves off the status it was answered over"

key-files:
  created:
    - "app/(internal)/driver/trip/[token]/PositionStatusLine.tsx"
    - tests/driver-position-line.test.tsx
  modified:
    - "app/(internal)/driver/trip/[token]/TripScreen.tsx"
    - "app/(internal)/driver/trip/[token]/TripScreenForToken.tsx"
    - "app/(internal)/driver/trip/[token]/ConfirmStepDialog.tsx"

key-decisions:
  - "Sharing follows the answer to a step until the view moves off the old status, also after the 8 s settle timeout"
  - "The status line has no margin of its own: the sheet's 16 px gap already spaces it like its neighbours"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "Only a partner trip with the switch on gets the positionSharing prop; the trip select is unchanged"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-position-line.test.tsx (the loader decides who is asked for a position)"
        status: pass
    human_judgment: false
  - id: D2
    description: "One status sentence per state in a polite live region, driver tokens only, no coordinate"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-position-line.test.tsx (the status line: one sentence per state)"
        status: pass
      - kind: unit
        ref: "tests/admin-no-hardcoded-colors.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The 'On my way' dialog of a partner trip carries the notice; no other dialog or trip does"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-position-line.test.tsx (the notice in the \"On my way\" dialog)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Sharing starts on the answer to 'On my way' and stops on the answer to 'Passenger on board' and on completion"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-position-line.test.tsx (sharing follows the answer to a step)"
        status: pass
    human_judgment: false
  - id: D5
    description: "A pending, failing or broken position never blocks or changes a step, a note or Help"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-position-line.test.tsx (the steps never wait for a position)"
        status: pass
    human_judgment: false
  - id: D6
    description: "The line reads well on a real phone and the permission prompt appears where expected"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "jsdom only: no layout, no real permission prompt, no screen reader. Deploy-day list of plan 101-12."

duration: 6min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 07: The driver's side on screen Summary

**On a partner trip with the feature on, the driver is told in the "On my way" dialog that his position will be shared, and reads on the trip sheet whether it is being shared and why not; no other trip changes and no step waits for a position.**

## Performance

- **Duration:** about 6 min
- **Completed:** 2026-12-23T00:09Z
- **Tasks:** 3
- **Files:** 2 new, 3 modified

## Task Commits

1. **Task 1 (tracer): loader prop to "Sharing your position with the partner"** - `5c36c4f7` (test), `f4f4c24a` (fix)
2. **Task 2: six sentences, roles and tokens** - `a78c6fe8` (test), `4e2e1248` (fix)
3. **Task 3: notice in the dialog, steps never wait** - `83bf4ea2` (test), `602438d3` (fix)

TDD: each test commit was run and seen failing before the code (4 of 16, 17 of 36, 4 of 55). The tracer gate (automated verify only) passed before Task 2.

## New props and where the line sits

- `TripScreenProps.positionSharing?: boolean` - passed by `TripScreenForToken` only when `booking_source === 'gnet'` and `isGnetPositionEnabled()`. Otherwise the key does not exist. No new read, `TRIP_SELECT` unchanged.
- `ConfirmStepDialogProps.positionNotice?: boolean` - step mode only; the screen passes true only with `positionSharing` and next step `en_route`.
- The status line sits on the trip sheet directly under the address list, before the stop marks block, with the sheet collapsed or expanded.
- The hook is off without the prop and once the in-session completed screen shows.

## Verification

- 13 test files that mention the trip screen, its loader or dialog, plus the hook and the colour guard: 658 tests passed (the 11 of the plan plus `driver-help-chat` and `migration-123`).
- `npx tsc --noEmit`: 25 errors, the baseline, none in the touched files. ESLint clean.
- Boundary greps pass: no server relay, token, exchange-log or service client import in the screen files; the existing screen test, step route, step module and stop marks are untouched.

## Provisional owner copy

1. "Getting your position…"
2. "Sharing your position with the partner"
3. "Location is off for this app, so your position is not shared with the partner. To turn it on, open your phone settings, find this app or your browser, and allow Location. Your trip steps work as usual."
4. "Your phone has no position right now. Sharing starts again by itself when it has one. Your trip steps work as usual."
5. "Sharing was paused while this screen was off or another app was open. Starting again…"
6. "No connection to the office, so your position is not shared right now. It starts again by itself."
7. "From now until the passenger is on board, your position is shared with the partner, only while this screen is open."

## Provisional owner choices

- A sixth, transitional sentence "Getting your position…" beside the five states of D-07.
- The line sits under the address list.
- Sharing starts and stops on the answer to the step, not on the next refresh.
- Starting, sharing and paused are calm (muted text); refused, no position and no connection are amber.
- The screen is kept awake for the whole window, also while Location is refused (from 101-06).

## Not proven without a phone (for plan 101-12)

- How the line looks at 360 px, above all the long refused sentence, and whether it is in view without scrolling while the sheet is collapsed.
- The permission prompt after "On my way" and on opening a trip that is already on its way, in iOS Safari, in the installed iOS app and in Android Chrome.
- Whether a screen reader announces the first sentence: the live region appears together with its first text, so some readers may speak only the later changes.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The plan's status expression read the phone again after "Passenger on board"**
- **Found during:** Task 3
- **Issue:** `settlingTo ?? view.status` falls back to the old view when `settlingTo` is dropped after 8 s. With a late or failed refresh, the watch was registered again after "Passenger on board" (D-06), and was stopped again shortly after "On my way".
- **Fix:** the answered status is held until the view moves off the status it was answered over; `submit` and the step flow are not touched. A later office rollback shares again.
- **Files modified:** `TripScreen.tsx`, `tests/driver-position-line.test.tsx`
- **Commit:** `602438d3`

**2. [Rule 1 - Bug] No top margin on the status line**
- **Found during:** Task 2
- **Issue:** the plan asks for a 16 px top margin "so it sits like the neighbouring blocks", but the sheet already has a 16 px gap and its blocks have no margin; adding one would give 32 px.
- **Fix:** no margin.
- **Commit:** `4e2e1248`

**Total deviations:** 2 auto-fixed. **Impact:** both inside the files of this plan.

## Issues Encountered

- The first tracer run stayed at `starting` because the test's router mock returned a new object on each render, which restarted the hook. The real Next router is one stable object (context value), so only the mock was changed.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

Ready for 101-08 (dispatch data). With `GNET_POSITION_SHARING` unset the driver sees no difference. STAT-08 is shared with the dispatch plans of this phase.

## Self-Check: PASSED

- Files present: `app/(internal)/driver/trip/[token]/PositionStatusLine.tsx`, `tests/driver-position-line.test.tsx`.
- Commits present: `5c36c4f7`, `f4f4c24a`, `a78c6fe8`, `4e2e1248`, `83bf4ea2`, `602438d3`.
