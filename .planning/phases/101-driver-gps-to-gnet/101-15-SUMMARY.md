---
phase: 101-driver-gps-to-gnet
plan: 15
subsystem: database
tags: [gnet, driver-position, migration, security, gap-closure, smoke, plpgsql]

requires:
  - phase: 101-driver-gps-to-gnet (plans 01 and 02)
    provides: migration 123 with nine gps_ columns, the gate, the outcome function and the 36-step smoke
  - phase: 101-driver-gps-to-gnet (plan 12)
    provides: the owner page that still describes the old pause rule
provides:
  - "driver_assignments.gps_renew_paused_until: the renewal pause in a column of its own (tenth gps_ column)"
  - "gps_last_error and gps_last_error_at always hold the newest failure code and its time"
  - "101-02-smoke-123.sql with 37 steps: anchored pause, newest code, ten columns, asserted on_board"
affects: [101-16, 101-23, 101-11]

actuals:
  tokens: 7500
  tasks: 2
  commits: 3
commits: 3
plan_head_before: 1667c4dc76a5e19388dfd2910d1109c4e9a9baaf
plan_head_after: 6e791a11e5d92e870fde89bcb441960b8afd25d3

tech-stack:
  added: []
  patterns:
    - "A rate pause is a column of its own with an end time, set only when none is running; it is never derived from the last-error columns"

key-files:
  created: []
  modified:
    - supabase/migrations/123_driver_position.sql
    - tests/migration-123.test.ts
    - .planning/phases/101-driver-gps-to-gnet/101-02-smoke-123.sql

key-decisions:
  - "The renewal pause is stored in gps_renew_paused_until; it starts on a recorded http_401 only when none is running and is never extended"
  - "gps_last_error always takes the newest code, also inside a pause; a delivery without a code changes neither error column"
  - "Migration 123 was changed in place because it has never been applied"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "Migration 123: ten gps_ columns, the gate reads only the pause column for renew_allowed, the outcome function stores the newest code and anchors the pause (review S-WR-03, S-WR-04, C-IN-06)"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/migration-123.test.ts"
        status: pass
    human_judgment: true
    rationale: "Text contract only: the SQL was never executed. The live proof is the rolled-back smoke, run by plan 101-11."
  - id: D2
    description: "Smoke of migration 123: 37 steps, pause neither erased nor extended, newest code on the row, status asserted to reach on_board (review S-IN-04)"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "The smoke needs a real database with migrations 116, 117, 121, 122 and 123; it has not been run. Only its structure was checked."

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 15: Renewal Pause Column and Newest Failure Code Summary

**Migration 123 now keeps the token renewal pause in its own timestamp column, anchored at its start, so the last failure code that dispatch reads is always the newest one.**

**No SQL was run anywhere and no request was sent.** Migration 123 is still a file only. It is proven by a comment-stripped text test, and the smoke has never been executed or parsed by PostgreSQL.

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-23T01:23:58Z
- **Completed:** 2026-12-23T01:28:00Z
- **Tasks:** 2
- **Files modified:** 3

## The tenth column

`public.driver_assignments.gps_renew_paused_until timestamptz`, nullable, no default, no CHECK. It is the last line of the one `ALTER TABLE`.

## The two rules as they are now

1. **The newest code is always stored.** `gps_last_error` takes every new code, `gps_last_error_at` its time, also inside a pause. A delivery without a code changes neither.
2. **The pause is anchored.** A recorded `http_401` sets `gps_renew_paused_until` to now() + 15 minutes only when the column is NULL or not later than now(). A further `http_401` inside a running pause does not move the end. Nothing else writes the column.

The gate answers `renew_allowed` false exactly while now() is before `gps_renew_paused_until`, and no longer reads the two error columns. The account-wide sign-in guard of the sender (A-15) is untouched.

A delivery that needed a new sign-in is still recorded as delivered with `http_401`. It starts the pause, and its code and delivery carry the same instant, so dispatch does not show it as an error. A later failure has a later time and is shown.

## Accomplishments

- A 403 after a renewed token is now on the assignment row, so the booking view can show it at once.
- A trip that keeps meeting 401 may renew once per 15 minutes instead of never while refusals continue.
- The smoke raises if the booking does not reach `on_board`, so a silent no-op of the move fails it.

## The smoke: 37 tokens in order

1. columns_present
2. bad_kind
3. unknown_token
4. declined_refused
5. released_refused
6. replaced_driver_refused
7. no_booking_refused
8. not_gnet_closed
9. no_gnet_row_closed
10. two_gnet_rows_closed
11. exchange_closed
12. before_en_route_closed
13. en_route_pending_wait
14. phone_state_noted_while_pending
15. accepted_first
16. paced_second
17. paced_inside_floor
18. accepted_after_backdate
19. on_location_accepted
20. phone_state_noted
21. result_delivered_first
22. result_delivered_counts
23. result_refused_first
24. result_refused_once
25. slot_busy_not_refused
26. bad_error_code
27. renew_cooldown
28. pause_not_extended (new)
29. renew_after_pause
30. result_delivered_with_401
31. result_unknown_assignment
32. test_trip_accepted
33. later_planned_closed
34. status_moved_back_still_closed
35. superseded_later_still_closed
36. no_trigger_on_gps
37. grants

