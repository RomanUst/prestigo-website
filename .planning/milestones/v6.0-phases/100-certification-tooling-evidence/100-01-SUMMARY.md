---
phase: 100-certification-tooling-evidence
plan: 01
subsystem: database
tags: [gnet, supabase, migration, security, test-flag, plpgsql]

requires:
  - phase: 99-partner-updates-cancellations
    provides: "public.gnet_current_assignment(uuid) of migration 116 (file only, not applied)"
  - phase: 95-reliable-intake-partner-mapping
    provides: "gnet_partners.is_test (104), bookings.is_test (107), gnet_bookings.partner_id"
provides:
  - "Migration 118 sections 1-6 (schema file only, not applied)"
  - "drivers.is_test, gnet_partners.evidence_hold, test_changed_at, test_changed_by"
  - "Intake stamp trigger gnet_bookings_stamp_test"
  - "RPCs gnet_partner_test_preview(uuid) and gnet_partner_set_test(uuid, boolean, uuid), service_role only"
  - "Assignment guard trigger driver_assignments_test_rule (both directions)"
affects: [100-02, 100-04, 100-09, 100-10, 100-16, 100-26]

actuals:
  tokens: 6700
  tasks: 3
  commits: 6
  commits_note: "task commits only; the SUMMARY/state commit comes after"

plan_head_before: 79da931de7eb6628155073fd00b3f50279497a19
plan_head_after: 360e3a1a0de9b1537af5a53d025ca9a953921d85
commits: 6

tech-stack:
  added: []
  patterns:
    - "A row-locked flag read in a trigger (FOR KEY SHARE) paired with FOR UPDATE in the switch RPC"
    - "Text test pins a restated SQL list against the live definition read through latestFunctionBody"

key-files:
  created:
    - supabase/migrations/118_gnet_test_flag.sql
    - tests/migration-118.test.ts
  modified: []

key-decisions:
  - "The intake stamp takes its own FOR KEY SHARE lock on the partner row, so trigger firing order cannot matter"
  - "The preview lists every reservation of the sender with a live assignment to a non-test driver, whatever the booking status (as the plan says)"

patterns-established:
  - "Test-flag rule in SQL: compare bookings.is_test with drivers.is_test; a missing link passes"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "drivers.is_test and gnet_partners.evidence_hold (on by default) columns; a test sender's reservation is stamped at intake"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/migration-118.test.ts (sections 1-3)"
        status: pass
    human_judgment: true
    rationale: "Text test only: the SQL has never been executed. Behaviour is proven by the rolled-back smoke of plan 100-02 at the live apply (100-26)."
  - id: D2
    description: "Sender switch with read-only preview: ON marks existing reservations and re-syncs the calendar, OFF never un-marks, service record refused"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/migration-118.test.ts (gnet_partner_test_preview, gnet_partner_set_test)"
        status: pass
    human_judgment: true
    rationale: "Same as D1; the two-session race can only be argued from the lock statements."
  - id: D3
    description: "The database refuses a real driver on a test trip and a test driver on a real trip"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/migration-118.test.ts (driver_assignments_test_rule)"
        status: pass
    human_judgment: true
    rationale: "Same as D1."

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 01: Test flag, database side Summary

**Migration 118 (sections 1-6): a reservation of a test sender is stamped in its own intake transaction, one office RPC marks the existing ones, and a trigger refuses any assignment where booking and driver differ in `is_test`.**

Nothing was run against a database. There is no database or SQL parser here; the only proof so far is the text test. The migration is a file only and is not applied anywhere.

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T04:51Z
- **Completed:** 2026-12-22T04:55Z
- **Tasks:** 3
- **Files:** 2 created

## Task Commits

1. **Task 1 (tracer): columns and intake stamp** - `36e920a2` (test), `b53e43d0` (security)
2. **Task 2: sender switch and preview** - `1532353b` (test), `5b2c250b` (security)
3. **Task 3: assignment rule** - `6d63a66a` (test), `360e3a1a` (security)

Tracer gate: the automated verify of Task 1 was re-run after its commit and passed, then Tasks 2 and 3 were built.

## Answer shapes of the two RPCs

`gnet_partner_test_preview(p_partner_id uuid)`, read-only:

