---
phase: 98-chauffeur-vehicle-closing-charges
plan: 17
subsystem: database
tags: [supabase, schema-push, checkpoint, security, gnet]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: migrations 113 (98-01), 114 (98-02), 115 (98-03) and their rolled-back smoke files
provides:
  - Migrations 113, 114 and 115 live on production, locked down and smoke-proven
  - Phase 97 ledger rules re-proven after 114 re-created gnet_push_claim and gnet_push_manual_resend
  - 98-17-LIVE-APPLY.md with the evidence and the deploy order
affects: [98-18, 99]

actuals:
  tasks: 3
  commits: 1

tech-stack:
  added: []
  patterns:
    - "Live apply by the orchestrator through the Supabase MCP after an explicit owner decision; md5(prosrc) on prod compared with the file body for every function"

key-files:
  created:
    - .planning/phases/98-chauffeur-vehicle-closing-charges/98-17-LIVE-APPLY.md
  modified: []

key-decisions:
  - "decision=apply-now (owner, 2026-12-19)"
  - "The SQL sent to apply_migration had comments outside dollar-quoted bodies removed; bodies unchanged and proven by md5"

requirements-completed: []

duration: 25min
completed: 2026-12-19
---

# Phase 98 Plan 17: live apply of migrations 113-115 — Summary

**Migrations 113, 114 and 115 are live on production; five rolled-back smokes passed on the first run and nothing was left behind.**

## Performance

- **Tasks:** 3 (owner decision, orchestrator apply, evidence check)
- **Files modified:** 1 (the evidence file)

## Accomplishments

- Owner chose `apply-now` at the checkpoint.
- Numbering re-checked on prod and `origin/main`: 112 was the highest, 113-115 were free.
- Pre-checks: `fleet_vehicles` empty, `driver_assignments.status` allows `declined`, 2 `assigned` bookings in the next
  30 days (the extra reminder recipients of D-23), 6 drivers all with a phone.
- Applied 113, 114, 115 in order (versions 20261219223614, 20261219223923, 20261219224245).
- `md5(prosrc)` on prod equals the file body for all ten new or re-created functions; the live erasure function before
  the apply equalled the 109 body, and the 115 body is that body plus one block.
- Grants: the eight app-facing functions are closed to anon and authenticated and open to service_role; the two internal
  helpers are closed to service_role too. RLS is on for `gnet_close_versions` and `booking_stop_marks`.
- Smokes: `SMOKE_OK_113`, `SMOKE_OK_114`, `SMOKE_OK_115`, and the Phase 97 smokes `SMOKE_OK_111` and `SMOKE_OK_112`
  re-run after the claim and resend were re-created.
- Cleanup counts are all zero.

## Task Commits

1. **Evidence and summary** — `security(98-17): migrations 113-115 applied live, grants and md5 verified, five smokes green`

## Files Created/Modified

- `.planning/phases/98-chauffeur-vehicle-closing-charges/98-17-LIVE-APPLY.md` — decision, numbering, pre-checks, apply,
  grants, smoke output, cleanup, deploy order.

## Decisions Made

- `apply-now` (owner). Any further SQL change is migration 116.

## Deviations from Plan

- The plan says to apply "each file's full text" and to run the Phase 97 smokes "verbatim". The MCP takes the SQL as
  typed text, so full-line comments and blank lines outside dollar-quoted bodies were left out of the three migrations,
  and the header comment blocks were left out of the five smokes. Function bodies and DO blocks were sent unchanged; the
  md5 table in the evidence file proves the live functions equal the committed files.
- The pre-check for D-23 used `pickup_date` (a text column cast to date) instead of `pickup_utc`.

## Issues Encountered

None. All five smokes passed on the first run.

## User Setup Required

None for this plan. Deploy-day checks are listed in `98-17-LIVE-APPLY.md` ("Still open after this apply") and belong to
plan 98-18.

## Next Phase Readiness

- The schema the Phase 98 code selects is live; the code can be deployed (after or together with the Phase 97 code).
- Plan 98-18 (owner actions) is the last plan of the phase.

## Self-Check: PASSED

- `98-17-LIVE-APPLY.md` contains SMOKE_OK_111, SMOKE_OK_112, SMOKE_OK_113, SMOKE_OK_114, SMOKE_OK_115, the sections
  Numbering and Deploy order, `fleet_vehicles_count=0`, and `anon_execute=false` ten times.
- `npx vitest run tests/migration-113.test.ts tests/migration-114.test.ts tests/migration-115.test.ts
  tests/migration-111.test.ts tests/migration-112.test.ts`: 5 files, 215 tests passed.
