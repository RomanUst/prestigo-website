---
phase: 101-driver-gps-to-gnet
plan: 18
subsystem: security
tags: [driver, geolocation, driver-position, privacy, react-hook, gap-closure, tdd]

requires:
  - phase: 101-driver-gps-to-gnet
    provides: "101-06: useDriverPosition; 101-07: the status line and its sentences; 101-17: the answers of the position route, 408 included"
provides:
  - "A phone without a usable fix gives up as unavailable after 60 seconds and dispatch gets the reason"
  - "Errors of a hidden page are not counted; paused only after sharing or offline"
  - "A state report is repeated until the route answers accepted"
affects: [101-19, 101-23]

actuals:
  tokens: 6564
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 37bc61673230f554aff945ad1900e237fe7f35f5
plan_head_after: 89f58067a8d73085546d8b780945aa5762ec894e

tech-stack:
  added: []
  patterns:
    - "A condition that raises no error is caught by time: one timer per activation, cleared by the first good result"
    - "An unsent message is kept until the receiver says it took it, and dropped when the sender's facts have moved on"

key-files:
  created: []
  modified:
    - "app/(internal)/driver/trip/[token]/useDriverPosition.ts"
    - tests/use-driver-position.test.tsx

key-decisions:
  - "A minute without a usable fix, or a held fix older than 60 seconds at send time, is the same give-up as two errors"
  - "A state report counts as taken only on accepted; wait, 408, 429, 5xx and a lost request are repeated at the send pace"
  - "A usable fix or a later failure of another kind drops a report that is queued, on its way or waiting"
  - "Errors of the one-shot fix that arrive while the page is hidden are not counted either (not only watch errors)"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "A phone that gives no fix the route would take says unavailable within about a minute and reports it once"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (a phone that gives no fix the route would take)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A hidden page is not counted against the phone; paused is shown only after sharing or offline"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (a hidden page says nothing about the phone)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A report the route has not taken is repeated every 30 seconds until accepted, reading nothing from the phone"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/use-driver-position.test.tsx (a report the route has not taken)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Real phones behave as the stubs assume: approximate positions, hidden page, return from another app"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "No browser and no phone: geolocation, visibility and fetch are stubs in jsdom."

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 18: The phone says when it has no position Summary

**The phone hook now gives up as `unavailable` after a minute without a usable fix, ignores what a hidden page is told, and repeats a "denied" or "unavailable" report until the route answers `accepted`.**

No request was sent to GNet, no dev server ran and no browser was used.

## Performance

- **Duration:** about 5 min from the start record to the last code commit
- **Started:** 2026-12-23T01:40:49Z
- **Completed:** 2026-12-23T01:45:56Z
- **Tasks:** 3
- **Files modified:** 2

## Task Commits

1. **Task 1 (tracer): give up without a usable fix** - `b790bb54` (test), `a250d545` (security)
2. **Task 2: hidden page, paused only after sharing** - `1ff19286` (test), `a1b53588` (security)
3. **Task 3: the report is repeated** - `bafc9173` (test), `89f58067` (security)

TDD: each test commit was run and seen failing first (Task 1: 10 of 87; Task 2: 5 of 152 over two files; Task 3: 13 of 113). The tracer check (automated verify only) passed again before Task 2.

## What makes the hook give up as unavailable

1. Two errors in a row (unchanged; also no geolocation or a watch that throws, at once).
2. **New:** no usable fix in the first 60 s of an activation (the start timer). Hidden at that moment: nothing is decided, 60 s more.
3. **New:** the newest usable fix is older than 60 s when it would be sent, after the fresh-fix attempt. Hidden: nothing is decided.

## Timings

- Start timer: 60 s, one per activation; cleared by the first usable fix, a refusal of Location and the stop.
- Age bound: 60 s (`POSITION_MAX_FIX_AGE_MS`); exactly 60 000 ms is still sent, 60 001 ms gives up.
- Report retry: every 30 s plus 0 to 3 s, never while hidden. A return to the screen or `online` sends it at once and the pace starts again from that answer. While the position loop runs, the report goes with its next tick.

## Tests changed deliberately

All in `tests/use-driver-position.test.tsx`.

| Case | Before | Now |
|------|--------|-----|
| `never sends %s` (five rows) | no request at all after 60 s | no request before 60 000 ms; at 60 000 ms `unavailable` and the one report, no position body |
| `sends a report that found no connection once more when the connection returns` | one request in 120 s without an event | waits 10 s, `online` sends it at once, nothing more follows in 120 s |
| `changes nothing on wait and starts no short retry` (renamed: `..., starts no short retry and sends the report again at the normal pace`) | one request in 120 s | one before 30 s, five after 120 s, state still `denied` |
| `keeps nothing over a stop: the next activation waits for a new fix` (**not named by the plan**) | one request in total | the first position, then `{state: 'unavailable'}` from the second activation; still no position of the old one |

