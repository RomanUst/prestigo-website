---
phase: 100-certification-tooling-evidence
plan: 05
subsystem: database
tags: [gnet, supabase, migration, security, purge, smoke, plpgsql]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "118: test flag and evidence hold (100-01); 119 sections 1-2 (100-03) and 3-5, scan and listing (100-04)"
  - phase: 99-partner-updates-cancellations
    provides: "public.gnet_partner_events of migration 116 (file only, not applied)"
provides:
  - "Migration 119 section 6: public.gnet_test_purge_delete(integer, text, text) (schema file only, not applied)"
  - "100-05-smoke-119.sql: rolled-back smoke of the whole of 119, ends in SMOKE_OK_119, never run yet"
affects: [100-25, 100-26]

actuals:
  tokens: 12000
  tasks: 3
  commits: 4
  commits_note: "task commits only; the SUMMARY and state commits come after"

plan_head_before: 3a19ce6f2d7c3e2f2ec0c539634e232dbd8beaee
plan_head_after: 58cab5eda1ee46cd6cc4c68d39f435a936a19db2
commits: 4

tech-stack:
  added: []
  patterns:
    - "A destructive function takes the count and fingerprint of the list the caller read, locks, re-scans and compares"
    - "Every DELETE statement of the body is pinned word for word by a text test"

key-files:
  created:
    - .planning/phases/100-certification-tooling-evidence/100-05-smoke-119.sql
  modified:
    - supabase/migrations/119_gnet_purge_exchange_log.sql
    - tests/migration-119.test.ts

key-decisions:
  - "The delete locks the gnet_bookings rows of released senders before the bookings (repo rule: GNet rows first)"
  - "Any scan status other than ok answers blocked and removes nothing"
  - "The smoke runs the erasure function itself on a throwaway request, not a copy of its UPDATE"

patterns-established:
  - "A smoke that calls a delete first proves the listing holds only its own rows, twice"

requirements-completed: [CERT-01, CERT-02]

coverage:
  - id: D1
    description: "The delete removes only what the scan lists, only with the count and fingerprint of that list"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/migration-119.test.ts (119 gnet_test_purge_delete: locked, re-scanned and tied to the listing)"
        status: pass
    human_judgment: true
    rationale: "Text test only: the SQL has never been executed. The rolled-back smoke proves it at the live apply (100-26)."
  - id: D2
    description: "One ordered delete limited to the scanned ids, exchange log first, no money table touched, run record"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/migration-119.test.ts (one ordered delete; drift, run record, calendar and grants)"
        status: pass
    human_judgment: true
    rationale: "Same as D1."
  - id: D3
    description: "Rolled-back smoke of 119: the refusals and the delete on synthetic rows"
    requirement: CERT-02
    verification:
      - kind: other
        ref: "shell verify of the plan (all twenty tokens, delete call order, no transaction statement)"
        status: pass
    human_judgment: true
    rationale: "The smoke has not been run: no local database or SQL parser. Its SMOKE_OK_119 line is the proof and comes from plan 100-26."

duration: 7min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 05: The guarded purge delete and the smoke of 119 Summary

**Migration 119 now ends with `gnet_test_purge_delete`, which locks, re-scans, compares count and fingerprint and deletes in one ordered sequence limited to the scanned ids, and a rolled-back smoke covers the whole file on synthetic rows.**

Nothing was run against a database. No delete was run on any booking, real or test. Migration 119 and the smoke are files only; every SQL claim here rests on text tests until plan 100-26.

## Performance

- **Duration:** about 7 min
- **Started:** 2026-12-22T15:04Z
- **Completed:** 2026-12-22T15:11Z
- **Tasks:** 3
- **Files modified:** 3

## Task Commits

1. **Task 1 (tracer): gnet_test_purge_delete** - `4db7decb` (test), `884e469e` (security)
2. **Task 2: smoke, the refusals** - `3acb242f` (test)
3. **Task 3: smoke, the delete** - `58cab5ed` (test)

The tracer gate was passed by re-running its automated verify after the commit (99 tests green).

## The delete as written

**Before anything is removed:** argument check; advisory lock `gnet:test-purge`; `FOR UPDATE` on the released test senders, then their `gnet_bookings` rows, then their test bookings in id order; one call of the scan; refusals.

**Order:** gnet_exchange_log (by booking id, or by transaction id when the row has no booking link), integration_outbox (`aggregate_type = 'booking'`), email_log, gnet_partner_events, booking_stop_marks, driver_assignments, gnet_close_versions, gnet_status_pushes, booking_passengers, booking_location_parts, booking_notes, booking_stops, booking_status_log, booking_edit_audit_log, booking_identity, booking_manage_tokens, booking_change_requests (only where the table exists), gnet_bookings, bookings.

Then: `purge_count_drift` if the number of deleted bookings differs from the scan (everything rolls back), one row in `gnet_test_purge_runs`, one `gcal_sync_post` per removed booking.

## Answer shapes (for 100-25)

