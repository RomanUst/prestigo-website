---
phase: 95-reliable-intake-partner-mapping
plan: 02
subsystem: database
tags: [gnet, supabase, migration, data-model, security, rls]
requires: []
provides:
  - "public.booking_passengers, public.booking_location_parts, public.booking_notes (deny-all RLS, cascade on booking delete)"
  - "public.booking_stops address-part columns, note, and position CHECK widened to 1..20"
  - "public.fleet_vehicles (unique plate), driver_assignments.vehicle_id ON DELETE SET NULL"
  - "public.gnet_exchange_log (no credential columns), bookings.is_test boolean NOT NULL DEFAULT false"
  - "rolled-back smoke 95-02-smoke-106-107.sql ending in SMOKE_OK_107"
affects: [95-07, phase-96, phase-98, phase-100]
tech-stack:
  added: []
  patterns:
    - "deny-all RLS with four <table>_no_public_* policies plus REVOKE ALL (039/089 pattern)"
    - "reuse of the shared gnet_set_updated_at() trigger function from migration 104, not redefined"
    - "text contract test with a missing-file-tolerant loader, plus a raw-file read for header statements"
key-files:
  created:
    - supabase/migrations/106_gnet_reservation_content.sql
    - supabase/migrations/107_gnet_fleet_exchange_log.sql
    - tests/gnet-data-model-migration.test.ts
    - .planning/phases/95-reliable-intake-partner-mapping/95-02-smoke-106-107.sql
  modified: []
key-decisions:
  - "booking_stops is extended in place (columns + wider position CHECK), no second stops table"
  - "gnet_exchange_log.booking_id is ON DELETE SET NULL so the log outlives a deleted booking until the Phase 100 purge"
  - "booking_notes scope/stop_position rule is a separate named CHECK (booking_notes_scope_position_check) next to the 1..20 column CHECK"
requirements-completed: []
status: complete
commits: 2
plan_head_before: 6e1e8d7289db59fa3d7e6b983aca2d85d43bef30
plan_head_after: 3e1427a388296aa5a5eae2bec36fb7da68db5988
actuals:
  tokens: 11500
  tasks: 2
  commits: 2
---

# Phase 95 Plan 02: Reservation content, fleet and exchange-log data model Summary

Migrations 106 and 107 add the rest of the v6.0 storage shapes (passengers, structured address parts, per-scope notes, stop address parts, fleet directory linked to driver assignments, GNet exchange log, booking test flag), all additive and deny-all, with no writers yet.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 (tracer) | Reservation-content shapes (migration 106), test, smoke start | eeef7daa |
| 2 | Fleet, assignment vehicle link, exchange log, test flag (migration 107), smoke completed | 3e1427a3 |

## Verification

- `npx vitest run tests/gnet-data-model-migration.test.ts tests/gnet-intake-migration.test.ts`: 53 passed (25 in the new file, 28 from 95-01).
- `npx tsc --noEmit`: no errors in the new test file.
- Live proof NOT run here (executors have no Supabase access). The orchestrator applies 106 and 107 and runs `95-02-smoke-106-107.sql` in plan 95-07; success is an error message starting `SMOKE_OK_107`, a failure is `SMOKE_FAIL_107 <step>`.
- To confirm live before applying 106: the inline CHECK from migration 089 is assumed to be named `booking_stops_position_check`; `DROP CONSTRAINT IF EXISTS` would silently leave the old 1..5 CHECK in place if the name differs (the smoke's position 12 insert would then fail and expose it).

## Threat model coverage

| Threat | Mitigation in this plan |
| ------ | ----------------------- |
| T-95-07 | RLS on, four deny policies and REVOKE ALL FROM anon, authenticated on all five new tables; text test pins each |
| T-95-08 | Transferred: no writer yet; 106/107 headers state that erasure coverage arrives in Phase 96 (passengers, notes, parts) and Phase 100 (exchange log); test pins the header text |
| T-95-09 | gnet_exchange_log has no authorization/token column (test asserts), header says the Phase 100 writer strips credentials from bodies |

## Deviations from Plan

None - plan executed as written. The `stop_position` rule is expressed as a column CHECK (1..20) plus a named table CHECK for the scope link, which is the plan's two constraints written as two statements.

## Known Stubs

None.

## Threat Flags

None. All new surface (five tables, two columns) is in the plan's threat model.

## Self-Check: PASSED

- FOUND: supabase/migrations/106_gnet_reservation_content.sql, supabase/migrations/107_gnet_fleet_exchange_log.sql, tests/gnet-data-model-migration.test.ts, .planning/phases/95-reliable-intake-partner-mapping/95-02-smoke-106-107.sql
- FOUND commits: eeef7daa, 3e1427a3
