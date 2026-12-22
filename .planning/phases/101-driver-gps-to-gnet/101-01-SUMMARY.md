---
phase: 101-driver-gps-to-gnet
plan: 01
subsystem: database
tags: [gnet, supabase, migration, security, driver-position, plpgsql]

requires:
  - phase: 97-reliable-status-delivery
    provides: the delivery ledger gnet_status_pushes and gnet_bookings.exchange_closed_at (read only)
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: the identity rule of migration 115 (driver_mark_stop)
provides:
  - "nine gps_ delivery-fact columns on public.driver_assignments, three named CHECKs"
  - "public.driver_position_report(uuid, text): the one gate for sending a position to GNet"
  - "tests/migration-123.test.ts: text contract of the file (plan 101-02 extends file and test)"
affects: [101-02, 101-05, 101-07, 101-08, 101-11]

actuals:
  tokens: 6953
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 523cee21b7136407e4ac58e0fc2df0f9d892bc54
plan_head_after: 3aa9c8fbea984f0ed051a852e5aa7be613e72dc8

tech-stack:
  added: []
  patterns:
    - "A position gate that takes the trip token, reads bookings without a lock and paces by compare-and-set on its own row"

key-files:
  created:
    - supabase/migrations/123_driver_position.sql
    - tests/migration-123.test.ts
  modified: []

key-decisions:
  - "The later-code check of the position window has no condition on the ledger row's state: once a later code was planned the window stays closed (D-11)"
  - "renew_allowed is wrapped in COALESCE(..., false) before NOT, so the accepted answer never carries NULL for it"
  - "Only the accepted answer carries ids; every other answer is {status, reason}, and noted is {status} alone"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "Migration 123 declares nine delivery-fact columns and three named CHECKs; nothing in the file can hold a coordinate"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/migration-123.test.ts#123: the nine delivery-fact columns (D-26, A-07)"
        status: pass
    human_judgment: false
  - id: D2
    description: "driver_position_report: kind, token, identity, 10 second pacing, accepted answer, service role only"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/migration-123.test.ts#123: driver_position_report, the spine"
        status: pass
    human_judgment: true
    rationale: "Text contract only: the SQL was never executed. The live proof is the rolled-back smoke of plan 101-02, run by plan 101-11."
  - id: D3
    description: "The window: GNet source, exactly one open GNet row, en_route or on_location, nothing later planned, phone state, EN_ROUTE delivered"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/migration-123.test.ts#123: the window of driver_position_report (D-10, D-11, A-10)"
        status: pass
    human_judgment: true
    rationale: "Text contract only: the SQL was never executed. The live proof is the rolled-back smoke of plan 101-02, run by plan 101-11."

duration: 3min
completed: 2026-12-22
status: complete
---

# Phase 101 Plan 01: Position Columns and Gate Summary

**Migration 123 (file only) adds nine delivery-fact columns to the driver's assignment and `driver_position_report`, the one function that lets a position pass only between a delivered EN_ROUTE and the first later code planned for GNet.**

**Nothing was run against a database.** The SQL is proven by a comment-stripped text test only.

## Performance

- **Duration:** about 3 min (from the recorded start)
- **Started:** 2026-12-22T23:05:26Z
- **Completed:** 2026-12-22T23:08:42Z
- **Tasks:** 2
- **Files modified:** 2 (both new)

## What the file holds

### Columns on `public.driver_assignments`

| Column | Type |
|--------|------|
| `gps_last_received_at` | `timestamptz` |
| `gps_last_delivered_at` | `timestamptz` |
| `gps_first_delivered_at` | `timestamptz` |
| `gps_delivered_count` | `integer NOT NULL DEFAULT 0` |
| `gps_last_error` | `text` |
| `gps_last_error_at` | `timestamptz` |
| `gps_first_refused_at` | `timestamptz` |
| `gps_phone_state` | `text` |
| `gps_phone_state_at` | `timestamptz` |

Constraints: `driver_assignments_gps_delivered_count_check`, `driver_assignments_gps_last_error_check`, `driver_assignments_gps_phone_state_check`.

