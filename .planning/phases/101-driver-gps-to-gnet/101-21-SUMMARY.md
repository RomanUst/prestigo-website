---
phase: 101-driver-gps-to-gnet
plan: 21
subsystem: ui
tags: [driver, accessibility, driver-position, live-region, geolocation, react, gap-closure, tdd]

requires:
  - phase: 101-driver-gps-to-gnet
    provides: "101-07: the status line on the trip sheet; 101-18: the report and the give-up; 101-19: seven sentences and the first-fix minute on a re-registered watch"
provides:
  - "One role=status element mounted for the life of the trip sheet of a partner trip with sharing on, empty and without a footprint at off"
  - "After a refusal of Location, the first-fix minute ends as unavailable only if the new watch delivered a fix (ordered by the orchestrator)"
affects: [101-23]

actuals:
  tokens: 5256
  tasks: 3
  commits: 6
commits: 6
plan_head_before: a9bf7f4efbb1568bd91fccc5b66421497abff6a8
plan_head_after: bcfc8789ebcd560730d9866b07e2c9508a73593e

tech-stack:
  added: []
  patterns:
    - "A live region is mounted before it has anything to say; empty, it is taken out of the flow and clipped, never display:none"

key-files:
  created: []
  modified:
    - "app/(internal)/driver/trip/[token]/PositionStatusLine.tsx"
    - "app/(internal)/driver/trip/[token]/TripScreen.tsx"
    - "app/(internal)/driver/trip/[token]/useDriverPosition.ts"
    - tests/driver-position-line.test.tsx
    - tests/use-driver-position.test.tsx

key-decisions:
  - "The status line gets the same enabled value as the hook and keeps one element in the tree for off and for a sentence"
  - "After a refusal, silence leaves Location is off; only a delivered fix turns it into no position (ordered by the orchestrator)"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "The status region exists before its first sentence and is the same node afterwards"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-position-line.test.tsx (the live region is on the sheet before its first sentence)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The empty region is out of the flow and still in the accessibility tree; nothing is rendered without sharing"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-position-line.test.tsx (the status line: one sentence per state)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A silent watch after a refusal keeps denied and sends no new report; a coarse fix ends it as unavailable"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (Location allowed again on a phone that gives no usable fix)"
        status: pass
    human_judgment: false
  - id: D4
    description: "A screen reader speaks the first sentence, and the empty region adds no gap on a real phone"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "jsdom only: no screen reader, no layout, no real permission prompt."

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 21: The status region exists before its first sentence Summary

**The driver's status line is now one `role="status"` element mounted with the trip sheet, so a screen reader can announce its first sentence; and a silent phone after a refusal of Location stays on "Location is off".**

No request was sent to GNet, no dev server ran and no browser was used.

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-23T02:05:00Z
- **Completed:** 2026-12-23T02:09:03Z (last code commit)
- **Tasks:** 2 of the plan and 1 ordered addition
- **Files modified:** 5

## Task Commits

1. **Task 1 (tracer): the region is on the sheet first** - `e6773816` (test), `f48c63bb` (fix)
2. **Task 2: the empty region has no footprint** - `e08f2e04` (test), `912f3f38` (fix)
3. **Addition: silence after a refusal** - `db037fce` (test), `bcfc8789` (fix)

Each test commit was run and seen failing first (6, 8 and 3 failures). The tracer check (automated verify only) passed again before Task 2.

## The status line

Props: `enabled: boolean` (new), `state: DriverPositionState`. `TripScreen` passes `positionSharing === true && completedAt === null`, the value the hook gets.

| Case | Rendered |
|------|----------|
| not enabled (site or manual trip, switch off, completed) | nothing, whatever the state |
| enabled, `off` | one `div` with `role="status"`, `data-testid="driver-position-line"`, `data-state="off"`, no child; absolute, 1 px by 1 px, clipped, no padding, no border |
| enabled, any other state | the same element with the icon and the sentence, styled as before |

## Addition ordered by the orchestrator

