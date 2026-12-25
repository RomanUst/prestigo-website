---
phase: 100-certification-tooling-evidence
plan: 04
subsystem: database
tags: [gnet, supabase, migration, security, purge, plpgsql]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "118: gnet_partners.evidence_hold and the test flag (100-01); 119 sections 1-2 (100-03)"
  - phase: 99-partner-updates-cancellations
    provides: "public.gnet_partner_events of migration 116 (file only, not applied)"
provides:
  - "Migration 119 sections 3-5 (schema file only, not applied)"
  - "Table gnet_test_purge_runs (RLS on, no policy)"
  - "gnet_test_purge_scan() (internal) and gnet_test_purge_list() (service_role)"
  - "Test constants BLOCKS_THE_RUN and DELETED_BY_PURGE in tests/migration-119.test.ts"
affects: [100-05, 100-25, 100-26]

actuals:
  tokens: 11000
  tasks: 3
  commits: 6
  commits_note: "task commits only; the SUMMARY and state commits come after"

plan_head_before: 23be05db993666bb076518f97af3724f22cf8593
plan_head_after: 16302cde7bc2664ffe61fb3e45bfec1f871afbd2
commits: 6

tech-stack:
  added: []
  patterns:
    - "One scan function holds the whole match; the listing and the delete both read it"
    - "Fail closed on the catalogue: literal allow-lists of foreign keys and booking-id columns, pinned to TypeScript constants"

key-files:
  created: []
  modified:
    - supabase/migrations/119_gnet_purge_exchange_log.sql
    - tests/migration-119.test.ts

key-decisions:
  - "The scan and the listing are STABLE: one snapshot, and a write inside them would raise"
  - "A booking with several gnet_bookings rows is judged by all of them: a non-test sender takes it out, a held sender keeps it"
  - "An erasure request counts as finished only when completed; a failed one still blocks the purge"

patterns-established:
  - "A purge-like function refuses a database whose shape it does not fully know"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "The listing shows removable and kept-as-evidence reservations with a count and a fingerprint and no personal data"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/migration-119.test.ts (run record, five-part match and hold, listing)"
        status: pass
    human_judgment: true
    rationale: "Text test only: the SQL has never been executed. Behaviour is proven by the rolled-back smoke of plan 100-05 at the live apply (100-26)."
  - id: D2
    description: "Any money trace, outside reference or more than 500 bookings stops the whole run"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/migration-119.test.ts (money trace, references, cap)"
        status: pass
    human_judgment: true
    rationale: "Same as D1."
  - id: D3
    description: "An unknown foreign key, booking-id column or DELETE trigger blocks everything before any row is read"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/migration-119.test.ts (allow-list parity, three catalogue checks)"
        status: pass
    human_judgment: true
    rationale: "Same as D1; the catalogue queries are only proven by running them."

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 04: Purge rules (scan and listing) Summary

**Migration 119 sections 3-5: one internal scan decides what a test-reservation purge may ever remove (five-part match, per-sender evidence hold, money trace, outside references, three catalogue checks, cap of 500), and a service-role listing returns it without personal data.**

Nothing was run against a database. Nothing in this plan can delete. Migration 119 is a file only; every SQL claim here rests on text tests.

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T05:32Z
- **Completed:** 2026-12-22T05:37Z
- **Tasks:** 3
- **Files modified:** 2

## Task Commits

1. **Task 1 (tracer): run table, match with hold, fingerprint, listing** - `dc5f23fe` (test), `40fa463d` (security)
2. **Task 2: money trace, references, cap** - `bdf4d60d` (test), `b57fb7f1` (security)
3. **Task 3: catalogue checks** - `e0b14d01` (test), `16302cde` (security)

The tracer gate was passed by re-running its automated verify after the commit (43 tests green).

## The contract as built

- `gnet_test_purge_list()` answers `{status, reason, detail, removable, kept_as_evidence, blocked, count, fingerprint}`; list entries are `{reference, partner, status, pickup_date, created_on}`, blocked entries `{reference, reason}`.
- `gnet_test_purge_scan()` answers the same plus `ids` (removable bookings, id order) and `partner_ids`.
- Reasons: `money_trace`, `referenced_elsewhere`, `too_many`, `unknown_dependent`, `unknown_booking_column`, `unknown_delete_trigger`.
- When the status is `blocked` by a row or by the cap, `removable`, `ids` and `count` still describe the clean bookings. The delete must act only on status `ok`.

## The three allow-lists

**Foreign keys** (child tables per parent):

- `public.bookings`: booking_change_requests, booking_edit_audit_log, booking_extra_charges, booking_fee_cases, booking_identity, booking_location_parts, booking_manage_tokens, booking_notes, booking_passengers, booking_payment_consents, booking_payment_events, booking_payment_notes, booking_status_log, booking_stop_marks, booking_stops, bookings, driver_assignments, email_log, gnet_bookings, gnet_close_versions, gnet_exchange_log, gnet_status_pushes, gnet_partner_events
- `public.driver_assignments`: booking_stop_marks, gnet_partner_events
- `public.gnet_bookings`: none

**Booking-id columns** (25): the 24 production pairs of the plan (`<table>.booking_id` for the 15 `booking_*` tables, driver_assignments, email_log, gnet_bookings, gnet_close_versions, gnet_exchange_log, gnet_status_pushes; `bookings.linked_booking_id`; `chat_leads.converted_booking_id`; `erasure_requests.booking_ids`) plus `gnet_partner_events.booking_id` from 116. Migrations 117, 118 and 119 add none.

**DELETE triggers on the three tables:** none allowed.

No table.column pair was left unclassified.

## Treatment of each allow-listed table

