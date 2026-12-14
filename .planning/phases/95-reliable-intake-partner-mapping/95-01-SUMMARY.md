---
phase: 95-reliable-intake-partner-mapping
plan: 01
subsystem: database
tags: [gnet, supabase, migration, rpc, security, advisory-lock, outbox]
requires: []
provides:
  - "public.gnet_partners (deny-all RLS, partial unique index on account_number, one service record 'GNet - no account')"
  - "public.gnet_vehicle_types seeded with the 12 retired code-map rows (is_exact true for SEDAN, SEDAN_LUX, VAN_MINI_LUXURY)"
  - "gnet_bookings snapshot columns: partner_id, account_number, requester_id, requested_vehicle_type, mapped_vehicle_class, mapping_exact, pickup_tz, pickup_tz_source, price_calc_state"
  - "public.gnet_intake_new: exactly-once NEW under a per-transaction advisory lock, outbox job in the same transaction"
  - "public.gnet_find_booking: CANCEL lookup that waits for an in-flight NEW"
  - "public.gnet_apply_price: compare-and-set price write that never overrides an agreed amount"
  - "rolled-back smoke 95-01-smoke-104-105.sql ending in SMOKE_OK_105"
affects: [95-02, 95-05, 95-07, 95-12, phase-96, phase-100]
tech-stack:
  added: []
  patterns:
    - "per-key pg_advisory_xact_lock before lookup (064 outbox_claim idiom) for exactly-once intake"
    - "explicit INSERT column list read key by key from jsonb, never a record-populating helper"
    - "unique_violation handler discriminated by CONSTRAINT_NAME, re-raise otherwise"
    - "text contract test with a missing-file-tolerant loader so RED fails on assertions"
key-files:
  created:
    - supabase/migrations/104_gnet_partners_vehicle_types.sql
    - supabase/migrations/105_gnet_intake.sql
    - tests/gnet-intake-migration.test.ts
    - .planning/phases/95-reliable-intake-partner-mapping/95-01-smoke-104-105.sql
  modified: []
key-decisions:
  - "Partner record promoted to the primary noun: every GNet booking points at exactly one gnet_partners row (a real account or the service record); the account text in notes becomes display detail only"
  - "price_calc_state has no column default, so rows written by the still-deployed route stay NULL; the RPC writes 'pending' and the backfill sets 'done' for old rows"
  - "Backfilled partners are reviewed with no email; auto-created partners are to_review"
  - "gnet_set_updated_at() trigger function added (not in plan) so both new tables keep updated_at current, following the 064 convention"
requirements-completed: []
status: complete
commits: 4
plan_head_before: 06114d7e3c304bb0e0aa239c0ed62f8d87cb2226
plan_head_after: a0da854b81622a2c28e28f094d02d6169e405a7d
actuals:
  tokens: 10900
  tasks: 2
  commits: 4
---

# Phase 95 Plan 01: Partner tables and exactly-once intake RPCs Summary

Migrations 104 and 105 add the partner and vehicle-type tables (seed and idempotent backfill) and three service-role-only RPCs: `gnet_intake_new` (per-transaction advisory lock, partner resolution, bookings plus gnet_bookings plus `gnet.price` outbox row in one transaction), `gnet_find_booking` (CANCEL lookup under the same lock) and `gnet_apply_price` (never overrides an agreed amount).

## Tasks

| Task | Name | Commits |
| ---- | ---- | ------- |
| 1 (tracer) | Partners table, snapshot columns, gnet_intake_new | RED 63033c22, GREEN 46b635ef |
| 2 | Vehicle types seed, backfill, gnet_find_booking, gnet_apply_price | RED dd7cb99d, GREEN a0da854b |

## Verification

- `npx vitest run tests/gnet-intake-migration.test.ts`: 28 passed (13 after task 1, 15 more after task 2).
- `npx vitest run tests/outbox-migrations.test.ts`: passed (no regression in directory-scanning migration tests).
- RED evidence: both RED runs failed on assertion expectations (13 of 13 and 15 of 28), not on read errors, because the test loaders return an empty string for a missing file or function.
- `npx tsc --noEmit`: no errors in the new test file. The worktree reports 25 errors, all in other `tests/` files, none touched by this plan.
- Live proof is NOT run here: executors have no Supabase access. The orchestrator applies 104 and 105 and runs `95-01-smoke-104-105.sql` in plan 95-07; success is an error message starting `SMOKE_OK_105`, a failure is `SMOKE_FAIL_105 <step>`.

## Threat model coverage

| Threat | Mitigation in this plan |
| ------ | ----------------------- |
| T-95-01 | Explicit bookings column list read key by key; booking_source, status, amounts, distance hard-coded; text test pins it, `pickup_utc` never named |
| T-95-02 | All three functions SECURITY DEFINER, `SET search_path = ''`, REVOKE FROM PUBLIC, anon, authenticated, GRANT to service_role; text test counts 3 of each |
| T-95-03 | Advisory lock before lookup plus the existing UNIQUE(transaction_id); replay returns the original booking (smoke steps 1-3) |
| T-95-04 | RLS on with four deny policies and REVOKE ALL on both new tables |
| T-95-06 | unique_violation handler returns `res_no_conflict` only for `gnet_bookings_gnet_res_no_key`, re-raises everything else |

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] updated_at maintenance for the new tables**
- **Found during:** Task 1
- **Issue:** The plan gives both tables `updated_at` but no trigger; admin edits in later plans would leave it stale.
- **Fix:** Added `public.gnet_set_updated_at()` (not SECURITY DEFINER, empty search_path) and a BEFORE UPDATE trigger on both tables, matching migration 064.
- **Files modified:** supabase/migrations/104_gnet_partners_vehicle_types.sql
- **Commit:** 46b635ef, a0da854b

**2. [Rule 3 - Blocking] Commit prefix on RED commits**
- **Issue:** The plan requires a `security:` prefix on every commit of this phase, while the generic TDD gate looks for `test(95-01):` on RED commits.
- **Fix:** Followed the plan: all four commits use `security(95-01):`. This is a type `execute` plan, so the plan-level TDD gate does not apply; RED/GREEN order is visible in the log (63033c22 then 46b635ef, dd7cb99d then a0da854b).

### Deferred (out of scope)

- `tests/booking-status-migration.test.ts` fails to load in this worktree because it reads `.planning/phases/87-status-service-driver-step-flow/87-02-smoke.sql`, which was archived to `.planning/milestones/v5.0-phases/`. Pre-existing and unrelated; not fixed.

## Known Stubs

None.

## Threat Flags

None. All new surface (two tables, three functions) is in the plan's threat model.

## Notes for later plans

- The route in plan 95-12 must pass an already-sanitised `p_account_number` (no CR/LF, at most 100 chars); the table CHECK raises `check_violation` rather than truncating.
- `gnet_apply_price` raises on a zero or negative amount, so the price worker must treat a failed calculation as `price_calc_state = 'failed'` itself instead of calling it.
- Rows written by the old route between migration and deploy keep `partner_id` NULL; the 104 backfill is idempotent and can be re-run after the route switch.

## Self-Check: PASSED

- FOUND: supabase/migrations/104_gnet_partners_vehicle_types.sql, supabase/migrations/105_gnet_intake.sql, tests/gnet-intake-migration.test.ts, .planning/phases/95-reliable-intake-partner-mapping/95-01-smoke-104-105.sql
- FOUND commits: 63033c22, 46b635ef, dd7cb99d, a0da854b
