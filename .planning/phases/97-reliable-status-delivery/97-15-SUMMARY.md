---
phase: 97-reliable-status-delivery
plan: 15
subsystem: database
tags: [gnet, supabase, schema-push, checkpoint, security, gap-closure]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: supabase/migrations/112_gnet_push_review_fixes.sql and 97-13-smoke-112.sql (plans 97-13, 97-14)
provides:
  - migration 112 live on production (gnet_push_plan, gnet_push_claim and the six-argument gnet_push_record replaced; the five-argument gnet_push_record dropped)
  - 97-15-LIVE-APPLY.md with pre-checks, grants, md5 parity, both smokes, cleanup and the deploy order
affects: [phase-98, phase-102]

actuals:
  tasks: 3
  commits: 1

key-files:
  created:
    - .planning/phases/97-reliable-status-delivery/97-15-LIVE-APPLY.md
  modified: []

key-decisions:
  - "decision=apply-now (owner, 2026-12-18): production calls none of the three functions, no open ledger row, the SQL had never run in Postgres"
  - "The number 112 was already taken live by 112_booking_change_requests (another session, unrelated table). Applied under the planned name anyway: the repo already has duplicate numbers, ordering is by timestamp version, file names differ. Next free number is 113."
---

# Phase 97 Plan 15: live apply of migration 112 — Summary

**Migration 112 is live on production, locked to service_role, md5-equal to the file and proven by both rolled-back smokes on the first run; nothing in the migration had to change.**

## What happened

1. **Decision (Task 1):** the owner chose `apply-now`.
2. **Apply (Task 2), by the orchestrator through the Supabase MCP:**
   - pre-checks: the ten 111 functions unchanged since 97-03 (md5), ledger 91 delivered rows and nothing else, 27 GNet
     bookings all closed, no `gnet.push` outbox row;
   - `apply_migration 112_gnet_push_review_fixes` succeeded on the first attempt (version 20261218222928);
   - the three functions: anon and authenticated cannot execute, service_role can; SECURITY DEFINER with an empty
     search_path; the five-argument `gnet_push_record` is gone;
   - live bodies equal the file (three of three); the seven untouched 111 functions keep their md5;
   - `SMOKE_OK_112` with all 18 tokens, first run;
   - the 111 smoke re-run verbatim: `SMOKE_OK_111` with the same 33 tokens, first run;
   - cleanup: no smoke booking, partner, ledger or outbox row; all counts as before.
3. **Evidence check (Task 3):** the evidence greps pass, `tests/migration-112.test.ts` and `tests/migration-111.test.ts`
   pass, the 111 file hash is unchanged.

## Deviations

- **Pre-check "highest applied migration is 111" did not hold.** `112_booking_change_requests` had been applied by
  another session earlier the same day (new table for change requests; no function, no trigger, nothing GNet). Read
  before the apply and judged unrelated; recorded in the evidence file. Two migrations now carry the number 112.

## What is still open

- The Phase 97 code is not deployed and the branch is not pushed. Deploy only a commit that contains plan 97-14.
- After the deploy: the merge-day checklist of `97-03-LIVE-APPLY.md` (backfill re-run, drift query, robot pass, CANCEL
  probe) — owner steps.
- Any further change to the three functions needs migration 113 or later.

## Self-Check: PASSED