| Treatment | Tables |
|-----------|--------|
| Blocks the run | booking_payment_events, booking_payment_consents, booking_extra_charges, booking_fee_cases, booking_payment_notes, chat_leads, erasure_requests, bookings (linked_booking_id) |
| Deleted by 100-05, in this order | gnet_exchange_log, integration_outbox, email_log, gnet_partner_events, booking_stop_marks, driver_assignments, gnet_close_versions, gnet_status_pushes, booking_passengers, booking_location_parts, booking_notes, booking_stops, booking_status_log, booking_edit_audit_log, booking_identity, booking_manage_tokens, booking_change_requests, gnet_bookings, bookings |

`integration_outbox` has no booking-id column (`aggregate_id`), so no catalogue check can see it; the delete has to name it.

## Evidence for the column names

| Columns | Evidence |
|---------|----------|
| bookings.id, booking_reference, status, booking_source, pickup_date, created_at, payment_intent_id | `lib/outbox-store.ts` BOOKING_COLUMNS |
| bookings.is_test | 107:124 |
| bookings.stripe_customer_id, stripe_payment_method_id, setup_intent_id, hold_payment_intent_id, recovery_link_id, payment_state, captured_amount_minor | 085:30-51 |
| bookings.payment_link_id | 056:20 |
| bookings.paid_at, invoice_number | 051:9-10 |
| bookings.quote_id | 091:431 |
| bookings.linked_booking_id | `components/admin/bookingTypes.ts:115`; production foreign key in the CONTEXT addendum |
| gnet_bookings.booking_id | 039:22 |
| gnet_bookings.partner_id | 104:108 |
| gnet_partners.id, account_number, is_test | 104 section 2 |
| gnet_partners.evidence_hold | 118:42 |
| booking_id of the five money tables | 085:118, 085:206, 089:113, 087:305, 087:365 |
| chat_leads.converted_booking_id | 078:41 |
| erasure_requests.booking_ids, status | 075:44-48 |

The `pg_catalog` columns (pg_constraint, pg_class, pg_namespace, pg_attribute, pg_trigger) are PostgreSQL's own and have no file here.

## Provisional owner choices

Built as the plan says; the owner has not confirmed them.

- **D-14:** only a test reservation of a test sender with the hold off; any money trace stops the whole run.
- **D-15:** the listing shows reference, account number, status, pickup date and created date; no purge button.
- **D-16:** evidence hold per sender, on by default; nothing in this phase turns it off.
- **Planner decisions:** the cap of 500 removable bookings; the booking-id column check.
- **Executor choices:** an erasure request that is `previewed`, `confirmed`, `running` or `failed` blocks the purge (only `completed` is finished); a booking with GNet rows of two senders is kept if either sender is on hold.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] A booking with more than one GNet row**
- **Found during:** Task 1
- **Issue:** `gnet_bookings.booking_id` has an index, not a unique constraint. With the plain five-part join, a booking with a row of a released sender and a row of a held or real sender would have been removable through the first one, and listed twice.
- **Fix:** `DISTINCT ON (b.id)` with the held row first, and a `NOT EXISTS` for any GNet row whose sender is not a test sender.
- **Files modified:** `supabase/migrations/119_gnet_purge_exchange_log.sql`, `tests/migration-119.test.ts`
- **Committed in:** `40fa463d`

Small addition without a behaviour change for today's schema: the column check also reads partitioned tables (`relkind IN ('r', 'p')`), which is stricter than "ordinary table".

The executor's generic worktree rule allows commits only on `agent-*` branches; the shared brief pins this sequential run to `docs/97-context`, so the commits are on that branch, as in plans 100-01 and 100-03.

**Total deviations:** 1 auto-fixed (missing critical). No scope change.

## Verification

- `npx vitest run tests/migration-119.test.ts tests/migration-115.test.ts tests/migration-116.test.ts`: 166 tests passed.
- The 39 test files that read migrations or name the erasure function: 38 passed (1401 tests); `tests/booking-status-migration.test.ts` fails to load, a known base failure.
- `npx tsc --noEmit`: 25 errors, the baseline. `npx eslint --quiet tests/migration-119.test.ts`: clean.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: residual_cascade | supabase/migrations/119_gnet_purge_exchange_log.sql | The catalogue checks cover foreign keys to bookings, gnet_bookings and driver_assignments. A foreign key to one of their child tables (for example to booking_passengers.id) with a cascade would not be seen. In the migration files the only one is gnet_close_versions.ledger_row_id (SET NULL, both purged). The read-only pre-check of 100-26 can list the foreign keys that point at the tables of the delete list. |

T-100-14 to T-100-19 are mitigated as planned at the text level; `has_function_privilege` is still to be checked at the live apply.

## Issues Encountered

None.

## Notes for later plans

- **100-05:** extend `tests/migration-119.test.ts`: add `gnet_test_purge_delete` to the function list (case "creates exactly the functions of this file") and check the delete body against `DELETED_BY_PURGE`. The case "is the only place the hold is read" requires every `evidence_hold` in the file to be inside the scan and forbids any `UPDATE public.gnet_partners`; a `FOR UPDATE` lock on senders "with the hold off" adds a read in the delete, so that case has to count the delete body too.
- **100-05:** the case "does not treat the partner price as money" and the personal-column case look at the scan only.
- **100-05 smoke:** a helper table created in `public` with a column named like a booking id makes the scan answer `unknown_booking_column`; use temporary tables, except where the step tests exactly that.
- **100-05 delete:** `booking_change_requests` has no migration on this branch (it is live on production).
- **100-25:** `status` can be `blocked` while `removable` is not empty; the script must show the reason and must not offer the delete.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for plan 100-05 (the delete and the smoke of 119). CERT-01 is shared with later plans of the phase, so it stays open in `REQUIREMENTS.md`.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The three files exist and the six task commits are in the repository.
