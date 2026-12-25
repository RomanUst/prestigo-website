---
phase: 97-reliable-status-delivery
plan: 01
subsystem: database
tags: [gnet, supabase, migration, security, postgres, ledger]

requires:
  - phase: 95-reliable-intake-partner-mapping
    provides: gnet_bookings, gnet_intake_new, integration outbox with a gnet.price job
  - phase: 96-reservation-content-passengers-addresses-stops-notes
    provides: migration 110 (next number 111)
provides:
  - gnet_status_pushes per-code delivery ledger with a once-per-code partial unique index
  - gnet_push_plan, gnet_push_claim, gnet_push_record (order, once-only, retries, end of exchange)
  - gnet_decline_reservation, gnet_close_trip, gnet_push_manual_resend, gnet_mark_partner_cancel, gnet_claim_auth_alert
  - gnet_push_backfill_legacy (runs once inside the migration)
  - 97-01-smoke-111.sql rolled-back live smoke (plan 97-03 runs it)
affects: [97-02, 97-03, 97-04, 97-05, 97-06, 97-08, phase-98, phase-100]

plan_head_before: 7753e3fa3788d8ab0018e55b3e750d24032f859c
plan_head_after: 16599a6b3314933683f60f1dc1e7f2cace0ff76c

actuals:
  tokens: 21300
  tasks: 3
  commits: 6

tech-stack:
  added: []
  patterns:
    - "Per-booking mutex: SELECT ... FOR UPDATE on the gnet_bookings row as the first statement of every ledger function"
    - "Head-only claim: only the lowest-seq undelivered row is ever handed out"
    - "Compare-and-set throttle on integration_config (one row per deployment)"

key-files:
  created:
    - supabase/migrations/111_gnet_status_pushes.sql
    - tests/migration-111.test.ts
    - .planning/phases/97-reliable-status-delivery/97-01-smoke-111.sql
  modified: []

key-decisions:
  - "gnet_close_trip plans CLOSE first and writes closed_total_eur only when a row was planned, so a refused plan leaves no stray total"
  - "gnet_push_record raises on an unknown row id and on an unknown result; a record on a row that is no longer sending returns its current state untouched"
  - "A sending row with a NULL lease counts as lease-expired in claim and manual resend"
  - "Back-filled chain rows get empty extras; only the target row carries p_extras"

patterns-established:
  - "Each ledger function re-REVOKEs PUBLIC, anon, authenticated and grants service_role with its exact signature"

requirements-completed: [STAT-01, STAT-02, STAT-09, STAT-10]

coverage:
  - id: D1
    description: "Ledger table, six gnet_bookings columns, once-index and RLS lockdown in migration 111"
    requirement: STAT-01
    verification:
      - kind: unit
        ref: "tests/migration-111.test.ts#111 task 1: the ledger table"
        status: pass
      - kind: integration
        ref: "97-01-smoke-111.sql (plan 97-03, live, rolled back)"
        status: unknown
    human_judgment: false
  - id: D2
    description: "plan / claim / record functions: back-fill, head-only claim, retry cap of six sends, exchange end"
    requirement: STAT-02
    verification:
      - kind: unit
        ref: "tests/migration-111.test.ts#111 task 1: gnet_push_plan, gnet_push_claim, gnet_push_record"
        status: pass
      - kind: integration
        ref: "97-01-smoke-111.sql steps plan_one, step_back, head_only, retry_wait, cap_six"
        status: unknown
    human_judgment: false
  - id: D3
    description: "Decline, close, manual re-send, partner cancel, sign-in alert throttle and the legacy backfill"
    requirement: STAT-09
    verification:
      - kind: unit
        ref: "tests/migration-111.test.ts#111 task 2 and task 3"
        status: pass
      - kind: integration
        ref: "97-01-smoke-111.sql (plan 97-03, live, rolled back)"
        status: unknown
    human_judgment: false

duration: 45min
completed: 2026-12-18
status: complete
---

# Phase 97 Plan 01: Status delivery ledger and RPCs Summary

**Migration 111 adds a per-code GNet delivery ledger and ten service-role-only Postgres functions that serialise order, once-only delivery, retries (first send plus five retries), end of exchange, decline, close, manual re-send and the sign-in alert throttle, plus a backfill of the existing bookings and a rolled-back live smoke.**

