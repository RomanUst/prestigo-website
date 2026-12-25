---
phase: 97-reliable-status-delivery
plan: 03
subsystem: database
tags: [gnet, supabase, schema-push, checkpoint, security]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: supabase/migrations/111_gnet_status_pushes.sql and 97-01-smoke-111.sql (plan 97-01)
provides:
  - migration 111 live on production (ledger gnet_status_pushes, six gnet_bookings columns, ten functions)
  - one-time backfill of the 27 existing GNet bookings (91 delivered ledger rows, all exchanges closed)
  - 97-03-LIVE-APPLY.md with grants, backfill, smoke and the post-deploy checklist
affects: [97-04, 97-05, 97-06, 97-08, 97-09, 97-10, 97-11, phase-98, phase-102]

actuals:
  tasks: 3
  commits: 1

key-files:
  created:
    - .planning/phases/97-reliable-status-delivery/97-03-LIVE-APPLY.md
  modified: []

key-decisions:
  - "decision=apply-now (owner, 2026-12-18): no open GNet booking, the deployed code reads none of the new objects, and the SQL had never run in Postgres"
  - "No dry run before the apply: apply_migration is atomic, and the plan routes a defect found by the smoke to a follow-up migration; none was needed"
---

# Phase 97 Plan 03: live apply of migration 111 — Summary

**Migration 111 is live on production, locked to service_role, backfilled and proven by the rolled-back smoke on the first run; nothing in migration 111 had to change.**

## What happened

1. **Decision (Task 1):** the owner chose `apply-now`.
2. **Apply (Task 2), by the orchestrator through the Supabase MCP:**
   - pre-checks: highest migration 110, no ledger, no open GNet booking; the functions and columns the migration
     depends on were checked against the live schema first;
   - `apply_migration 111_gnet_status_pushes` succeeded on the first attempt;
   - all ten functions: anon and authenticated cannot execute, service_role can; live function bodies equal the file
     (md5 of `prosrc` against the file bodies, ten of ten);
   - RLS is on for `gnet_status_pushes`; the six new `gnet_bookings` columns exist;
   - backfill: 27 bookings, 27 exchanges closed (CLOSE 12, CONFIRMED 7, no code 8), 91 delivered ledger rows,
     drift query zero rows;
   - smoke `97-01-smoke-111.sql`: `SMOKE_OK_111` with all 33 tokens, first run;
   - cleanup: no smoke booking, partner, ledger, outbox or config row left.
3. **Evidence check (Task 3):** every required line is in `97-03-LIVE-APPLY.md` (SMOKE_OK_111, drift_rows=0,
   rls_gnet_status_pushes=true, ten `anon_execute=false`, the Post-deploy checklist with steps (a)-(d));
   `tests/migration-111.test.ts` passes 62/62 against the unchanged file.

## Deviations from Plan

- The plan expected about 25 `gnet_bookings` rows. There were 21 at the first pre-check and 27 at apply time: six robot
  reservations arrived on 2026-12-18 (all cancelled, nothing pushed). All 27 were backfilled; none was open.
- The applied text had the comments outside the function bodies shortened. Statements and function bodies are
  identical to the file (md5 check), so the file stays the source of truth.

## Open items carried forward

- Post-deploy checklist (a)-(d) in `97-03-LIVE-APPLY.md` runs on merge day: backfill re-run, drift query, the owner's
  robot pass (press Close trip inside the robot's step window) and the cancel probe on an assigned gnettest trip.
- Still assumptions until that robot pass: head-of-line order under FI-24, the HTTP form of GNet's refusal of a
  provider CANCEL (A6), and whether the partner sees the decline reason sent with REJECT (A1).

## Self-Check: PASSED

- `97-03-LIVE-APPLY.md` exists and carries every acceptance line.
- Migration text test green (62/62).
- No source file changed in this plan.
