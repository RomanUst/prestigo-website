---
phase: 101-driver-gps-to-gnet
plan: 09
subsystem: ui
tags: [gnet, admin, dispatch, driver-position, react]

requires:
  - phase: 101-driver-gps-to-gnet (plan 08)
    provides: gnet.position (GnetPositionSummary) on the GNet rows of the admin list and the dispatch board
  - phase: 97-gnet-status-delivery
    provides: GnetPushBlock, formatPushTime and the GNet chips of the board card
provides:
  - "components/admin/gnet/GnetPositionLine.tsx: GnetPositionLine, GnetPositionMarker, positionLineText, positionNeedsMarker"
  - "One 'Driver position' line at the end of the 'GNet status delivery' field of the booking view"
  - "A 'No position' chip on the dispatch board card (flag key gnet-no-position)"
affects: [101-12]

actuals:
  tokens: 5100
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 9cf17f7008de537f2c25779e47b8f03147d32a7f
plan_head_after: 14c341ba102903116226667e080606484a130bac

tech-stack:
  added: []
  patterns:
    - "A screen element over an optional summary returns nothing without it, so existing screens and fixtures are unchanged"

key-files:
  created:
    - components/admin/gnet/GnetPositionLine.tsx
    - tests/gnet-position-line.test.tsx
  modified:
    - components/admin/gnet/GnetPushBlock.tsx
    - components/admin/dispatch/BoardCard.tsx

key-decisions:
  - "The position components take booking_source as optional in their prop type and show nothing unless it is gnet; the prop type of GnetPushBlock is unchanged"
  - "A state the screen does not know reads 'could not be read', never silence"
  - "The error code is shown only in the 'none' sentence and only when it matches lower-case letters, digits and underscore, at most 40 characters"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "The booking view of a GNet booking says in one line what the position feed is doing, for every state, and nothing without gnet.position"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-line.test.tsx (GnetPositionLine, positionLineText)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A dispatch board card of a GNet booking gets the 'No position' chip for none and not_shared only"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-line.test.tsx (positionNeedsMarker, GnetPositionMarker, flagsOf)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The line in the booking view and the chip in the narrow board column look right at desktop and phone width"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "Component tests run in jsdom, which does no layout. No browser and no dev server were used."

duration: 4min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 09: The Office Sees the Driver Position Feed Summary

**The booking view of a partner trip now has one "Driver position: ..." line, and the dispatch board shows a "No position" chip for two minutes of silence or a phone that does not share; both are worked out at render from `gnet.position` and show nothing without it.**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-23T00:18:07Z
- **Completed:** 2026-12-23T00:21:30Z
- **Tasks:** 3
- **Files modified:** 4 (two new)

## Where the line and the chip sit

- **Line:** the last child of the `GnetPushBlock` column, inside the field "GNet status delivery" of the booking view. It is outside the branch that depends on the push summary, so it stays when that field says "GNet exchange status unavailable." It has `data-testid="gnet-position-line-{id}"` and `data-state`.
- **Chip:** `flagsOf` in `BoardCard.tsx`, inside the GNet branch, directly after the push chips (failed push, refused cancel) and before the partner-change, substitution and over-capacity chips. Key `gnet-no-position`, label "No position", amber family.
- **Colours:** `none` and `not_shared` use `var(--status-amber-fg)`; `arriving` uses the normal text of the block; `waiting`, `not_started`, `ended` and `unknown` use the muted label style.
- Without `gnet.position` (switch off, site booking) no element is added. No fetch, timer or state in the new components.

## Provisional owner copy

The ten sentences of the line. `{time}` is the Prague format of the GNet block, `{n}` and `{N}` are whole numbers, `{code}` is one of our error codes.

| State | Sentence |
|-------|----------|
| arriving | Driver position: arriving. Last sent to GNet {time}, {n} sent so far. |
| none | Driver position: none for {N} min. |
| none, with an error code | Driver position: none for {N} min. Last error: {code}. |
| not shared, refused | Driver position: not shared. Location is refused on the driver's phone. |
| not shared, no position | Driver position: not shared. The driver's phone has no position. |
| waiting for EN_ROUTE | Driver position: waiting. EN_ROUTE has not reached GNet yet. |
| waiting for the first position | Driver position: waiting for the first position from the driver's phone. |
| not started | Driver position: not started. |
| ended | Driver position: ended. |
| could not be read | Driver position: could not be read. |

An arriving summary without a time (which the current rules do not produce) reads "Driver position: arriving. {n} sent so far."

Board chip: **No position**

Chip titles:

- none: No driver position at GNet for {N} min
- refused: Driver position is not shared: Location is refused on the driver's phone
- no position: Driver position is not shared: the driver's phone has no position

## Provisional owner choices

- The chip sits after the push chips.
- An unknown state (a failed read) raises no chip.
- The ended line carries no counts.
- Only `none` and `not_shared` raise the chip; there is no e-mail, push or map behind it.
- The error code appears only in the "none" sentence; the other sentences do not carry it.

## Task Commits

1. **Task 1 (tracer): the line for a trip whose positions arrive** - `e56efcf8` (test), `283e7205` (fix)
2. **Task 2: every sentence of the line** - `9fe3687e` (test), `b05b9ef4` (fix)
3. **Task 3: the "No position" chip** - `e9accb6f` (test), `14c341ba` (fix)

TDD: each test commit failed before its code (Task 1: the module did not exist; Task 2: 31 failed, 12 passed; Task 3: 19 failed, 48 passed). The tracer gate was passed by re-running Task 1's verify before Task 2.

## Verification

- The nine files of Task 3's verify command, plus `admin-booking-tour-display`, `trip-route-section` and `gnet-position-info` (they also reach these modules): 12 files, 577 passed.
- `npx tsc --noEmit`: 25 errors (the baseline), none in the files of this plan. ESLint on the four files: clean.
- `tests/dispatch-board.test.tsx`, `tests/gnet-push-status-block.test.tsx` and `tests/gnet-push-marker.test.tsx` are untouched.
- No `gps_` column and no GNet location call is named in the three components.

## Not proven without a browser (for plan 101-12)

- The line at the end of the "GNet status delivery" field: wrapping, spacing and how the amber text reads, at desktop and phone width.
- The chip in the narrow board column at desktop and phone width. A card with three flags in front of it (for example Cash, GNet, GNet push failed) puts "No position" into the "+N" chip, whose title names it.
- The reason is in the chip title, which a touch screen does not show; the booking view line says it.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None.

## User Setup Required

None.

## Next Phase Readiness

The screen parts of D-30 and D-31 are built. With the switch off the office sees no difference.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*

## Self-Check: PASSED

The two new files, the two changed components and this summary exist; commits `e56efcf8`, `283e7205`, `9fe3687e`, `b05b9ef4`, `e9accb6f` and `14c341ba` are in the log.
