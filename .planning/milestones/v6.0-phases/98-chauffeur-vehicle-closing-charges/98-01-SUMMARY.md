---
phase: 98-chauffeur-vehicle-closing-charges
plan: 01
subsystem: database
tags: [supabase, migration, fleet, gnet, security-definer, postgres]

requires:
  - phase: 95-gnet-receive
    provides: fleet_vehicles table and driver_assignments.vehicle_id (migration 107)
  - phase: 97-reliable-status-delivery
    provides: live migrations 111 and 112 (the GNet push ledger this plan must not touch)
provides:
  - drivers.default_vehicle_id and driver_assignments.released_at
  - fleet_vehicle_trip_set / fleet_vehicle_trips / fleet_deactivate_vehicle (D-05 switch-off in one transaction)
  - pricing_globals pickup_free_wait_city_min (15) and pickup_free_wait_airport_min (60)
  - fleet_vehicles hardening (class NOT NULL, plate format, normalised unique plate)
  - driver_assignments_gcal_sync trigger that follows vehicle_id and released_at
affects: [98-04, 98-06, 98-07, 98-10, 98-17]

actuals:
  tokens: 21000
  tasks: 3
  commits: 4
plan_head_before: 014aeb285e93ff9ab3ba9e10f5f085e2e837f429
plan_head_after: 3605ef05f69e5a5e8b09ee63d5568a15c126b19c

tech-stack:
  added: []
  patterns:
    - "Shared trip-set helper: the preview and the release read one function, so the office confirms exactly the list that is released"
    - "Internal definer helper granted to nobody (also revoked from service_role)"

key-files:
  created:
    - supabase/migrations/113_fleet_vehicle_assignment.sql
    - tests/migration-113.test.ts
    - .planning/phases/98-chauffeur-vehicle-closing-charges/98-01-smoke-113.sql
  modified: []

key-decisions:
  - "The release re-checks that the assignment is still the live one on the vehicle after locking the booking, and skips the trip when a concurrent reassign changed it"
  - "fleet_vehicle_trip_set is revoked from service_role as well as PUBLIC, anon, authenticated, because Supabase default privileges grant service_role EXECUTE on every new public function"
  - "The smoke inserts assignments without a status (table default) so it does not depend on the live driver_assignments.status CHECK, which is not in the repo"

requirements-completed: [STAT-05, STAT-06]

coverage:
  - id: D1
    description: "Migration 113 text contract: columns, trip set, preview, switch-off RPC, grants, settings pair, fleet hardening, calendar trigger"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/migration-113.test.ts (39 cases)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Behaviour of the switch-off, preview, constraints and grants on the live database"
    requirement: STAT-06
    verification: []
    human_judgment: true
    rationale: "The text test pins the SQL only; the rolled-back smoke 98-01-smoke-113.sql has not been run yet (needs the Supabase MCP and the live apply, plan 98-17)"

duration: 5min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 01: Fleet vehicle assignment migration Summary

**Migration 113: default vehicle per driver, assignment release marker, own free-minute pair for paid pickup waiting, hardened fleet table, a calendar trigger that follows a vehicle change, and a one-transaction vehicle switch-off that steps assigned trips back to confirmed without sending anything to GNet.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-19T06:26Z
- **Completed:** 2026-12-19T06:32Z
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files created:** 3

## Accomplishments

- `drivers.default_vehicle_id` (uuid, ON DELETE SET NULL, indexed) and `driver_assignments.released_at`.
- `fleet_vehicle_trip_set(uuid)`: newest live assignment per booking (DISTINCT ON, not declined, not released) that carries the vehicle, booking not finished, started flag for en_route / on_location / on_board. Callable by its owner only.
- `fleet_vehicle_trips(uuid)`: the preview (`trips`, `started`, `default_drivers`), always arrays, result `back_to_confirmed` or `status_unchanged`.
- `fleet_deactivate_vehicle(uuid, text)`: locks the vehicle and each booking, steps an assigned booking back through `advance_booking_status(... 'assigned', 'confirmed', 'admin', actor, 'fleet_vehicle_off', {driver_id: null})`, clears the driver of other not-started trips without touching their status, declines and stamps `released_at` on the assignment, clears every default, sets `active = false`. A lost compare-and-set raises and rolls everything back. It never names `gnet_status_pushes`, `gnet_bookings` or `gnet_push_plan`.
- `pricing_globals.pickup_free_wait_city_min` (15) and `pickup_free_wait_airport_min` (60), 0..240, airport >= city; the no-show pair is untouched.
- `fleet_vehicles`: `vehicle_class` NOT NULL (DO block refuses on classless rows), plate format check, unique index on the normalised plate.
- `driver_assignments_gcal_sync` now fires on `status, vehicle_id, released_at`.
- `98-01-smoke-113.sql`: rolled-back smoke ending in `SMOKE_OK_113`, one token per rule.