The case `gives a silent fresh fix 12 seconds and never sends a fix older than 60 seconds`, the unmount and inactive cases and `is dropped once the phone has a position again...` pass unedited.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] A one-shot fix that fails while the page is hidden was still counted**
- **Found during:** Task 2
- **Issue:** the plan names the watch only; an error callback of the one-shot fix after the page was hidden still counted and could give up.
- **Fix:** both callbacks use `tellsAboutPhone(code)`.
- **Commits:** `1ff19286`, `a1b53588`

**2. [Rule 1 - Bug] Keeping every unaccepted report would have repeated out-of-date ones**
- **Found during:** Task 3
- **Issue:** a report on its way or queued when the phone got a usable fix, or failed in another way, would have been kept and sent after the facts had changed.
- **Fix:** `sending` tracks the report on its way; `keep` drops a queued or waiting report; `sendReport` keeps one only if it is still the current one.
- **Commit:** `89f58067`

**3. One more existing case changed than the plan named** (last row of the table above). It follows from must-have 2 (one start timer per activation), so the Task 1 criterion "only the one table changed" is not met.

**4. Quality gate timing.** The `verify` skill ran once, before the last code commit, over the whole plan diff (PASS). The code commits of Tasks 1 and 2 had tests and lint only.

**Total deviations:** 2 auto-fixed (1 missing critical, 1 bug), 2 notes. **Impact:** hook and its test only.

## Verification

- `use-driver-position`, `driver-position-line`, `stop-marks-ui`, `driver-trip-test-mark`, `admin-no-hardcoded-colors`: 5 files, 245 tests passed. `grep -rl useDriverPosition tests/` lists only the first.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the hook or its test. ESLint clean.
- The hook's only project import is still the pure rules module and it has no console call (the existing case). No commit touches the rules module, the status line or the trip screen.

## Provisional owner choices

- A phone that gives only approximate positions shows the existing sentence "Your phone has no position right now. Sharing starts again by itself when it has one. Your trip steps work as usual." after 60 seconds and is reported to the office as "no position". No sentence of its own about Precise Location was built.
- Errors a hidden page gets are not counted (a refusal of Location is).
- "Sharing was paused while this screen was off or another app was open. Starting again…" is shown only after sharing (or "no connection").
- A report that was not taken is repeated every 30 seconds until it is, also when the refusal is permanent.

No new or changed on-screen sentence in this plan.

## For plan 101-19

The hook is `app/(internal)/driver/trip/[token]/useDriverPosition.ts`. Inside the one effect:

| Name | What it is |
|------|------------|
| `timer`, `clearTimer()`, `schedule(delay)` | the single send and retry chain |
| `startTimer`, `clearStartTimer()`, `awaitFirstFix()`, `FIRST_FIX_LIMIT_MS` | the 60 s start timer |
| `phoneGaveUp(off)`, `gaveUp` | the give-up (drops the fix, sets the state, queues one report); also called from `sendPosition` for an old fix |
| `reported`, `toReport`, `sending`, `unsent` | the report: known, queued, on its way, waiting for its retry |
| `sendReport(off)` | keeps the report unless the answer is `accepted`, a stop word, or it is out of date |
| `keep(position)` | a usable fix: clears the start timer, `denied`, and every report not yet taken |
| `run(positionDue)` | `sent` and `reportSent` decide whether the next run is scheduled, also with the loop off |
| `tellsAboutPhone(code)` | false for an error other than a refusal while hidden |

- There is no flag "the phone has given up". `keep` clears `denied` and may clear `reported`, so read what you need **before** calling it (decision 5 of 101-19).
- `onVisibility` sets `errorsInRow = 0` and turns only `sharing` / `offline` into `paused`. The existing case `turns paused into starting on wait` now never passes through `paused` and still holds.
- `readAnswer` is unchanged: a 408 is `skipped`. For a report that already means "repeat"; for a position it stays `skipped` and is yours to count (orchestrator decision). No 411 case was added here.

## Not proven without a phone (for plan 101-23)

- Whether a hidden page gets watch errors at all.
- What an iPhone with Precise Location off, or an Android phone in network-only mode, really reports.
- The return from a navigation app after more than a minute: the held fix is old, so if the one fresh fix is coarse or silent, the hook gives up at once. The driver reads "no position" and the office is told so until the next accepted position. This follows decision 1 of the plan.
- A report refused for good (for example "Invalid payload") is repeated every 30 s for the whole window.

## Open gap found (not fixed, outside the plan's decisions)

After a refusal of Location the start timer is cleared and not armed again. If the driver then allows Location and the phone gives **only approximate** positions, the screen stays on the "Location is off" sentence and the office keeps "refused". No error arrives and no fix is usable, so nothing moves it. Decision 2 of this plan (one timer per activation) rules out arming it again here, and decision 5 of 101-19 covers usable fixes only. A small follow-up would arm `awaitFirstFix()` when the watch is registered again.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

Ready for 101-19; the hook type-checks and its tests pass. STAT-08 is shared by several plans of this phase and is not finished by this one.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*

## Self-Check: PASSED

- Files present: the hook and `tests/use-driver-position.test.tsx`.
- Commits present: `b790bb54`, `a250d545`, `1ff19286`, `a1b53588`, `bafc9173`, `89f58067`.
