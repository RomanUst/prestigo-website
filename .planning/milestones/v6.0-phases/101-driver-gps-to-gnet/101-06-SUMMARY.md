---
phase: 101-driver-gps-to-gnet
plan: 06
subsystem: ui
tags: [driver, geolocation, wake-lock, driver-position, privacy, react-hook, tdd]

requires:
  - phase: 101-driver-gps-to-gnet
    provides: "101-03: the pure rules module (bounds, intervals, window statuses, body schema); 101-05: the position route and its answers"
provides:
  - "useDriverPosition({token, enabled, status}): the only code of the app that watches the phone's position"
  - "Seven states for the status line of the trip screen"
affects: [101-07, 101-10, 101-12]

actuals:
  tokens: 11476
  tasks: 3
  commits: 7
commits: 7
plan_head_before: e13fb2abb74a8b8fd51a112981fcd0127e492cfc
plan_head_after: c3d9ebce330d0673e6c18b4ef889298892d08cd6

tech-stack:
  added: []
  patterns:
    - "One effect owns one activation of the hook; its cleanup is the stop"
    - "A chain of single timers, so the random part of the interval is drawn again every time"

key-files:
  created:
    - "app/(internal)/driver/trip/[token]/useDriverPosition.ts"
    - tests/use-driver-position.test.tsx
  modified: []

key-decisions:
  - "A fresh fix that stays silent for 12 seconds counts like a timeout error, except while the page is hidden"
  - "When the phone says no position (two errors in a row) the held fix is dropped, so only a new one is sent"
  - "A state report that found no connection is sent once more; a new fix makes it obsolete"
  - "An accepted answer to a position sent before the phone gave up does not turn the state back to sharing"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "Outside the window or with the feature off the hook reads no browser API, adds no listener, sets no timer and sends nothing"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (outside the window)"
        status: pass
    human_judgment: false
  - id: D2
    description: "First fix at once, then every 30 s plus 0 to 3 s, one request at a time, a fresh fix when the held one is older than 20 s, none older than 60 s"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (from the first fix; the pace and the fresh fix; hidden, back to the foreground, back online)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Screen wake lock asked on start and on each return, released on stop; missing or refused changes nothing"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (the screen wake lock)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Every failure of the phone, the network or the route ends in one named state; denied and unavailable are reported without coordinates"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (Location refused; no position; what the route and the network answer; state report)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The hook behaves this way on a real phone: prompt, hidden or locked screen, wake lock, battery"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "Geolocation, wake lock and visibility are mocks in every test; the hook is not mounted until plan 101-07. Deploy-day list of plan 101-12."

duration: 10min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 06: The phone hook Summary

**`useDriverPosition` watches the phone only while a trip is on its way, sends the newest fix to the position route every 30 to 33 seconds, stops completely at the end of the window and ends every failure in one of seven named states.**

The hook is not mounted anywhere yet: plan 101-07 wires it into the trip screen.

## Performance

- **Duration:** about 10 min
- **Completed:** 2026-12-23T00:03Z
- **Tasks:** 3
- **Files:** 2 new

## Task Commits

1. **Task 1 (tracer): first fix, sharing, clean stop** - `f9625f40` (test), `52472506` (security)
2. **Task 2: pace, fresh fix, foreground, wake lock** - `ee45007f` (test), `04087511` (security)
3. **Task 3: error states, reports, answers of the route** - `3ac3cbf6` (test), `60f4e82c` (test, three edge cases), `c3d9ebce` (security)

TDD: each test commit was run and seen failing before the code (Task 1: the module did not exist; Task 2: 18 of 37; Task 3: 31 of 72, then 3 of 75). The tracer gate (automated verify only) passed again before Task 2.

## Signature and states (for plan 101-07)

```ts
useDriverPosition({ token, enabled, status }): { state: DriverPositionState }
```

`enabled` is the server's prop (GNet booking and switch on); `status` is the view's booking status.

| State | Meaning |
|-------|---------|
| `off` | not enabled, outside `en_route` / `on_location`, or stopped by the route. Nothing is watched or sent |
| `starting` | watching; no position accepted yet |
| `sharing` | the last word was that a POSITION was accepted |
| `denied` | Location is refused |
| `unavailable` | the phone gives no position (two errors in a row), has no geolocation, or refuses the watch |
| `paused` | the page was hidden and is back; cleared by the next accepted position |
| `offline` | the last position got no usable answer |

