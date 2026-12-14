---
phase: 95-reliable-intake-partner-mapping
plan: 07
subsystem: database
tags: [gnet, supabase, migration, live-apply, security, checkpoint]
requires: [95-01, 95-02]
provides:
  - "Production schema of migrations 104-107 (partners, vehicle types, intake functions, reservation content, fleet, exchange log, is_test)"
  - "Evidence file 95-07-LIVE-APPLY.md with SMOKE_OK_105 and SMOKE_OK_107"
affects: [95-08, 95-12, 95-13, phase-96, phase-98, phase-100]
tech-stack:
  added: []
  patterns:
    - "orchestrator-run live apply through the Supabase MCP, one apply_migration per file, rolled-back smokes as proof"
key-files:
  created:
    - .planning/phases/95-reliable-intake-partner-mapping/95-07-LIVE-APPLY.md
  modified:
    - .planning/phases/95-reliable-intake-partner-mapping/95-01-smoke-104-105.sql
key-decisions:
  - "The first smoke failure was a defect in the smoke file (same-expression read-back), so the smoke was fixed and no migration was edited"
requirements-completed: []
status: complete
commits: 2
---

# Phase 95 Plan 07: Live schema push Summary

Migrations 104-107 are applied to the production Supabase project and proven by both rolled-back smokes; nothing was left behind.

## What was done

- **Task 1 (orchestrator checkpoint).** Pre-checks passed (highest migration 103, `booking_stops_position_check` present, 1 informational orphan, 25 `gnet_bookings`). The owner confirmed the apply in the Supabase dialog. The four migrations were applied one at a time, each `success`. Post-checks: the three functions are `anon=false authenticated=false service_role=true`; RLS is on for all seven new tables; `gnet_vehicle_types=12 exact=3`; one service partner `GNet - no account`; `partner_id_null=0`; `price_calc_state_null=0`. Both smokes ended in their `SMOKE_OK` line. Cleanup check found zero smoke rows.
- **Task 2 (run by the orchestrator instead of an executor).** The evidence greps pass, `anon_execute=false` appears for each of the three functions, and `npx vitest run tests/gnet-intake-migration.test.ts tests/gnet-data-model-migration.test.ts` passes (2 files, 53 tests), so the files on disk are the ones applied.

## Deviations from Plan

1. **[Rule 1 - Bug] Smoke file 95-01-smoke-104-105.sql.** The first run failed with `SMOKE_FAIL_105 price_applied`. Test 10 called `gnet_apply_price` and read the row back in one IF expression, so the sub-selects saw the snapshot from before the function's write. A rolled-back diagnostic showed the function correct. The smoke now stores the call result in a variable before reading back (same change for the agreed-amount and res_no_conflict calls). Commit `e9bf675c`. No migration changed.
2. **Task 2 was done by the orchestrator**, not a spawned executor: it is two greps and one test run on files the orchestrator had just written.
3. The first `apply_migration` request expired unanswered after 10 minutes; nothing was applied by it. The owner then asked for the request to be repeated and confirmed it.

## Commits

- `e9bf675c` fix(95-01): read back after the call in the 104-105 smoke
- `3f4e0577` security(95-07): record the live apply of migrations 104-107

## Notes for later plans

- Rows the still-deployed route writes before the new route ships keep `partner_id` and `price_calc_state` NULL. The backfill in 104 is idempotent and can be re-run after the route switch (95-12/95-13 deploy).
- The Supabase security advisors list no Phase 95 object.

## Self-Check: PASSED