- `{status: 'ok', is_service_record, is_test, reservations_total, reservations_to_mark, with_real_driver_count, with_real_driver: [{reference, status, pickup_date}]}`
  - `with_real_driver` holds at most 200 entries, ordered by booking reference; `with_real_driver_count` is the full number.
  - "Already marked" for the confirm step is `reservations_total - reservations_to_mark`.
- `{status: 'not_found'}`

`gnet_partner_set_test(p_partner_id uuid, p_is_test boolean, p_actor uuid)`:

- `{status: 'on', marked}` or `{status: 'off', marked: 0}`
- `{status: 'service_record' | 'not_found' | 'invalid', marked: 0}`, with nothing written. `invalid` means a NULL flag or actor.

The assignment trigger raises `test_driver_rule` with SQLSTATE `23514`.

## What "live assignment" means (for plan 100-10)

As `public.gnet_current_assignment` of migration 116 defines it:

- The booking has a `driver_id`: that driver's newest assignment row that is neither `declined` nor released (`released_at IS NULL`).
- The booking has no `driver_id`: the newest assignment row of the whole booking, and only when that row itself is neither declined nor released. An older live row never comes back.
- Otherwise there is no current assignment.

"Newest" is `created_at DESC, id DESC`.

## Provisional owner choices

Built as the plan says; the owner has not confirmed them.

- **D-03:** switching a sender ON marks all its existing reservations; OFF only affects future ones; the service record can never be a test sender.
- **D-08 / D-09:** a test reservation takes only a "Test driver", and a "Test driver" only test reservations. A real driver already assigned when the sender is flagged stays assigned (A-06).
- **D-16:** evidence hold per sender, on by default; nothing in this phase turns it off.
- **Planner addition:** `gnet_partners.test_changed_at` and `test_changed_by` record who switched the sender last. Nothing reads them in this phase.

## Deviations from Plan

None - plan executed as written.

## Notes for later plans

- **100-02** extends `tests/migration-118.test.ts`: add `admin_search_bookings` and `stats_trips` to the expected function list (the case is titled "of plan 100-01"), and add its `DROP FUNCTION IF EXISTS public.admin_search_bookings(...)` to the allowed DROP list.
- **100-02 smoke:** the switch needs a synthetic partner with an account number.
- **100-10 / 100-16:** because the preview does not filter by booking status, a completed or cancelled reservation with an unreleased assignment also appears in `with_real_driver`. Each entry carries its `status`, so the confirm dialog can show it; the fixed sentence under the list ("These drivers stay assigned and get no more notices...") reads oddly for finished trips.
- **Known limit, same outcome as A-06:** an assignment written while a switch ON is in flight reads the old flag and can pass. The send-time guard of plans 100-09 to 100-15 covers it.
- **100-26:** apply order 116, 117, 118. The preview calls `gnet_current_assignment` from 116; plpgsql resolves it only when first run, so a wrong order would surface at first use, not at apply.

## Issues Encountered

- The executor protocol allows commits in a linked worktree only on `agent-*` branches. This run was sequential in the pinned checkout on `docs/97-context`, as the orchestrator ordered, so that rule for parallel agents was not applied. The branch is not protected.
- CERT-01 is shared with later plans of the phase, so it is left open in REQUIREMENTS.md.

## Verification

- `npx vitest run tests/migration-118.test.ts tests/migration-113.test.ts tests/migration-109.test.ts tests/migration-116.test.ts tests/migration-117.test.ts`: 5 files, 237 tests passed.
- `tests/gnet-content-contract`, `consent-locale-check`, `webhook-isolation-guard`, `gnet-data-model-migration`: 72 tests passed.
- `npx eslint --quiet tests/migration-118.test.ts`: clean. `npx tsc --noEmit`: 25 errors, the baseline, none new.
- No migration at or below 117 and no intake function was touched.

## Threats

T-100-01 to T-100-05 are mitigated as planned at the text level: REVOKE after each of the four functions, grants to `service_role` for the two RPCs only, service record refused, row locks pinned, preview without personal data. `has_function_privilege` is still to be checked at the live apply (100-26). No new surface outside the threat model, and no stubs.

## Next Phase Readiness

Ready for 100-02 (re-created `stats_trips` and `admin_search_bookings`, plus the rolled-back smoke).

## Self-Check: PASSED

The two created files exist and the six task commits are in the repository.