## Task Commits

1. **Task 1 (tracer): tenth column, gate and outcome function** - `f53922ec` (test, red), `45492c8c` (security)
2. **Task 2: smoke** - `6e791a11` (test)

TDD: the red run of Task 1 was 5 failing of 58; no refactor commit. The tracer gate was passed by re-running the tracer's verify (279 passed) before Task 2.

## Tests changed deliberately

Four cases of `tests/migration-123.test.ts` pinned the old behaviour and were rewritten:

| Old case | New case |
|---|---|
| finds the assignment by its trip token and reads the earlier error with it | finds the assignment by its trip token and reads the renewal pause with it, no error column (A-01) |
| answers accepted with the ids and the renew flag of the state before this call (A-01) | answers accepted with the ids and allows a renewal exactly while no pause runs (A-01) |
| stores the code and its time when there is one, also with a delivery (the renewed token of A-01) | always stores the newest code and its time, also with a delivery and inside a pause |
| does not erase the pause: a young http_401 stands against every other code, an http_401 or an old one do not | anchors the pause at its start: 15 minutes from a 401 when none runs, never extended (A-01) |

Also in that file: the constant `KEEPS_A_YOUNG_401` is gone (`ANCHORED_PAUSE` is new), `COLUMNS` has a tenth pair, the counts and titles say ten, and `redirect` is in the table of codes that are no refusal (that row passed already).

Smoke steps changed: `columns_present` (tenth column, count 10), `bad_error_code` (comment only), `renew_cooldown`, `renew_after_pause`, `result_delivered_with_401`, `result_unknown_assignment` (compares with the values read before the call), `status_moved_back_still_closed` (asserts `on_board`), and the new `pause_not_extended`. The header list was rewritten to match.

## Verification

- The six files of the plan (`migration-123`, `migration-122`, `migration-redefinition-guard`, `gnet-position-info`, `gnet-position`, `driver-trip-position`): 604 passed.
- Every test file that mentions migrations, plus `tests/driver-trip-test-mark.test.tsx`: 2130 passed; `tests/booking-status-migration.test.ts` fails to load (known base failure).
- `npx tsc --noEmit`: 25 errors (the baseline), none in the changed test. ESLint on it: clean.
- The smoke grep of Task 2 failed before the edit and passes after it.
- Smoke structure, checked by a script: 37 tokens in the same order as the header list, 54 of 54 `RAISE` statements with as many placeholders as arguments, every `IF` and `LOOP` closed, parentheses balanced.
- `advance_booking_status` (migration 084) has no transition table and only AFTER triggers watch `bookings`, so the new `on_board` assertion matches the files.

## Provisional owner choices

- The pause is a fixed 15 minutes from the refused token that started it, and a further refusal inside it does not extend it. This replaces the sliding pause of plan 101-02.
- The booking view now always shows the newest failure code.
- The pause starts with a recorded `http_401` whether or not a sign-in was made for it (for example when the account guard was taken).

No new or changed on-screen sentence in this plan.

## For plan 101-23

- `101-OWNER-ACTIONS.md` lines 100-101: "each further refusal starts the 15 minutes again" is no longer true.
- `101-OWNER-ACTIONS.md` item 23 (lines 201-206): the choice, the alternative and "Code today" are reversed. The code now does what the old alternative described.
- `101-OWNER-ACTIONS.md` item 24 (line 210) refers to "the pause of item 23"; check its wording after item 23 is rewritten.
- `101-11-LIVE-APPLY.md` line 50: 36 steps becomes 37.
- `101-11-PLAN.md`: "nine" columns at lines 23 and 83 becomes ten; `columns_present=9` at lines 136, 140 and 154 becomes `columns_present=10`.

## Deviations from Plan

None - plan executed exactly as written. Small additions inside planned edits: the SQL comment's list of codes that are no refusal now names `redirect`, one over-long header line was rewrapped, and the gate case also checks that the gate never sets the pause column.

## Issues Encountered

- The first run of the smoke edit script stopped on an indentation mismatch before writing anything; it was corrected and run again.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- Plan 101-16 can add the `redirect` code to the sender; the SQL already stores it and does not count it as a refusal.
- The live apply stays with plan 101-11 (on hold by the owner's instruction).
- STAT-08 is shared by the remaining gap plans and is not finished by this plan.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*

## Self-Check: PASSED

The migration, the test file, the smoke and this summary exist; commits `f53922ec`, `45492c8c` and `6e791a11` are in the log. The check covers files and commits only; no SQL was executed.
