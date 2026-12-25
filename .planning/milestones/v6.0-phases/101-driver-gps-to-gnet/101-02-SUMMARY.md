---
phase: 101-driver-gps-to-gnet
plan: 02
subsystem: database
tags: [gnet, supabase, migration, security, driver-position, smoke, plpgsql]

requires:
  - phase: 101-driver-gps-to-gnet (plan 01)
    provides: the nine gps_ columns and public.driver_position_report(uuid, text) in migration 123
provides:
  - "public.driver_position_result(uuid, boolean, text): what became of one send, first delivery and first refusal told apart"
  - "101-02-smoke-123.sql: rolled-back smoke of migration 123 with 36 steps, ending in SMOKE_OK_123"
  - "tests/migration-123.test.ts extended to the outcome function"
affects: [101-07, 101-08, 101-11, 101-14]

actuals:
  tokens: 12444
  tasks: 3
  commits: 4
commits: 4
plan_head_before: f3ae9f1131ee8b6d7fc9b8d566d57b752a6ad0a4
plan_head_after: be7ac3caca8a9f2e487eb1f2052a965b3dd3b09b

tech-stack:
  added: []
  patterns:
    - "A pause written as a CASE inside the one UPDATE: a young stored code survives every weaker code"

key-files:
  created:
    - .planning/phases/101-driver-gps-to-gnet/101-02-smoke-123.sql
  modified:
    - supabase/migrations/123_driver_position.sql
    - tests/migration-123.test.ts

key-decisions:
  - "A stored http_401 younger than 15 minutes is replaced only by another http_401, for a failure and for a delivery that carries a code"
  - "A delivery without a code leaves the last error and its time as they were"
  - "Only http_4xx of a failed send is a refusal; a delivery that needed a sign-in is not one"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "driver_position_result records delivery facts, answers first_delivered / first_refused under the row lock, stores only a code of fixed shape, service role only"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/migration-123.test.ts#123: driver_position_result, one send recorded (D-26, D-29, A-07)"
        status: pass
    human_judgment: true
    rationale: "Text contract only: the SQL was never executed. The live proof is the rolled-back smoke, run by plan 101-11."
  - id: D2
    description: "Rolled-back smoke of migration 123: 36 steps over the gate, the floor, the closed window, the outcome flags, the pause, a test reservation, triggers and grants"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "The smoke needs a real database with migrations 116, 117, 121, 122 and 123; it has not been run. Only its structure was checked."

duration: 6min
completed: 2026-12-22
status: complete
---

# Phase 101 Plan 02: Outcome Function and Smoke Summary

**Migration 123 is complete: `driver_position_result` records what became of each send without any coordinate, says which one was the first accepted or first refused, and keeps the 15-minute pause after a 401; a 36-step rolled-back smoke covers the whole file.**

**Nothing was run against a database.** The function is proven by a comment-stripped text test only, and the smoke file has never been executed or parsed by PostgreSQL.

## Performance

- **Duration:** about 6 min (from the recorded start)
- **Started:** 2026-12-22T23:10:52Z
- **Completed:** 2026-12-22T23:16:32Z
- **Tasks:** 3
- **Files modified:** 3 (one new)

## The two functions of migration 123 (for the grants check of plan 101-11)

- `public.driver_position_report(uuid, text)` (`p_trip_token uuid, p_kind text`)
- `public.driver_position_result(uuid, boolean, text)` (`p_assignment_id uuid, p_delivered boolean, p_error text`)

Both return `jsonb`, are `SECURITY DEFINER` with `search_path = ''` and `lock_timeout = '1s'`, and are executable by `service_role` only.

### Answers of `driver_position_result`

| Case | Answer |
|------|--------|
| `p_delivered` is NULL (nothing written) | `{status: 'invalid'}` |
| no such assignment | `{status: 'not_found', first_delivered: false, first_refused: false}` |
| written | `{status: 'recorded', first_delivered, first_refused}` |

`first_delivered` is true only for the first delivery of the assignment. `first_refused` is true only for the first 4xx of the assignment.

### Which codes count as a refusal

Only `http_4` followed by two digits, on a failed send. `slot_busy`, `slot_unavailable`, `token_wait`, `late`, `timeout`, `network`, `token`, `config`, `bad_answer`, `unknown` and any 5xx are stored as the last error and are not refusals. A delivery recorded with `http_401` (the repeat after a new sign-in was accepted) is not one either.

