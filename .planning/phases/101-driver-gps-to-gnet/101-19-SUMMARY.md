---
phase: 101-driver-gps-to-gnet
plan: 19
subsystem: security
tags: [driver, geolocation, driver-position, privacy, react-hook, gap-closure, tdd]

requires:
  - phase: 101-driver-gps-to-gnet
    provides: "101-06: useDriverPosition; 101-07: the status line; 101-17: the answers of the position route; 101-18: the give-up, the hidden-page rules, the repeated report"
provides:
  - "A seventh sentence, state waiting: the phone has a position and the server does not pass it on yet"
  - "Two refused sends in a row leave Sharing"
  - "The first usable fix after a give-up is sent at once"
  - "A permanent stop belongs to the trip token it was given for"
  - "The minute for a first usable fix runs again when the watch is registered again"
affects: [101-21, 101-23]

actuals:
  tokens: 8166
  tasks: 4
  commits: 8
commits: 8
plan_head_before: af27badaef9c7ec6db041ca5c0551d82a4a6d49d
plan_head_after: c7b4e636d500ed8b625312112743a2bac8b62aae

tech-stack:
  added: []
  patterns:
    - "The line follows what the server did with the positions: counts that only an accepted position resets"
    - "A permanent stop is stored as the key it was given for, not as a flag"

key-files:
  created: []
  modified:
    - "app/(internal)/driver/trip/[token]/useDriverPosition.ts"
    - "app/(internal)/driver/trip/[token]/PositionStatusLine.tsx"
    - tests/use-driver-position.test.tsx
    - tests/driver-position-line.test.tsx

key-decisions:
  - "A wait after a run of two refused sends reads waiting, not sharing (the plan's decision 3 and its must-have 3 disagreed)"
  - "The first-fix minute runs again each time the watch is registered again after a refusal (ordered by the orchestrator)"
  - "411 stays in the test table of refusals as a harmless row: the route never answers it"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "While the server answers wait, the driver reads that his position is not shared yet"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (a position our server does not pass on yet); tests/driver-position-line.test.tsx"
        status: pass
    human_judgment: false
  - id: D2
    description: "A run of refused sends leaves Sharing"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (a run of refused sends)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A stop is kept per token; token change and strict mode are pinned"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (another token and strict mode)"
        status: pass
    human_judgment: false
  - id: D4
    description: "A watch registered again that gives no usable fix ends as unavailable after a minute"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (Location allowed again on a phone that gives no usable fix)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The amber waiting line on a real phone at 360 px, and what real browsers do with a watch registered again"
    verification: []
    human_judgment: true
    rationale: "No browser and no phone: geolocation, visibility and fetch are stubs in jsdom."

duration: 9min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 19: The line says what happens to the positions Summary

**The driver's status line now has a `waiting` sentence for positions the server does not pass on, leaves "Sharing" after two refused sends, and drops an outdated problem once a recovered phone is answered.**

No request was sent to GNet, no dev server ran and no browser was used.

## Performance

- **Duration:** about 9 min
- **Started:** 2026-12-23T01:47:31Z
- **Completed:** 2026-12-23T01:56:48Z
- **Tasks:** 3 of the plan and 1 ordered addition
- **Files modified:** 4

## Task Commits

1. **Task 1 (tracer): state waiting, send on recovery** - `57e36be7` (test), `a7d5b9b0` (security)
2. **Task 2: a run of refused sends** - `f19df391` (test), `721e1598` (security)
3. **Task 3: the stop per token** - `d2bb5914` (test), `08a0c120` (security)
4. **Addition: the minute runs again** - `b817a070` (test), `c7b4e636` (security)

Each test commit was run and seen failing first (15, 11, 2 and 3 failures). Green from the start, as missing guards: the plain token-change case, the strict-mode case, the two "a wait does not overwrite a give-up" cases, the fix that arrives while the tick waits for a fresh one, and two cases of the addition (usable fix inside the minute, no timer left). The tracer check passed again after its commit.

## The seven shown states

| State | Meaning | Style |
|-------|---------|-------|
| `starting` | no position accepted yet, nothing known to be wrong | calm |
| `sharing` | the server accepts the positions | calm |
| `waiting` | the phone has a position, the server does not pass it on yet | amber |
| `denied` | the phone refused Location | amber |
| `unavailable` | the phone has no usable position | amber |
| `paused` | the screen came back after sharing or offline | calm |
| `offline` | no usable answer, or the sends are refused | amber |

`off` shows no line.

## Answer of the route to a position, and the state

Two counts per activation, waits and refused sends, reset only by `accepted`.

| Answer | State |
|--------|-------|
| `accepted` | `sharing` |
| `wait`, nothing accepted yet, a short retry follows | `starting` |
| `wait`, nothing accepted yet, no retry left | `waiting` |
| `wait`, first since the last accepted, fewer than 2 refused | `sharing` |
| `wait`, second or later, or after 2 refused | `waiting` |
| refused (429, 403, 413, 408, other 400), first | unchanged |
| refused, second or later | `offline` |
| no usable answer (failed, 5xx, cut off) | `offline`; counts unchanged |
| `closed`, `unavailable`, `invalid_token` | hook stops, as before |