### Function

`public.driver_position_report(p_trip_token uuid, p_kind text) RETURNS jsonb`, `SECURITY DEFINER`, `search_path = ''`, `lock_timeout = '1s'`, executable by `service_role` only. `p_kind` is `position`, `denied` or `unavailable`.

Answers, in the order of the checks:

| # | status | reason | when |
|---|--------|--------|------|
| 1 | `refused` | `bad_kind` | unknown or NULL kind |
| 2 | `refused` | `not_driver` | unknown token, no booking, declined, released, or not the booking's current driver |
| 3 | `closed` | `not_gnet` | booking source is not `gnet` |
| 4 | `closed` | `exchange_closed` | zero or several GNet rows, or the exchange is closed |
| 5 | `closed` | `outside_window` | status is not `en_route` or `on_location` |
| 6 | `closed` | `later_planned` | a status code outside CONFIRMED, ASSIGNED, EN_ROUTE, ON_LOCATION was ever planned |
| 7 | `noted` | (no key) | `denied` or `unavailable` inside the window |
| 8 | `wait` | `en_route_pending` | EN_ROUTE not delivered yet |
| 9 | `wait` | `paced` | a position was accepted less than 10 seconds ago |
| 10 | `accepted` | NULL | all passed |

Keys of the accepted answer: `status`, `reason`, `assignment_id`, `booking_id`, `transaction_id`, `renew_allowed`.

## Task Commits

1. **Task 1 (tracer): columns and the gate's spine** - `5fec5e83` (test), `fff96e54` (security)
2. **Task 2: the window** - `d9d839c7` (test), `3aa9c8fb` (security)

TDD: Task 1 RED was 17 of 17 failing; Task 2 RED was the 10 window cases failing (the guard cases hold from the start by their nature). The tracer gate was passed by re-running Task 1's automated verify before Task 2.

## Verification

- `npx vitest run tests/migration-123.test.ts tests/migration-122.test.ts tests/migration-redefinition-guard.test.ts tests/migration-121.test.ts tests/migration-115.test.ts`: 252 passed.
- Every test file that mentions the migrations folder, plus `tests/driver-trip-test-mark.test.tsx`: 37 files, 1118 passed.
- `npx tsc --noEmit`: 25 errors (the baseline), none in the new test. ESLint on the new test: clean. No euro amount or secret-like line in either file.

## Provisional owner choices

- The later-code check has no state condition (a superseded later row still closes the window).
- The floor between two accepted positions of one assignment is 10 seconds.
- The 15-minute pause after a 401 (A-01) is per assignment and sits under the account-wide sign-in guard of A-15 (plan 101-03). By the rule of plan 101-02 each further 401 moves it forward, so while GNet keeps refusing, the position path never signs in again by itself.
- The window ends at PASSENGER_ON_BOARD (D-12), not at the drop-off.

No new on-screen sentence in this plan.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

- The shell (bash 3.2) refused two chained commands; nothing ran, and they were split into simpler calls.
- The executor's per-agent worktree branch check does not fit this sequential run: commits are on `docs/97-context`, as the orchestrator's brief directs.

## Notes for later plans

- **101-05:** a lock wait longer than 1 second (`lock_timeout`) reaches the route as an RPC error (SQLSTATE 55P03), not as a `status`. The route should treat it as "try again".
- **101-05:** only `accepted` carries ids and the transaction id; none of them goes to the phone.
- **101-02:** the header comment of the file already says "new functions"; `driver_position_result` goes into the same file.

## User Setup Required

None.

## Next Phase Readiness

Plan 101-02 can add the result function and the smoke. The live apply stays with plan 101-11, after 116, 117, 121 and 122.

STAT-08 is shared by several plans of this phase: it is not finished by this plan.

## Self-Check: PASSED

The migration, the test file and this summary exist; commits `5fec5e83`, `fff96e54`, `d9d839c7` and `3aa9c8fb` are in the log.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-22*
