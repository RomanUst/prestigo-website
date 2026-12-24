---
phase: 101-driver-gps-to-gnet
plan: 08
subsystem: api
tags: [gnet, admin, dispatch, driver-position, tolerant-read, security]

requires:
  - phase: 101-driver-gps-to-gnet (plans 01 and 02)
    provides: the gps_ columns of migration 123 and the window rule of driver_position_report
  - phase: 101-driver-gps-to-gnet (plan 03)
    provides: isGnetPositionEnabled and isPositionWindowStatus of lib/gnet-position-rules.ts
  - phase: 97-gnet-status-delivery
    provides: the ledger rows attachGnetInfo already reads
provides:
  - "lib/gnet-position-info.ts: positionWindow, summarizeGnetPosition, loadPositionSummaries"
  - "AdminBookingGnet.position on the GNet rows of the admin list and of the dispatch board, while the switch is on"
affects: [101-09, 101-10, 101-11]

actuals:
  tokens: 10336
  tasks: 3
  commits: 6
commits: 6
plan_head_before: d022eb5e16ba181878b71c10b9a101996de558b5
plan_head_after: abb7d18bc10840274ef6e75e30b2272fe13b1b35

tech-stack:
  added: []
  patterns:
    - "A delivery-fact column that is not live yet is read by one select in one file; a source scan keeps it that way"

key-files:
  created:
    - lib/gnet-position-info.ts
    - tests/gnet-position-info.test.ts
  modified:
    - lib/gnet-booking-info.ts

key-decisions:
  - "The summary rides in attachGnetInfo, which both list routes already call; no route file changed"
  - "A failed read of the facts or of the ledger gives the state unknown, never none"
  - "A booking with two GNet records is unknown only while its status is en_route or on_location; before and after the window the status decides"
  - "An open window with no time to count from (no delivery and no EN_ROUTE delivery time) is unknown"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "Every GNet row of the list and of the board carries gnet.position while the switch is on; nothing is read and no field is added while it is off"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-info.test.ts#attachGnetInfo: the position of a partner trip on its way"
        status: pass
    human_judgment: false
  - id: D2
    description: "Each state has one rule from facts and a fixed clock, and the window rule agrees with the text of the database gate"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-info.test.ts (positionWindow, summarizeGnetPosition: the clock, parity with the database gate)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Before migration 123, or on any read failure, every earlier field of the rows stays and the state is unknown; gps_ columns are named in one application file only"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-info.test.ts (when the delivery facts cannot be read; source scan)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The new select works against the real database after migration 123"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "Tests use a double of the service client. No query was run against a database; the columns are checked against the text of migration 123 only."

duration: 6min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 08: What Dispatch Knows About the Feed Summary

**GNet rows of the admin list and the dispatch board now carry `gnet.position`, a state worked out at read time from the delivery facts and the ledger, by the same window rule as the database gate, with a failed read shown as "unknown" and never as silence.**

## Performance

- **Duration:** about 6 min
- **Started:** 2026-12-23T00:10:38Z
- **Completed:** 2026-12-23T00:16Z
- **Tasks:** 3
- **Files modified:** 3 (two new)

## The summary type (`GnetPositionSummary`), for plan 101-09

| Field | Type | Set when |
|-------|------|----------|
| `state` | `not_started`, `waiting`, `arriving`, `none`, `not_shared`, `ended`, `unknown` | always |
| `waitingFor` | `en_route`, `first_position` or null | state `waiting` |
| `lastDeliveredAt` | ISO text or null | open window, a position reached GNet |
| `deliveredCount` | whole number, 0 or more | open window; 0 otherwise |
| `silentMinutes` | whole number or null | state `none` only |
| `phoneState` | `denied`, `unavailable` or null | state `not_shared` only |
| `errorCode` | text or null | open window, the last error is newer than the last delivery (or nothing was delivered) |

Import it as a type: `import type { GnetPositionSummary } from '@/lib/gnet-position-info'`. It is `gnet.position?` of `AdminBookingGnet`; absent means the switch is off (or the summary itself threw).

## The rule of each state

First the window, from the booking status, the GNet record and the ledger:

| Condition, in this order | Result |
|--------------------------|--------|
| status `en_route` or `on_location` and more than one GNet record (A-10) | `unknown` |
| status `unpaid`, `pending`, `confirmed`, `assigned` | `not_started` |
| status `on_board`, `completed`, `cancelled`, `no_show` | `ended` |
| a status the module does not know | `unknown` |
| exchange closed | `ended` |
| ledger not readable | `unknown` |
| a `status` row with a code outside CONFIRMED, ASSIGNED, EN_ROUTE, ON_LOCATION, in any state | `ended` |
| no delivered EN_ROUTE `status` row | `waiting`, `en_route` |
| otherwise | open |

