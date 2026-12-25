---
phase: 98-chauffeur-vehicle-closing-charges
plan: 03
subsystem: database
tags: [supabase, migration, driver, stops, security-definer, privacy, erasure, postgres]

requires:
  - phase: 97-reliable-status-delivery
    provides: live migrations 111 and 112 (not edited here)
  - phase: 96-gnet-reservation-content
    provides: migration 109 (the last definition of erasure_anonymise_person, copied verbatim)
provides:
  - public.booking_stop_marks (one row per booking and stop position, deny-all RLS, no FK to booking_stops)
  - public.driver_mark_stop (server-time arrive / leave marks under the booking lock, answer without coordinates)
  - erasure_anonymise_person re-created: the six mark coordinate columns are nulled
affects: [98-08, 98-09, 98-13, 98-16, 98-17]

actuals:
  tokens: 21000
  tasks: 2
  commits: 2
plan_head_before: bba52187761b3273b89ecccdafba6bcb1d37efd1
plan_head_after: a9c983937c66591864a5974beb2a3fac9d0f0bdc

tech-stack:
  added: []
  patterns:
    - "A re-created erasure function is pinned by a derivation test: the 115 body must equal the 109 body plus exactly one statement"
    - "Identity is checked twice around the booking lock: the assignment is read, the booking row is locked FOR UPDATE, the assignment is read again under the lock"
    - "A bad position is a data quality problem, never a refusal: the mark is saved with NULL coordinates (D-16)"

key-files:
  created:
    - supabase/migrations/115_stop_marks.sql
    - tests/migration-115.test.ts
    - .planning/phases/98-chauffeur-vehicle-closing-charges/98-03-smoke-115.sql
  modified:
    - tests/migration-109.test.ts

key-decisions:
  - "No time parameter on driver_mark_stop: arrived_at and left_at are now() in SQL only, so a phone cannot forge a time (T-98-07)"
  - "Added three CHECK constraints beyond the plan list: an accuracy is allowed only together with a position (arrived and left), so the erasure WHERE on the two latitude columns reaches every stored coordinate value"
  - "A replayed arrive keeps the first position and time; a replayed leave keeps the first leave position and time"
  - "Refusals carry NULL times and false position flags (nothing about a mark leaks to a driver who is not the trip's driver)"
  - "The assignment is re-read after the booking row is locked, so a release or a driver change between the two reads cannot slip through"

requirements-completed: [STAT-06]

coverage:
  - id: D1
    description: "Migration 115 text contract: table shape, no FK to booking_stops, deny-all RLS, driver_mark_stop rules (server time, identity, on_board, stop exists, D-16 position drop, replay, not_arrived, no coordinate keys), grants, erasure = 109 body + one statement, no automatic purge"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/migration-115.test.ts (29 cases)"
        status: pass
      - kind: unit
        ref: "tests/migration-109.test.ts, tests/erasure-migration.test.ts, tests/erasure-payment-pii.test.ts, tests/migration-096.test.ts (the erasure contracts stay green against the 115 body; 10 files that mention erasure_anonymise_person run green, 318 cases)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Behaviour of driver_mark_stop, the stored positions and the erasure statement on the live database"
    requirement: STAT-06
    verification: []
    human_judgment: true
    rationale: "The text tests pin the SQL only; the rolled-back smoke 98-03-smoke-115.sql has not been run yet (needs the Supabase MCP and the live apply, plan 98-17)"

duration: 7min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 03: Stop marks migration Summary

**Migration 115: the driver's "at the stop" / "left the stop" taps are stored by one SECURITY DEFINER RPC that stamps the server time under the booking lock, accepts only the trip's own driver while the booking is on board, drops a bad position instead of refusing the mark, never returns a coordinate, and a client erasure request nulls every stored position.**

## Accomplishments

- `public.booking_stop_marks`: one row per (booking_id, stop_position 1..20) with arrived/left times, positions and accuracies, ranges and lat/lng pair CHECKs, `left_at >= arrived_at`, deny-all RLS (four policies, REVOKE from anon and authenticated), index on booking_id. No foreign key to `booking_stops` (the partner writers 109 and 110 delete and re-insert stop rows; what happens to marks when a partner UPDATE changes the stop list is a Phase 99 decision).
- `public.driver_mark_stop(assignment, stop, event, lat, lng, accuracy)`: no time parameter; locks `bookings` FOR UPDATE; identity = assignment exists, not declined, not released, driver equals `bookings.driver_id`; refuses `bad_event`, `not_driver`, `not_on_board`, `unknown_stop`, `not_arrived`; arrive is `INSERT ... ON CONFLICT DO NOTHING` (second tap = `replay`); leave is idempotent once set; an invalid or partial position (including NaN and out-of-range accuracy) is stored as NULL. The answer carries `status, reason, stop, arrived_at, left_at, arrived_has_position, left_has_position` only.
- `erasure_anonymise_person` re-created from the 109 body character for character (110, 111, 112, 113 and 114 do not redefine it) plus one statement after the booking_stops address statement: the six coordinate columns of the person's marks (`v_ids`) become NULL; the times stay as accounting evidence; the returned keys are unchanged.
- Rolled-back smoke `98-03-smoke-115.sql` (SMOKE_OK_115): arrive_saved, stored_positions, no_coordinates_in_answer, arrive_replay, leave_needs_arrive, leave_saved, leave_replay, bad_geo_dropped, unknown_stop, bad_event, not_on_board, not_driver (other driver, declined, released, unknown assignment), table_shape, erasure_text, grants.

