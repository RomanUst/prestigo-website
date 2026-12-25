---
phase: 101-driver-gps-to-gnet
plan: 20
subsystem: api
tags: [admin, dispatch, driver-position, gnet, gap-closure, tdd]

requires:
  - phase: 101-driver-gps-to-gnet (plans 08 and 09)
    provides: lib/gnet-position-info.ts, the booking-view line and the board chip
  - phase: 101-driver-gps-to-gnet (plan 15)
    provides: migration 123 with gps_last_error always the newest code
provides:
  - "not_shared decided by the phone's last word (gps_phone_state) alone"
  - "the silence of 'none for N min' counted from the start of the current assignment too"
  - "booking_source declared in the booking prop of the push block and required by the position line and the chip"
affects: [101-23]

actuals:
  tokens: 5127
  tasks: 3
  commits: 6
commits: 6
plan_head_before: c90fda721d6f95a5490151e73c555b370a4c1176
plan_head_after: 834582181865bb798da135c126a30e1882710511

tech-stack:
  added: []
  patterns:
    - "A prop type is pinned by booking objects typed without a cast, with ts-expect-error for the shape that must not compile"

key-files:
  created: []
  modified:
    - lib/gnet-position-info.ts
    - components/admin/gnet/GnetPushBlock.tsx
    - components/admin/gnet/GnetPositionLine.tsx
    - tests/gnet-position-info.test.ts
    - tests/gnet-position-line.test.tsx
    - tests/gnet-push-status-block.test.tsx

key-decisions:
  - "not_shared follows gps_phone_state alone; the time of the phone state is no longer read"
  - "The silence counts from the latest of the last delivery, EN_ROUTE's delivery and the current assignment's created_at"
  - "booking_source is a required key of both booking prop types"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "A refusal or a missing position reported just before a late delivery stamp reads not_shared for as long as no position is accepted again (review C-WR-05)"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-info.test.ts (reported just before the delivery was stamped; says not shared when the phone refused Location, also just after a position reached GNet)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A driver put on a trip that is on its way reads 'waiting for the first position' and raises no chip for two minutes (review C-WR-04)"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-info.test.ts (a driver put on the trip that is already on its way; gives a driver put on the trip inside the window his own two minutes)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The newest stored failure code is what the summary tells (office side of plan 101-15)"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-info.test.ts (the newest failure code, as the database stores it since plan 101-15)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The push block's booking prop names booking_source; leaving it out no longer compiles (review C-IN-05)"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-line.test.tsx (the booking prop, exactly as it is declared)"
        status: pass
      - kind: other
        ref: "npx tsc --noEmit (25 baseline errors, no unused ts-expect-error mark)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The changed select and both rules on the real database after migration 123"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "Tests use a double of the service client. No query was run against a database."

duration: 4min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 20: The Office Line Says What Is True Summary

**Dispatch now reads "not shared" by the phone's last word, gives a driver put on a running trip his own two minutes before "none for N min", and the push block's prop type names the booking source the position line needs.**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-23T01:58:51Z
- **Completed:** 2026-12-23T02:02:21Z
- **Tasks:** 3
- **Files modified:** 6

## The rule of each state, as it is now

The window rules (booking status, GNet record, ledger) are unchanged from 101-08. For an open window, in this order:

| Condition | Result |
|-----------|--------|
| facts not readable | `unknown` |
| stored phone state is `denied` or `unavailable` (no time is compared) | `not_shared` |
| last delivery at most 120 s ago | `arriving` |
| no time to count from (no delivery, no EN_ROUTE delivery time, no assignment start) | `unknown` |
| at most 120 s since the latest of the last delivery, EN_ROUTE's delivery and the start of the current assignment | `waiting`, `first_position` |
| otherwise | `none`, with whole minutes from that latest moment, rounded down |

- **What decides `not_shared`:** `gps_phone_state` alone. The gate writes `sharing` with every position it accepts, so `denied` or `unavailable` still standing means no position was accepted after the report. `not_shared` still carries the time of the last delivery and the count, and no silent minutes.
- **What the silence counts from:** the latest of the three moments. A start that is missing or cannot be parsed is ignored. Only the current assignment of the booking's driver counts (`pickCurrentAssignment`).
- **When the code is told:** unchanged. `errorCode` is set only while the error's time is later than the last delivery, or when nothing was delivered. Since plan 101-15 the stored code is the newest one.