An answer to a position sent before a give-up changes nothing, as before. An answer to a state report changes nothing except to stop.

## Tests changed deliberately

| File | Pin | Before | Now |
|------|-----|--------|-----|
| `driver-position-line` | `exports the six sentences as one map...` | six | seven (renamed); `waiting` added to the sentences and to the problem states |
| `use-driver-position` | `tries again after 5 seconds while the route says wait...`, last line | `starting` | `waiting`; timings unchanged |
| `use-driver-position` | `turns paused into %s on wait...` | name only | renamed `reads %s after a return answered wait...`; expectations unchanged |
| `use-driver-position` | `afterEach` address check | the one position path | `allowedUrls`, reset to that path before every case; only the token cases add the second token's path |
| `use-driver-position` | `registers the watch once more on each return...` (**not named by the plan**) | third watch silent for 300 s | the third watch answers with a refusal first; a silent one now ends as `unavailable` |

`skips one send on %s %s...`, `turns offline into %s on wait...`, the two `stops for good` cases and the imports case pass unedited.

## Addition ordered by the orchestrator

After a refusal the start timer was cleared and never armed again, so a driver who then allowed Location on a phone with approximate positions only stayed on "Location is off" (gap noted in 101-18-SUMMARY). Now `onVisibility` arms `awaitFirstFix()` when it registers the watch again. `awaitFirstFix()` clears the running timer first, so there is one timer and the minute counts from the last return.

## Deviations from Plan

**1. [Rule 1 - Bug] A wait after two refused sends would have read "Sharing" again**
- **Found during:** Task 2
- **Issue:** decision 3, read literally, gives `sharing` for accepted, refused, refused, wait. Must-have 3 says a run of sends without accepted cannot leave "Sharing" on screen.
- **Fix:** `sharing` on the first wait only while fewer than 2 sends were refused; else `waiting`. One case pins it.
- **Commits:** `f19df391`, `721e1598`

**2. One more existing case changed than the plan named** (last row of the table above), a result of the ordered addition.

The 411 row of the plan's table is kept: harmless, the route never answers 411.

**Total deviations:** 1 auto-fixed bug, 1 ordered addition. **Impact:** hook, status line and their tests only.

## Verification

- `use-driver-position`, `driver-position-line`, `stop-marks-ui`, `driver-trip-test-mark`, `admin-no-hardcoded-colors`, `driver-trip-screen`: 6 files, 461 tests passed. `grep -rl` for the hook and the line lists only files of this set.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the trip screen folder or the two tests. ESLint clean.
- Verify skill steps 1 to 5: PASS. Browser step skipped (the plan allows no dev server).
- The rules module, the route and `TripScreen.tsx` are not touched; no console call and no coordinate in the hook or the line.

## Provisional owner choices

- New sentence, word for word: "Your phone has a position, but it is not shared with the partner yet. There is nothing to change on your phone. Sharing starts by itself."
- It is shown in the amber problem style, after the six short retries (about 30 s) while the office says wait, or after two waits in a row.
- Two refused sends in a row show the existing sentence "No connection to the office, so your position is not shared right now. It starts again by itself."
- "Sharing your position with the partner" is unchanged (review C-IN-08 accepted).
- One minute without a usable fix after a return from a refusal shows the existing "Your phone has no position right now..." sentence and tells the office "no position".

## Limits kept from the plan's decisions

- After a give-up in an activation that had an accepted position, a first `wait` reads `sharing`, although nothing was accepted since the give-up (decision 3).
- If the first send after a recovery is refused, the old "no position" or "Location is off" sentence stays until the next send, about 30 s (a first refusal leaves the state).

## For plan 101-21

`PositionStatusLine.tsx` now has seven sentences and four problem states (`denied`, `unavailable`, `offline`, `waiting`). Only the sentence and the set entry were added; the live region is as it was. The union `DriverPositionState` is exported from the hook.

## For plan 101-23 (check on real phones)

- The amber "not shared with the partner yet" line at 360 px: it is three or four lines long.
- When the office cannot pass positions on, the driver reads that sentence after about half a minute; he has nothing to do.
- If the office refuses two sends in a row, the driver reads "No connection to the office..." until a send is accepted.
- Refuse Location, allow it in the settings and return: with precise positions sharing starts; with approximate ones only, the screen says "no position" after a minute and the office is told so.
- Refuse Location, return without allowing it: the screen should still say "Location is off" after more than a minute. It will say "no position" if that phone's browser does not answer the new watch with a refusal. A phone set to "ask every time" with the question left open for a minute will do the same. After that, further returns do not register the watch again.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

Ready for 101-20. STAT-08 is also declared by plans 101-20 to 101-23 and is not marked complete here.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*

## Self-Check: PASSED

- Files present: the hook, the status line and both test files.
- Commits present: `57e36be7`, `a7d5b9b0`, `f19df391`, `721e1598`, `d2bb5914`, `08a0c120`, `b817a070`, `c7b4e636`.