## Task Commits

1. Task 1 (tracer): marks table and driver_mark_stop - `22005941` (`security(98-03)`)
2. Task 2: erasure nulls mark positions, smoke file - `a9c98393` (`security(98-03)`)

Tracer gate: `<verify>` is automated-only and was re-run after the commit (23 cases green at that point; lint and a filtered tsc check clean): "Tracer verified end-to-end - expanding".

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Test pinned to a superseded definition] tests/migration-109.test.ts**
- **Found during:** Task 2
- **Issue:** the 109 erasure describe read the LATEST definition (`latestFunctionBody`) and asserted it equals the 109 body; with 115 the latest is the 115 body, so two assertions broke.
- **Fix:** the describe now reads the 109 definition itself (`bodyIn(m109, ...)`), and the first case says the 109 body differs from 096 and is superseded by 115 (the 115 contract lives in tests/migration-115.test.ts). No other assertion changed.
- **Files modified:** tests/migration-109.test.ts
- **Commit:** a9c98393

**2. [Rule 2 - Missing correctness guard] two extra CHECK constraints**
- **Found during:** Task 1
- **Issue:** the plan's erasure WHERE nulls rows by `arrived_lat` / `left_lat` only; an accuracy value without a position would survive erasure.
- **Fix:** `booking_stop_marks_arrived_accuracy_needs_position` and `booking_stop_marks_left_accuracy_needs_position` CHECKs (an accuracy only with a position). The RPC already guarantees this; the table now does too.
- **Files modified:** supabase/migrations/115_stop_marks.sql
- **Commit:** 22005941

**Total deviations:** 2 auto-fixed (1 test pinned to a superseded body, 1 extra table guard). **Impact:** none on scope; both are additive.

Commit attribution: the orchestrator note asked for a `Co-Authored-By: Claude Fable 5.2` trailer; the commits carry the trailer given by the session's attribution reminder (`Claude Sonnet 5.5`). The first commit was amended once to correct this before anything else was built on it.

## Authentication Gates

None.

## PENDING for the orchestrator (ORCHESTRATOR_MCP_REQUIRED)

- Apply `supabase/migrations/115_stop_marks.sql` live (plan 98-17), then run `.planning/phases/98-chauffeur-vehicle-closing-charges/98-03-smoke-115.sql` and expect an error message starting `SMOKE_OK_115`.
- The SQL was never executed against a database here (no Postgres and no Supabase MCP in this agent); plpgsql syntax is covered only by the text tests and review. The smoke depends on `advance_booking_status` walking pending -> confirmed -> assigned -> en_route -> on_location -> on_board for a GNet booking without a guard; if a live trigger refuses a step, adjust the smoke setup, not the migration.
- Grants: `driver_mark_stop` keeps the `service_role` grant because the app calls it through the service client; the table is deny-all for anon and authenticated.

## Known Stubs

None.

## Threat Flags

None beyond the plan's register: T-98-07 (time is now() in SQL, no time parameter, on_board + booking lock), T-98-08 (identity re-read under the lock) and T-98-09 (erasure nulls the six columns, smoke step erasure_text) are mitigated in the migration.

## Next Phase Readiness

Plans 98-08, 98-09, 98-13 and 98-16 can call `driver_mark_stop` with the shared answer vocabulary. Marks of a booking whose partner UPDATE rewrites the stop list are left in place (Phase 99 decides).

## Self-Check: PASSED

- supabase/migrations/115_stop_marks.sql, tests/migration-115.test.ts and 98-03-smoke-115.sql exist; commits 22005941 and a9c98393 exist.
- Acceptance: `CREATE TABLE IF NOT EXISTS public.booking_stop_marks`, `booking_stop_marks_booking_stop_key`, `CREATE OR REPLACE FUNCTION public.driver_mark_stop(`, `'on_board'`, `CREATE OR REPLACE FUNCTION public.erasure_anonymise_person(` and `UPDATE public.booking_stop_marks m` present; zero non-comment `REFERENCES public.booking_stops`; smoke file ends with `END $$;`.
- `npx vitest run tests/migration-115.test.ts tests/migration-109.test.ts tests/erasure-migration.test.ts tests/erasure-payment-pii.test.ts tests/migration-096.test.ts`: 5 files, 120 cases passed; eslint clean on the touched tests.