| Answer | When | Removed |
|--------|------|---------|
| `{status: 'invalid'}` | a NULL argument, a blank actor, an actor over 200 characters | nothing |
| `{status: 'blocked', reason, detail}` | the scan is not ok (money_trace, referenced_elsewhere, too_many, unknown_dependent, unknown_booking_column, unknown_delete_trigger) | nothing |
| `{status: 'nothing'}` | no removable booking | nothing |
| `{status: 'mismatch', count}` | count or fingerprint differ from the arguments | nothing |
| `{status: 'purged', count, run_id}` | success | the listed set |

The checks run in that order. A raised error (`purge_count_drift`, a lock or key error) reaches the caller as an HTTP error instead of a status; nothing is removed then either.

## Smoke tokens

`log_size_check`, `erasure_scrubs_log`, `purge_only_smoke_rows`, `purge_hold_keeps`, `purge_real_untouched_list`, `purge_list_no_pii`, `purge_wrong_count`, `purge_wrong_fingerprint`, `purge_money_stops`, `purge_unknown_column`, `purge_only_smoke_rows_again`, `purge_real_ids_kept`, `purge_deletes_all`, `purge_others_kept`, `purge_run_record`, `purge_again_nothing`, `purge_unknown_dependent`, `triggers_absent`, `rls`, `grants`.

Sanity only: `triggers_absent` (a DELETE trigger would already make the scan refuse, so `purge_only_smoke_rows` would fail first), and the definition-text check inside `erasure_scrubs_log`.

`erasure_scrubs_log` calls `erasure_anonymise_person` itself on a throwaway request that names only T1, so every statement of the re-created live function runs once before anyone needs it.

## Functions of 119, for the grants check of 100-26

| Signature | anon / authenticated | service_role |
|-----------|----------------------|--------------|
| `public.erasure_anonymise_person(uuid)` | no | yes |
| `public.gnet_test_purge_scan()` | no | no |
| `public.gnet_test_purge_list()` | no | yes |
| `public.gnet_test_purge_delete(integer, text, text)` | no | yes |

## Provisional owner choices

No new owner choice. Built on D-14, D-17, D-18, D-23 and A-05 as already listed: the run stops on any money trace; the contact identity, CRM lead and chat contact are kept; log rows are removed only with their booking.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] The GNet booking rows are locked before the bookings**
- **Found during:** Task 1
- **Issue:** the plan's bullet names a lock on the senders and then on the bookings. The cancel, update and push functions lock `gnet_bookings` first and `bookings` second; a delete that held a booking and then removed its GNet row could deadlock with them.
- **Fix:** one more `FOR UPDATE OF g` on the `gnet_bookings` rows between the two locks, pinned by the lock-order test.
- **Files modified:** `supabase/migrations/119_gnet_purge_exchange_log.sql`, `tests/migration-119.test.ts`
- **Committed in:** `884e469e`

### Choices inside the plan

- The smoke adds the dependants of T1 and R1 after the erasure step, because erasure deletes passengers, notes, address parts and manage tokens itself.
- It seeds every table of the delete list (also partner events, stop marks, close versions, identity link, manage token, change request), more than the action's list, and checks that each has a row for T1 and R1 before the delete.
- The existing test case "the only place the hold is read" now also counts the three locks of the delete.

As in the earlier plans of this run, the commits are on `docs/97-context`, the branch the shared brief pins, not on an `agent-*` branch.

**Total deviations:** 1 auto-fixed (missing critical). No scope change.

## Verification

- `npx vitest run tests/migration-119.test.ts tests/migration-118.test.ts tests/migration-115.test.ts`: 178 tests passed.
- The 43 test files that read migrations or name the purge or calendar functions, run after Task 1: 1540 tests passed; `tests/booking-status-migration.test.ts` fails to load, a known base failure.
- `npx tsc --noEmit`: 25 errors, the baseline. `npx eslint --quiet tests/migration-119.test.ts`: clean.
- Both shell verifies of the smoke pass. The smoke itself was not executed.

## Threat Flags

None beyond the plan's threat model. The residual cascade gap recorded by 100-04 stands.

## Notes for later plans

- **100-25:** show `reason` and `detail` of a blocked answer; treat any HTTP error as "nothing was removed"; `p_actor` must be non-blank and at most 200 characters.
- **100-26:** run `100-05-smoke-119.sql` verbatim at a quiet moment. It holds the identity lock from the erasure step to the end, and its last data step waits at most 3 seconds for a lock on bookings (`lock_not_available` means run it again). `email_log` has no migration in the repo: the smoke inserts `booking_id, email_type, recipient`, as `lib/email-log.ts` does. A failure in a `setup` step is a fault of the smoke file, which can be corrected; it is not a migration defect by itself.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Migration 119 is complete (size caps, index, erasure, run table, scan, listing, delete). Ready for 100-25 (the owner script) and 100-26 (the live apply, order 116, 117, 118, 119).

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The four files exist and the four task commits are in the repository. CERT-01 and CERT-02 are declared by later plans too, so they stay open in `REQUIREMENTS.md`.