Then, only for an open window:

| Condition, in this order | Result |
|--------------------------|--------|
| facts not readable | `unknown` |
| phone said `denied` or `unavailable` after the last delivery (or nothing delivered) | `not_shared` |
| last delivery at most 120 s ago | `arriving` |
| no time to count from | `unknown` |
| at most 120 s since the later of the last delivery and EN_ROUTE's delivery | `waiting`, `first_position` |
| otherwise | `none`, with whole minutes rounded down |

A booking with no current assignment row (`pickCurrentAssignment`) counts as "nothing delivered yet". The clock is the server's.

## The select of the facts

`driver_assignments`, filtered by the booking ids whose window is open:

`booking_id, driver_id, status, released_at, created_at, gps_last_delivered_at, gps_delivered_count, gps_last_error, gps_last_error_at, gps_phone_state, gps_phone_state_at`

No coordinate, name or phone. It is the only application file that names a `gps_` column (test and verify command).

## Switch off and before migration 123 (deploy order of plan 101-11)

- **Switch off:** `attachGnetInfo` makes the same three reads and returns the same objects as before; no `position` key.
- **Switch on, migration 123 not applied:** the one read fails alone with `42703`. Every other field of every row stays; rows with an open window say `unknown`, the others keep their state. One line is logged per list load that has such a row (the list polls every 30 s): `[gnet-position-info] read failed code=42703`.
- The code may therefore be deployed before 123 in either switch position without breaking the list, the board or the booking view.

## Task Commits

1. **Task 1 (tracer): arriving, through attachGnetInfo** - `393204a3` (test), `46f1c24f` (security)
2. **Task 2: every state** - `43d52d72` (test), `ee4ba3c7` (security)
3. **Task 3: tolerance and the source scan** - `1e472907` (test), `abb7d18b` (security)

TDD: Task 1 RED was 5 of 6 failing (the switch-off case held from the start); Task 2 RED was 78 failing; Task 3 RED was the 3 failed-read cases (the thrown-summary, ledger, fifty-row and source-scan cases held from Tasks 1 and 2 and are guards). The tracer gate was passed by re-running Task 1's verify before Task 2.

## Verification

- The ten files of Task 3's verify command plus `tests/migration-123.test.ts`: 11 files, 577 passed.
- Guard files (`driver-trip-test-mark`, `driver-test-mark`, `gnet-test-flag`, `driver-cabinet-isolation`, `dashboard-app-isolation-guard`, `migration-122`, `migration-redefinition-guard`, `gnet-position`): 492 passed.
- `npx tsc --noEmit`: 25 errors (the baseline), none in the files of this plan. ESLint on the three files: clean.
- `gps_` is named under `app/`, `lib/`, `components/` in `lib/gnet-position-info.ts` only.
- No diff in the two list routes, `lib/fleet-vehicle.ts` or `components/`.

## Provisional owner choices

- The field rides in `attachGnetInfo` instead of a fourth enrichment in the two routes.
- With the switch off the field is absent, so the screen shows nothing.
- The `ended` state carries no counts, because rows outside the window are not read.
- A booking inside the window without an assignment row counts as "nothing delivered yet".
- While EN_ROUTE has not reached GNet the state is `waiting`, also when the phone has already refused permission. The database records that refusal, and it appears as `not_shared` once EN_ROUTE is delivered.
- A booking with two GNet records reads `unknown` only while on the way or waiting at the pickup.

No new on-screen sentence in this plan; the screen parts are plan 101-09.

## Deviations from Plan

None - plan executed exactly as written. Two points the plan left open were settled as listed under key decisions (no time to count from gives `unknown`; the two-record rule is applied to the two window statuses).

## Issues Encountered

- The shell (bash 3.2) refused one long chained command; nothing ran, and it was split.

## Notes for later plans

- **101-09:** show nothing when `position` is absent. `unknown` means "could not be read", never "no position". The board marker of D-31 is for `none` and `not_shared` only. A stored `http_401` can stay in `errorCode` for up to 15 minutes after a newer failure (note of 101-02).
- **101-11:** after the apply, one list load with the switch on and a partner trip on its way should log no `[gnet-position-info]` line.

## User Setup Required

None.

## Next Phase Readiness

Plan 101-09 can render the line and the marker from `gnet.position`.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*

## Self-Check: PASSED

The three files and this summary exist; commits `393204a3`, `46f1c24f`, `43d52d72`, `ee4ba3c7`, `1e472907` and `abb7d18b` are in the log.
