---
phase: 97-reliable-status-delivery
plan: 13
subsystem: database
tags: [gnet, supabase, migration, security, gap-closure]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: migration 111 (live) with gnet_push_plan, gnet_push_claim, gnet_push_record
provides:
  - supabase/migrations/112_gnet_push_review_fixes.sql (CREATE OR REPLACE of the three functions, REVOKE/GRANT restated)
  - CR-01 fix: update planned while a later code is being sent repeats that code behind it
  - WR-01 fix: a failed send behind a live CANCEL/REJECT is superseded, never retried first
  - WR-02 fix: a cancelled booking hands out only CANCEL or REJECT
  - rolled-back smoke 97-13-smoke-112.sql (SMOKE_OK_112)
affects: [97-14, 97-15]

requirements-completed: [STAT-01, STAT-02, STAT-03, STAT-07, STAT-09]

plan_head_before: 0c558b877660558c8a2cb013f6d35f4090b6f9e2
plan_head_after: 9ea09ad5f3535c91eed872f8fe6a5fb244e07ea6

actuals:
  tokens: 52000
  tasks: 3
  commits: 5

key-files:
  created:
    - supabase/migrations/112_gnet_push_review_fixes.sql
    - tests/migration-112.test.ts
    - .planning/phases/97-reliable-status-delivery/97-13-smoke-112.sql
  modified:
    - tests/migration-111.test.ts
    - tests/helpers/gnet-ledger-double.ts
    - tests/gnet-push-engine.test.ts

key-decisions:
  - "Step (f) of gnet_push_plan reads delivered OR sending status rows; the covered_by_open check stays on pending / failed / exhausted, so a sending row never covers an update (its message predates the change)"
  - "gnet_push_record answers state 'superseded' (not failed) for a failure behind a later live CANCEL/REJECT and skips the legacy last_push_* write; the engine needs no change because it already claims again on any other state"
  - "gnet_push_claim supersedes non-terminal heads of a cancelled booking in a LOOP, leaving a send in flight under a live lease as busy"
  - "111 text test: only the latest-definition case changed; it now accepts the 112 body when 112 defines the function"

duration: 25min
completed: 2026-12-18
---

# Phase 97 Plan 13: Migration 112, rows being sent take part in the ordering rules Summary

Migration 112 re-creates `gnet_push_plan`, `gnet_push_claim` and `gnet_push_record` so that an update never repeats a code older than the one in flight (CR-01), a failed send never retries ahead of a planned CANCEL/REJECT (WR-01), and a cancelled booking hands out only CANCEL or REJECT (WR-02); the ledger double, engine tests and a rolled-back smoke follow.

## Tasks

1. **Task 1 (tracer), CR-01** - RED `5015f7c2` (engine cases failed on the assertion: EN_ROUTE then ASSIGNED reached the partner; price change during CONFIRMED lost), GREEN `5a7a1d42` (112 section 1, double step f, `tests/migration-112.test.ts`, adapted 111 latest-definition case).
2. **Task 2, WR-01 and WR-02** - RED `177ba8cf` (7 failing engine cases), GREEN `8e22d348` (112 sections 2 and 3, double claim/record, text cases carried over from 111 against the 112 bodies, IN-04 unknown-result throw in the double).
3. **Task 3, smoke** - `9ea09ad5` `97-13-smoke-112.sql` with tokens update_repeats_sending, update_behind_sending, price_while_confirm_sending, sending_does_not_cover_pending_does, cancel_behind_sending, busy_not_superseded, failed_superseded_by_cancel, cancel_next, claim_skips_cancelled; ends in `RAISE EXCEPTION 'SMOKE_OK_112 %'`.

## Verification

- `npx vitest run tests/gnet-push-engine.test.ts tests/migration-112.test.ts tests/migration-111.test.ts tests/gnet-push-deliver.test.ts tests/gnet-push-alert.test.ts tests/gnet-push.test.ts tests/webhook-isolation-guard.test.ts`: 7 files, 225 tests, all pass.
- `npx tsc --noEmit`: 25 errors, the baseline, none in touched files.
- `npx eslint --quiet` on the four touched test files: clean.
- `git hash-object supabase/migrations/111_gnet_status_pushes.sql` = `ef8c793b6508b2c8c99d4dd6e3dca87f23c1f217` (unchanged).
- The SQL itself was NOT parsed by Postgres (no database access in this run); live proof is the smoke in plan 97-15.

## Deviations from Plan

None - plan executed as written. Notes: the plan's `verify` skill gate was done by hand (tsc, eslint, the named vitest files); the cases that cover all three functions in `tests/migration-112.test.ts` ("defines only ...", "makes every re-created function SECURITY DEFINER ...") were added in Task 2, once all three functions existed, so Task 1 stayed green.

## Left for the orchestrator (plan 97-15)

- `ORCHESTRATOR_MCP_REQUIRED`: apply `112_gnet_push_review_fixes.sql` after plan 97-14 has extended it, then run `97-13-smoke-112.sql` (expect an error starting `SMOKE_OK_112`), and check the REVOKE/GRANT state of the three functions live.
- Copy the review dispositions of 97-13-PLAN.md (CR-01, WR-01, WR-02 fixed; WR-07, WR-10, IN-07, IN-08 deferred; IN-04 partly folded) into 97-REVIEW-DISPOSITION.md.
- Plan 97-14 updates three carried-over cases of `tests/migration-112.test.ts` by name: the record "has the contract signature and the hardening", the claim "takes a lease: state sending, lease_until from the lease seconds, last_attempt_at", and the grants case "revokes PUBLIC, anon and authenticated and grants service_role on each function with its exact signature". The case "differs from the 111 body in step (f) only" pins the plan body and stays valid as long as 97-14 leaves `gnet_push_plan` alone.

## Threat Flags

None - no new network endpoint, auth path or schema change; the three functions keep their signatures and service_role-only grants (T-97-39..T-97-42 mitigated).

## Known Stubs

None.

## Self-Check: PASSED

- FOUND: supabase/migrations/112_gnet_push_review_fixes.sql, tests/migration-112.test.ts, .planning/phases/97-reliable-status-delivery/97-13-smoke-112.sql
- FOUND commits: 5015f7c2, 5a7a1d42, 177ba8cf, 8e22d348, 9ea09ad5