A text that is not `^[a-z0-9_]{1,40}$`, and a failure without a code, is stored as `unknown`.

### The rule that keeps a young http_401

While the stored code is `http_401` and its time is younger than 15 minutes, only another `http_401` changes the stored code or its time (and so moves the pause forward). Any other code, from a failure or from a delivery, leaves both as they are; a 4xx still sets `gps_first_refused_at` when it is empty, and the answer is computed as before. At 15 minutes or older, any code replaces it.

## The smoke: 36 tokens in order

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
28. renew_after_pause
29. result_delivered_with_401
30. result_unknown_assignment
31. test_trip_accepted
32. later_planned_closed
33. status_moved_back_still_closed
34. superseded_later_still_closed
35. no_trigger_on_gps
36. grants

A failed check raises `SMOKE_FAIL_123 <token>` (a failed fixture: `SMOKE_FAIL_123 setup`). Success is an error whose message starts with `SMOKE_OK_123`, followed by the tokens.

## Task Commits

1. **Task 1 (tracer): driver_position_result** - `470ada54` (test), `a7e89f5a` (security)
2. **Task 2: smoke, who and what is refused** - `e5897db7` (test)
3. **Task 3: smoke, accepted, paced, closed, outcome, grants** - `be7ac3ca` (test)

TDD: Task 1 RED was 24 failing of 57. The tracer gate was passed by re-running the tracer's verify before Task 2. Tasks 2 and 3 are the SQL smoke file and have no test of their own beyond the plan's text verify.

## Verification

- `npx vitest run tests/migration-123.test.ts tests/migration-122.test.ts tests/migration-redefinition-guard.test.ts tests/migration-121.test.ts tests/migration-115.test.ts`: 276 passed.
- Every test file that mentions the migrations folder, plus `tests/driver-trip-test-mark.test.tsx`: 1678 passed; `tests/booking-status-migration.test.ts` fails to load (known base failure).
- `npx tsc --noEmit`: 25 errors (the baseline), none in the changed test. ESLint on it: clean.
- Smoke structure: all 36 tokens have a failing check and a result line, one `DO` block, no transaction statement, and every `RAISE` has as many placeholders as arguments (checked by a script).

## Provisional owner choices

- Each further 401 moves the pause forward, so while GNet keeps refusing, the assignment's permission to renew never returns by itself.
- No other code, another 4xx included, replaces a 401 younger than 15 minutes, so the booking view can read `http_401` for up to 15 minutes after a newer failure.

No new on-screen sentence in this plan.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug risk] Three distinct fake phone numbers for the smoke's drivers**
- **Found during:** Task 3
- **Issue:** the plan names `+999000000000` as the throwaway phone. The `drivers` base table has no migration in the repo, so a unique rule on the phone cannot be ruled out, and earlier live-run smokes gave each driver its own number.
- **Fix:** the three drivers use `+999000000021`, `-022` and `-023`; booking phones stay `+999000000000`.
- **Commit:** `be7ac3ca`

Small additions inside planned steps: the smoke also plans CONFIRMED, ASSIGNED and ON_LOCATION ledger rows (they must not close the window), and `result_unknown_assignment` also checks that a NULL outcome writes nothing.

**Total deviations:** 1 auto-fixed. No scope change.

## Issues Encountered

- The shell (bash 3.2) refused two chained commands; nothing ran, and they were split into simpler calls.

## Notes for later plans

- **101-14:** read `first_delivered` and `first_refused` as `=== true`: the `invalid` answer has neither key. A lock wait longer than 1 second arrives as an RPC error (SQLSTATE 55P03).
- **101-07 / 101-08:** a later delivery does not clear `gps_last_error`. Whether a failure is current follows from `gps_last_error_at` against `gps_last_delivered_at`.
- **101-11:** run `101-02-smoke-123.sql` verbatim after 116, 117, 121, 122 and 123, and paste its `SMOKE_OK_123` line. A failure inside a fixture or a function raises an ordinary database error instead of a `SMOKE_FAIL_123` token.

## User Setup Required

None.

## Next Phase Readiness

The database side of the phase is written. The live apply stays with plan 101-11.

STAT-08 is shared by several plans of this phase: it is not finished by this plan.

## Self-Check: PASSED

The migration, the test file, the smoke and this summary exist; commits `470ada54`, `a7e89f5a`, `e5897db7` and `be7ac3ca` are in the log. The check covers files and commits only; no SQL was executed.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-22*