## Task Commits

1. **Task 1 (tracer): default vehicle, released_at, trip set, preview, switch-off RPC** - `06895805` (security)
2. **Task 2: free-minute pair, fleet hardening, calendar trigger** - `8458c72c` (security)
3. **Helper lock-down follow-up (deviation 2 below)** - `aed52669` (security)
4. **Task 3: rolled-back live smoke** - `3605ef05` (test)

## Tracer gate

After Task 1, `npx vitest run tests/migration-113.test.ts` was re-run end to end (auto-approved path, no human check in the tracer verify): green, expansion continued.

## Deviations from Plan

**1. [Rule 1 - Bug/race] Re-check of the live assignment inside the release loop**
- **Found during:** Task 1
- **Issue:** The trip set is computed as one snapshot before the booking rows are locked; a concurrent reassign between the snapshot and the lock would otherwise release a trip that no longer carries the vehicle.
- **Fix:** After `FOR UPDATE` on the booking, the loop checks the assignment is still live (not declined, not released) and still on this vehicle, otherwise it skips the trip.
- **Files modified:** `supabase/migrations/113_fleet_vehicle_assignment.sql`
- **Commit:** `06895805`

**2. [Rule 2 - Security] fleet_vehicle_trip_set also revoked from service_role**
- **Found during:** Task 3 (writing the grants check)
- **Issue:** The plan's must_have says the helper is executable by nobody but its owner, but `REVOKE ... FROM PUBLIC, anon, authenticated` leaves the Supabase default grant to `service_role` in place.
- **Fix:** Added `REVOKE EXECUTE ON FUNCTION public.fleet_vehicle_trip_set(uuid) FROM service_role;`; the two definer callers run as the owner and are unaffected. Test and smoke pin it.
- **Files modified:** `supabase/migrations/113_fleet_vehicle_assignment.sql`, `tests/migration-113.test.ts`
- **Commit:** `aed52669`

**Total deviations:** 2 auto-fixed (1 race guard, 1 grant hardening). **Impact:** none on the plan's contracts; both tighten the migration.

## Issues Encountered

None.

## PENDING for the orchestrator (ORCHESTRATOR_MCP_REQUIRED)

- Live apply of `supabase/migrations/113_fleet_vehicle_assignment.sql` and the rolled-back run of `98-01-smoke-113.sql` (plan 98-17, with the owner's go-ahead). Expected result: an error whose message starts with `SMOKE_OK_113`.
- Pre-check before applying: `SELECT count(*) FROM public.fleet_vehicles;` should be 0 (the NOT NULL step raises `migration 113: fleet_vehicles has rows without a class` when a classless row exists, and the plate format check would fail on a lower-case plate).
- The `driver_assignments.status` CHECK is not in the repo. Nothing in 113 depends on its values beyond the already-used `declined`; the smoke inserts assignments without a status. If `declined` were not allowed by the live CHECK the smoke would fail at step 5 (`release`): the query to confirm is `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.driver_assignments'::regclass AND contype = 'c';`.

## Known Stubs

None.

## Threat Flags

None. The new functions are the ones registered in the plan's threat model (T-98-01..03); no other endpoint, auth path or trust-boundary change was introduced.

## Self-Check: PASSED

- supabase/migrations/113_fleet_vehicle_assignment.sql, tests/migration-113.test.ts and 98-01-smoke-113.sql exist.
- Commits 06895805, 8458c72c, aed52669 and 3605ef05 exist on docs/97-context.
- `npx vitest run tests/migration-113.test.ts`: 39 passed. `npx eslint --quiet tests/migration-113.test.ts`: clean. `grep -v '^\s*--' ... | grep -c vehicle_info`: 0. Smoke file contains SMOKE_OK_113, SMOKE_FAIL_113, no_gnet_push, plate_norm, release and ends with `END $$;`.
