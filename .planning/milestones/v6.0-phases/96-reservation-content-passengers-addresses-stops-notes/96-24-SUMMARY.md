---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 24
subsystem: database
tags: [gnet, supabase, schema-push, checkpoint, security, gap-closure]
gap_closure: true

requires:
  - phase: 96-reservation-content-passengers-addresses-stops-notes
    provides: migration 110 file, its text tests and the rolled-back smoke (plan 96-19)
provides:
  - "Migration 110 live on production: gnet_write_content(uuid, jsonb, boolean), gnet_apply_update, admin_set_note_visibility, erasure_booking_ids with passenger matches"
  - "96-24-LIVE-APPLY.md: decision, pre-checks, dry run, apply, md5 table, grants, smoke, cleanup, deploy gate"
  - "96-REVIEW-DISPOSITION.md: 12 findings fixed, 8 deferred, 0 open"
affects: [deploy, 96-VERIFICATION, post-deploy P1-P5 of 96-14]

actuals:
  tasks: 3
  commits: 1

key-files:
  created:
    - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-24-LIVE-APPLY.md
  modified:
    - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-REVIEW-DISPOSITION.md
    - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-19-smoke-110.sql

key-decisions:
  - "Owner chose apply-now before the file existed; 110 was applied right after 96-19 instead of after 96-22/96-23 (plan checker: safe for production, the deployed code calls none of the functions)"
  - "A rolled-back dry run (migration + md5 check + smoke in one transaction) ran before the real apply and caught a smoke DATA defect: the live phone normaliser drops +4200 placeholders; the smoke now uses +999 numbers. Migration 110 itself was not changed"
  - "Owner question Q1 (rule R5: new or changed note text on a partner UPDATE arrives hidden) stays open and must be answered before the merge to main; a different answer is migration 111"

requirements-completed: []
---

# Plan 96-24: live apply of migration 110

Migration 110 is applied to the production database, byte-identical to the committed file, and proven by the
rolled-back smoke (`SMOKE_OK_110`, 27 tokens).

## What was done

1. **Task 1 (decision):** `apply-now`, decided by the owner in advance and confirmed on 2026-12-18.
2. **Task 2 (orchestrator, Supabase MCP):** read-only pre-checks (`prod_calls_writer=0`, writer signature
   `(uuid, jsonb)`, no new functions yet); a rolled-back dry run; one `apply_migration` call; md5 of the four function
   bodies against the file; grants; the full smoke; cleanup counts. Evidence in `96-24-LIVE-APPLY.md`, ending
   `DEPLOY_GATE: open`.
3. **Task 3 (records):** the evidence file has every required line and no personal data;
   `tests/migration-110.test.ts`, `tests/migration-109.test.ts`, `tests/gnet-content-contract.test.ts` and
   `tests/erasure-migration.test.ts` pass (123 tests); `96-REVIEW-DISPOSITION.md` records CR-01, WR-01 to WR-10 and
   IN-01 as fixed with their plans and IN-02 to IN-09 as deferred with reasons.

## Results

- The three CR-01 paths end hidden on the live database: `other_changed_hidden`, `stop_shift_hidden`, `resend_hidden`.
- `intake_two_arg`: the live `gnet_intake_new` (not re-created) still resolves its two-argument writer call.
- anon and authenticated cannot execute any of the four functions.
- Nothing was left behind by the smoke.

## Deviations

- **Order:** the apply ran before plans 96-22 and 96-23 finished (owner decision, checker warning 1). A defect found
  later in 110 needs migration 111.
- **Dry run added** (checker info 4). Its first attempt expired in the Supabase confirmation window; the second ran and
  rolled back on `SMOKE_FAIL_110 erasure_passenger_phone`, a smoke data defect fixed in commit e2389b6b.
- `erasure_booking_ids` is still executable by service_role (a grant that predates 110); 110 revokes PUBLIC, anon and
  authenticated and grants nobody, as planned.

## Left open

- Owner questions Q1 (notes after a partner UPDATE), Q2 (12 h cap of the phone window), Q3 (erasure by a non-lead
  passenger erases the whole booking's personal data).
- Before the PR: re-check the live signatures once more. After the deploy: P1 to P5 of `96-14-LIVE-APPLY.md` and the
  manual checks listed there.

## Self-Check: PASSED