## The columns the select reads

`driver_assignments`: `booking_id, driver_id, status, released_at, created_at, gps_last_delivered_at, gps_delivered_count, gps_last_error, gps_last_error_at, gps_phone_state`

`gps_phone_state_at` left the select and the type `PositionFacts` (the column stays; the gate writes it). `gps_renew_paused_until` is not read by the office. `PositionFacts` gained `created_at`, which the select already read. `lib/gnet-position-info.ts` is still the only file under `app/`, `lib/` and `components/` that names a `gps_` column.

## Task Commits

1. **Task 1 (tracer): the phone's last word decides "not shared"** - `de6e76b1` (test), `a0237fbc` (fix)
2. **Task 2: a driver put on the trip gets his own two minutes; the newest code** - `e1b46322` (test), `d30b6f01` (fix)
3. **Task 3: the push block declares the booking source** - `de0bde05` (test), `83458218` (fix)

TDD: Task 1 RED was 10 failing (among them the two existing "later than the last delivery" cases, because the fixture no longer gave the time the old code read). Task 2 RED was 3 failing; the newest-code cases and the foreign-driver case passed from the start and are pins. Task 3 RED was in the type check only, as planned: two unused `ts-expect-error` marks and one excess property (vitest passed). The tracer gate was passed by re-running Task 1's verify before Task 2.

## Verification

- `tests/gnet-position-info`, `gnet-position-line`, `gnet-push-status-block`, `gnet-push-dialogs`, `dispatch-board`, `admin-no-hardcoded-colors`, `migration-123`: 7 files, 405 passed.
- The three test files that name the changed module or components are all in that list.
- `npx tsc --noEmit`: 25 errors (the baseline), none under `components/`, `lib/` or `tests/gnet-*`.
- `npx eslint --quiet` on the three changed source files: clean.

## Tests changed deliberately

- `tests/gnet-position-info.test.ts`, "is ignored when a position reached GNet after it": it pinned the defect (a `denied` state with a later delivery read as `arriving`). It is now the review's scenario, "reported just before the delivery was stamped", for `denied` and `unavailable` at 10 s, 3 min and 1 h, and expects `not_shared`. This is the only existing expectation that changed.
- Same file, fixtures: `gps_phone_state_at` left `assignment()`, `facts()` and the window-state table case; the `phone` helper lost its "seconds ago" argument (calls changed, expectations did not). `facts()` gained `created_at: null`.
- Same file, "reads only gps_ columns that migration 123 adds": it now also pins the exact list of five.
- `tests/gnet-push-status-block.test.tsx`: the type of the fixture's cast gained `booking_source`.

No sentence, chip label or title changed in this plan.

## Decisions Made

None beyond the four decisions of the plan.

## Deviations from Plan

None - plan executed exactly as written. One guard case was added inside Task 2: the start of an assignment of another driver is not counted.

## Issues Encountered

None.

## Provisional owner choices

- A refusal (or "no position") the phone reported is shown until a position is accepted again, whatever the delivery time says.
- A driver put on a trip that is already on its way gets two minutes before "none for N min" and the chip. The two minutes start when he is put on the trip, not when he accepts it or opens it.
- The booking view shows the newest failure code.

## For plan 101-23

In owner words:

1. If a driver's phone said it cannot share the position, dispatch keeps reading that until a position is taken from the phone again, even if one more position reached GNet in those same seconds.
2. A driver put on a trip that is already on its way has two minutes before the booking view says "none" and the board shows "No position". Until then it reads "waiting for the first position".
3. "Last error" in the booking view is the newest failure.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

Ready for 101-21.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*

## Self-Check: PASSED

The six changed files and this summary exist; commits `de6e76b1`, `a0237fbc`, `e1b46322`, `d30b6f01`, `de0bde05` and `83458218` are in the log.