The first-fix minute that 101-19 arms again after a refusal turned `denied` into `unavailable` also when the phone was only silent (for example an open "ask every time" question). Now the hook notes whether the watch registered last delivered any fix (`watchGaveFix`, reset on every registration). When the minute ends:

- after a refusal, with a fix delivered (coarse counts; a usable one ends the minute earlier): `unavailable`, one report;
- after a refusal, with nothing delivered: the state stays `denied`, no new report, no timer left;
- without a refusal: as before.

## Tests changed deliberately

`tests/driver-position-line.test.tsx`:

| Case | Before | Now |
|------|--------|-----|
| `before "On my way" there is no line and no watch` (renamed `... the line is empty and there is no watch`) | no element | the region, empty, `data-state="off"` |
| `stops at once when "Passenger on board" is confirmed...` (two places) | no element | the region, empty |
| `follows the view again once it has moved on...` | no element, later "an element" | the region, empty, later `starting` with its sentence |
| `starts at once when "On my way" is confirmed...` (not named by the plan; tighter) | "an element" | `data-state="starting"` |
| `is off once the completed screen shows` (not named by the plan; added line) | line not checked | no element |
| `off renders nothing` | state only | split: nothing when not enabled; the empty region when enabled |
| the sentence, calm, problem and token cases | `state` only | also `enabled` |

`without the prop there is no line and the phone is not read at all` is unchanged.

`tests/use-driver-position.test.tsx` (the addition):

| Case | Before | Now |
|------|--------|-----|
| `gives up a minute after the watch is registered again when it gives %s` | two rows: coarse fixes, nothing at all | coarse fixes only (renamed); "nothing at all" is its own case and expects `denied` |
| `keeps one timer over several returns...` | silent after the second return | a coarse fix after the second return; expectations unchanged |

## Deviations from Plan

**1. Two new cases of Task 1 were corrected in the `fix` commit** (`f48c63bb`). The mutation observer's callback had consumed the records, and the same-node case skipped the refreshed `en_route` view. After the correction the component from before the change still failed six cases.

**2. `enabled` was added to the existing component-only cases in Task 1, not Task 2**, so the file stayed green and type-correct after Task 1.

**3. Ordered addition.** It changes `useDriverPosition.ts`, which the plan leaves alone. The plan's third check of Task 2 (no `(101-21)` commit touches the hook, an admin component or `lib`) was empty after Task 2 and now lists `bcfc8789`. The other two paths are still untouched.

**Total deviations:** 1 ordered addition, 2 notes. No auto-fixed issue.

## Verification

- The ten test files of Task 2: 630 tests passed. `grep -rl` for the line and the trip screen lists only files of this set.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the touched files. ESLint clean.
- `verify` steps 1 to 5 before the code commits: PASS. Browser step skipped (no dev server).
- One line of `TripScreen.tsx` changed. No new or changed sentence.

## Provisional owner choices

- The status region is mounted, empty, on every partner trip while the switch is on, also before "On my way" and after "Passenger on board".
- The chip of the dispatch board keeps one label with the reason in its title.
- After a refusal, a phone that gives nothing at all keeps "Location is off" and dispatch keeps "refused" (ordered by the orchestrator).

## Not proven without a phone (for plan 101-23)

- VoiceOver and TalkBack speaking the first sentence, also when it is "Location is off...".
- The empty region adding no gap on the sheet at 360 px.
- Refuse Location, return without allowing it, wait more than a minute: the screen should still say "Location is off". This replaces the note of 101-19 that a silent watch would read "no position".
- Unchanged path: two watch errors of code 2 or 3 in a row still turn "Location is off" into "no position". A browser with Location allowed but no signal raises these by itself after the 30 s watch timeout.

## Limit kept

A permission question answered later than a minute on a phone that then gives only approximate positions stays on "Location is off" until the next return to the screen, which arms the minute again.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

Ready for 101-22.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*

## Self-Check: PASSED

- Files present: the status line, the hook and both test files.
- Commits present: `e6773816`, `f48c63bb`, `e08f2e04`, `912f3f38`, `db037fce`, `bcfc8789`.