The hook calls `router.refresh()` only on `invalid_token`.

## Options and timings

- Watch: `{ enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 }`
- One-shot fix: `{ enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }`, hard cap 12 s
- Interval: 30 s plus 0 to 3 s, drawn for each send
- Fresh fix when the held one is older than 20 s; a fix older than 60 s is never sent
- A request is given up after 10 s
- After `wait`, before the first accepted position: 5 s, at most six times per activation

## What each answer does

| Answer to a position | The hook |
|----------------------|----------|
| 200 `accepted` | `sharing`, normal pace |
| 200 `wait` | goes on; `paused` / `offline` become `sharing` or `starting`; short retry as above |
| 200 `closed` | stops until the status has left the window |
| 200 `unavailable` | stops for the life of the component |
| 400 `invalid_token` | stops for the life of the component, one `router.refresh()` |
| 429, 400 other, any other 4xx | skips this send, state unchanged |
| fetch fails, 10 s abort, 5xx, a 200 without a known word | `offline`, goes on |

The answer to a state report changes nothing unless it stops the hook.

## Verification

- `use-driver-position`, `gnet-position`, `stop-marks-ui`, `admin-no-hardcoded-colors`, `driver-trip-test-mark`: 5 files, 383 tests passed (75 of them new).
- `npx tsc --noEmit`: 25 errors, the baseline, none in the hook or its test. ESLint clean on both files.
- The hook imports `react`, `next/navigation` and `lib/gnet-position-rules` only (a test and the plan's grep).

## Provisional owner choices

- A refused body skips one send instead of stopping.
- The watch is registered again only on a return to the foreground.
- An HTTP 5xx reads as offline.
- Up to six 5-second retries while the route answers `wait` before the first accepted position.
- A silent fresh fix (12 s) counts as a timeout.
- A lost state report is sent once more on the next send, the return of the connection or the return to the screen.
- The screen is kept awake for the whole window, also while Location is refused.

No new on-screen sentence in this plan.

## Not proven without a phone (for plan 101-12)

- The permission prompt: after "On my way", on opening a trip already inside the window, in iOS Safari, the installed iOS app and Android Chrome. The hook assumes the prompt itself does not hide the page.
- What the browser really does when the page is hidden or the screen is locked, and that positions resume on return.
- Coming back from the phone settings after allowing Location: the watch is registered again and works.
- The wake lock on a real device (installed iOS app needs iOS 18.4).
- A car that stands still: whether the watch reports timeouts often enough to show `unavailable` although the one-shot fix works.
- Battery after a 30-minute approach.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] A state report lost to a dead connection was never sent again**
- **Found during:** Task 3
- **Issue:** a refused Location kills the watch, so a failed report would leave dispatch with silence and no reason (D-28).
- **Fix:** the report is kept and sent once more on the next send, `online` or return; a new fix drops it. No timer of its own.
- **Commit:** `c3d9ebce`

**2. [Rule 1 - Bug] A fresh fix silent only because the page was hidden would count against the phone**
- **Found during:** Task 3
- **Issue:** the 12 s cap runs on while the page is hidden, where no browser delivers a position.
- **Fix:** such a silence is not counted.
- **Commit:** `c3d9ebce`

One Task 2 case changed in Task 3: two silent fresh fixes in a row now also send the `unavailable` report, so the case counts position bodies only and pins the report.

**Total deviations:** 2 auto-fixed (1 missing critical, 1 bug). **Impact:** both inside the hook; no other file.

## Issues Encountered

- A request still open at the moment of a return to the foreground is not doubled: the send "at once" is skipped and the normal pace goes on.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

Ready for 101-07 (the status line and the wiring into the trip screen). STAT-08 is shared by several plans of this phase and is not finished by this plan.

## Self-Check: PASSED

- Files present: `app/(internal)/driver/trip/[token]/useDriverPosition.ts`, `tests/use-driver-position.test.tsx`.
- Commits present: `f9625f40`, `52472506`, `ee45007f`, `04087511`, `3ac3cbf6`, `60f4e82c`, `c3d9ebce`.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*
