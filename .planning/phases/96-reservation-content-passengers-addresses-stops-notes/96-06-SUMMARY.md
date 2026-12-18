---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 06
subsystem: database
tags: [gnet, supabase, schema-push, checkpoint, security]

requires:
  - phase: 96-reservation-content-passengers-addresses-stops-notes
    provides: migration 109 file, its text tests and the rolled-back smoke (plan 96-01)
provides:
  - "Migration 109 live on production: gnet_write_content, re-created gnet_intake_new and erasure_anonymise_person, booking_notes.visible_to_driver / context / scope 'other' / affiliate-hidden CHECK, bookings.booked_minutes"
  - "96-06-LIVE-APPLY.md: decision, pre-checks, apply, grants, columns, smoke, cleanup"
affects: [96-07, 96-08, 96-14, gnet-farmin-route, driver-view, admin-booking-panel]

actuals:
  tasks: 3
  commits: 1

key-files:
  created:
    - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-06-LIVE-APPLY.md
  modified: []

key-decisions:
  - "Owner chose apply-now (2026-12-17): 109 is live before the Phase 96 code ships; a defect found later needs migration 110"
  - "The SQL sent had shortened comments outside the function bodies; md5 of the three live function bodies equals the committed file"

requirements-completed: []
---

# Plan 96-06: live apply of migration 109

Migration 109 is applied to the production database and proven by the rolled-back smoke.

## What was done

1. **Task 1 (decision):** the owner chose `apply-now`.
2. **Task 2 (orchestrator, Supabase MCP):** read-only pre-checks (highest migration 108, constraint name
   `booking_notes_scope_check`, zero note rows), one `apply_migration` call, post-checks of grants, columns and
   constraints, the full smoke `96-01-smoke-109.sql`, and the cleanup counts. Evidence in `96-06-LIVE-APPLY.md`.
3. **Task 3 (check):** the evidence file has `SMOKE_OK_109`, `scope_check_name=booking_notes_scope_check` and three
   `anon_execute=false` lines; `tests/migration-109.test.ts`, `tests/gnet-intake-migration.test.ts` and
   `tests/migration-096.test.ts` pass (76 tests).

## Results

- Smoke: `SMOKE_OK_109` with all 18 tokens, nothing left behind.
- Grants: anon and authenticated cannot execute any of the three functions; service_role can.
- Live function bodies are byte-identical to the committed file (md5 of `prosrc`).

## Deviations

- The first `apply_migration` call expired after 10 minutes without an answer; the second call, sent at the owner's
  request, succeeded. Nothing was applied by the first call.
- No fix to migration 109 was needed.

## Notes for later plans

- The currently deployed route sends no `content` key, so production intake behaves as before until Phase 96 ships.
- Plan 96-14 (backfill of open GNet bookings) can now run: the writer exists live.

## Self-Check: PASSED