## Performance

- **Duration:** about 45 min
- **Started:** 2026-12-18T11:45:00Z (approx.)
- **Completed:** 2026-12-18T12:31:00Z
- **Tasks:** 3 (task 1 is the tracer)
- **Files created:** 3

## Accomplishments

- `public.gnet_status_pushes` with ten-code, seven-state and two-kind CHECKs, the partial unique index `gnet_status_pushes_once`, deny-all RLS and `REVOKE ALL` from anon and authenticated; six additive `gnet_bookings` columns.
- `gnet_push_plan` locks the booking row, back-fills skipped chain codes in order, plans nothing for a step back or replay, supersedes open rows on CANCEL/REJECT, plans update rows only when nothing is waiting, and enqueues a `gnet.push:<id>:s<epoch>` watchdog 60 seconds out.
- `gnet_push_claim` hands out only the head row; `gnet_push_record` counts failures (sixth failure exhausts and reports `exhausted` once), refuses never retry, and closes the exchange on CANCEL, REJECT, NO_SHOW or CLOSE while keeping the legacy `last_push_*` summary current.
- Decline goes through `advance_booking_status` (source `admin_gnet_decline`) and plans REJECT in the same transaction; close stores the total in `closed_total_eur` and never touches `agreed_amount_eur`.
- `gnet_push_backfill_legacy()` converts the 25 production rows' legacy summary into delivered ledger rows and runs once at the end of the migration.
- `tests/migration-111.test.ts`: 62 comment-stripped text assertions. `97-01-smoke-111.sql`: 33 named proof steps ending in `SMOKE_OK_111`.

## Task Commits

1. Task 1 (tracer) RED `90f1f41c` test; GREEN `f9927cec` security: ledger, plan, claim, record
2. Task 2 RED `ff4d4f8b` test; GREEN `30064121` security: decline, close, resend, partner cancel, alert throttle
3. Task 3 RED `a0d5c93c` test; GREEN `16599a6b` security: backfill and smoke

## Verification

- `npx vitest run tests/migration-111.test.ts`: 62/62 pass.
- `npx tsc --noEmit`: no error in `tests/migration-111.test.ts`. `npx eslint --quiet tests/migration-111.test.ts`: clean.
- Tracer feedback gate: the plan's `<verify>` re-ran green before expanding.

## Deviations from Plan

- **[Commit prefix]** The plan's output note asks for the `security:` prefix; GREEN commits use `security(97-01):` and RED commits use `test(97-01):`. The plan is `type: execute`, so the plan-level TDD gate does not apply; the formal `check tdd-red-evidence` record was not written, RED was shown by the test run (33, 17 and 11 expectation failures before each GREEN).
- **[Minor, Rule 1]** `gnet_close_trip` plans CLOSE before writing `closed_total_eur` (the plan listed the UPDATE first) so a plan that adds no row leaves no orphan total. Result shape is unchanged.
- **[Addition]** The smoke adds a sixth throwaway booking (SMOKE-97-F) to prove "error set means one rank less" in the backfill, and splits the two stateful boolean checks into sequential statements because SQL does not guarantee evaluation order inside one AND.

## Pending for the orchestrator (plan 97-03)

- **PENDING: apply `supabase/migrations/111_gnet_status_pushes.sql` live** (this run has no Supabase MCP and applied nothing). Includes the one-time backfill call at the end.
- **PENDING: run `97-01-smoke-111.sql`** through the Supabase MCP; expected result is an error starting `SMOKE_OK_111`. The SQL has never been executed against a Postgres (no local database); the text test pins its rules, the smoke is the first real execution, so expect possible small syntax fixes there.
- **PENDING: check live grants** with `has_function_privilege` for anon, authenticated and service_role on all ten functions (T-97-01).
- `ORCHESTRATOR_MCP_REQUIRED`

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model; every new function is SECURITY DEFINER with `SET search_path = ''` and service_role only. No dynamic SQL; the decline comment and GNet error text reach SQL only as typed parameters.

## Self-Check: PASSED

- supabase/migrations/111_gnet_status_pushes.sql, tests/migration-111.test.ts and 97-01-smoke-111.sql exist.
- Commits 90f1f41c, f9927cec, ff4d4f8b, 30064121, a0d5c93c, 16599a6b exist on docs/97-context.
