---
phase: 100-certification-tooling-evidence
reviewed: 2026-12-22T17:12:51Z
depth: deep
scope: SQL and purge tooling (migrations 118 and 119, their smokes, the owner purge script, the text tests, lib/erasure-store.ts)
files_reviewed: 9
files_reviewed_list:
  - supabase/migrations/118_gnet_test_flag.sql
  - supabase/migrations/119_gnet_purge_exchange_log.sql
  - .planning/phases/100-certification-tooling-evidence/100-02-smoke-118.sql
  - .planning/phases/100-certification-tooling-evidence/100-05-smoke-119.sql
  - scripts/gnet-test-purge.sh
  - tests/gnet-test-purge-script.test.ts
  - tests/migration-118.test.ts
  - tests/migration-119.test.ts
  - lib/erasure-store.ts
findings:
  critical: 1
  warning: 3
  info: 8
  total: 12
status: issues_found
---

# Phase 100: Code Review Report (SQL and purge tooling)

**Reviewed:** 2026-12-22T17:12:51Z
**Depth:** deep
**Files Reviewed:** 9
**Status:** issues_found

## Summary

Scope: migrations 118 and 119, both rolled-back smokes, `scripts/gnet-test-purge.sh`, the three test files and the changed part of `lib/erasure-store.ts`. Everything was read against migrations 038–117, against `origin/main`, and against the production facts in `100-CONTEXT.md`. Nothing was executed against a database. The three test files were run: 225 tests pass.

One blocker. Section 8 of migration 118 rebuilds `admin_search_bookings` from the 089 body. `origin/main` now holds `120_admin_search_bookings_pickup_time_sort.sql` (commit `74309a2a`, 2026-12-22 16:45, header "Applied LIVE"), which re-defined the same function after 118 was written. Applying 118 as it stands drops that function and puts the old ordering back. The text test cannot see it.

Three warnings: the purge allow-list has no guard against a later migration adding a booking-id column; a sender switched on by mistake has no repair path while the new trigger refuses real drivers on its trips; the 119 smoke never runs three safety branches of the scan.

What I checked and found sound:

- **Syntax and names.** I found no statement Postgres 17 should reject. Every table, column and function named in 118 and 119 exists in migrations 038–117 or is used by live code (the tables older than 038). Signatures match: `gnet_intake_new` (13 arguments), `advance_booking_status` (7), `gcal_sync_post(uuid)`, `gnet_current_assignment(uuid)`.
- **Verbatim re-creations.** A scripted diff shows `erasure_anonymise_person` in 119 is the 115 body plus exactly the three declared additions (counter, one UPDATE with its `GET DIAGNOSTICS`, one `v_counts ||` statement). `stats_trips` is 084 plus one clause. `admin_search_bookings` is 089 plus the argument and one clause (see CR-01 for why 089 is the wrong base).
- **Stamp and switch race.** `FOR KEY SHARE` in the stamp trigger and `FOR UPDATE` in the switch conflict, and each inner statement of a volatile function takes a fresh snapshot, so both arrival orders end with the reservation marked. A NULL `partner_id` is simply not stamped. The stamp's UPDATE fires no trigger on `bookings` (none watches `is_test`).
- **Assignment guard.** The only insert into `driver_assignments` is the assign route. No SQL or TypeScript update names `driver_id` or `booking_id`, so the trigger does not fire on the status, release, vehicle, note or progress updates of 113–117. A NULL booking or driver passes, including the foreign key's SET NULL.
- **Purge match.** A booking is removable only with `is_test`, source `gnet`, every one of its GNet rows on a test sender, and no sender on hold. NULLs fail closed. A linked booking, a quote, a chat lead or an open erasure request blocks. No code path writes `evidence_hold`; the partner schemas are strict.
- **Purge delete.** The delete order satisfies every RESTRICT, SET NULL and CASCADE rule in the CONTEXT list plus 116. The two allow-lists equal the production lists plus `gnet_partner_events`. No trigger in the repo fires on DELETE on any table of the delete list. All outbox jobs for a booking use `aggregate_type = 'booking'`. The calendar webhook does delete a leftover event when the row is gone.
- **Grants and RLS.** Every created or re-created function has its REVOKE with the full argument list; the scan is also revoked from `service_role`. The run table has RLS on, no policy, and no rights for anon or authenticated.
- **Smokes.** Each is one DO block ending in RAISE, so a failed assertion leaves nothing behind. The fixtures match the table definitions and the shapes of the smokes already run live for 113–115. The erasure step reaches only its own booking.
- **Script.** No delete is sent without `--delete`, a usable `ok` listing with a count above 0, and the exact phrase. The address and key are checked against strict patterns before use. The key never reaches an argument, the environment or the output. Blocked listings, empty and non-JSON answers, and HTTP errors are handled. It is bash 3.2 compatible.
- **`lib/erasure-store.ts`.** The new counter key is in the type and in `COUNT_KEYS`; a missing key reads as 0, so the code is safe before 119 is applied.

Declared deviations and limits in the SUMMARY files are not re-reported, except WR-02 and IN-01, which are marked as such.

## Critical Issues

### CR-01: Migration 118 rebuilds `admin_search_bookings` from 089 and reverts the pickup-time ordering of main's migration 120

**File:** `supabase/migrations/118_gnet_test_flag.sql:337-419` (ORDER BY at 400-403 and 408-411); `tests/migration-118.test.ts:78,420-433,474`

**Issue:** `origin/main` holds `supabase/migrations/120_admin_search_bookings_pickup_time_sort.sql`. It replaces the nine-argument function and adds `pickup_time` as a second sort key at both ORDER BY sites. This branch forked before it; its section 8 copies the 089 body.

- **On production (120 applied, then 118):** line 337 drops the nine-argument function and the ten-argument one is created with the 089 ordering. The admin list, the dispatch board and the calendar range go back to ordering one day's trips by `created_at`. Nothing errors.
- **On any database built from the files:** 118 sorts before 120, so 120's `CREATE OR REPLACE` with nine arguments creates a second overload beside the ten-argument one. A call that names eight or nine arguments (the dispatch route, the list route without `p_test`) is then ambiguous and fails.
- **The tests stay green in both cases.** "089 verbatim" reads file 089 directly. The last case uses `latestFunctionBody`, which only recognises `AS $$`; file 120 uses `$function$`, so the helper still answers with the 118 body. Main's own test pins file 120 only.

**Fix:**
1. Merge or rebase `origin/main` into the branch, then rebuild section 8 from the 120 body. Both ORDER BY sites need the two extra keys:
```sql
    ORDER BY
      CASE WHEN p_sort = 'pickup_asc'  THEN pickup_date END ASC,
      CASE WHEN p_sort = 'pickup_asc'  THEN pickup_time END ASC,
      CASE WHEN p_sort = 'pickup_desc' THEN pickup_date END DESC,
      CASE WHEN p_sort = 'pickup_desc' THEN pickup_time END DESC,
      created_at DESC
```
   and the same four `paged.`-qualified lines inside `jsonb_agg(... ORDER BY ...)`.
2. Renumber 118 and 119 above 120, so file order equals apply order.
3. Point the "verbatim" test at file 120. Add a case that fails when any migration sorted after this one defines `admin_search_bookings(`, whatever the delimiter.
4. In plan 100-26, before the apply, read `pg_get_functiondef` of the live nine-argument function and stop if it is not the expected base.

## Warnings

### WR-01: No test guards the purge allow-list against a later migration that adds a booking-id column

**File:** `tests/migration-119.test.ts:626-646`; `supabase/migrations/119_gnet_purge_exchange_log.sql:536-589,623-638`

**Issue:** The scan refuses any run while a public table has a column named like a booking id that is not in `v_booking_columns`, or a foreign key to `bookings` from a table outside `v_booking_children`. That is the intended fail-closed rule. The only guard that the lists keep up is a test that reads four fixed files (116, 117, 118, 119).

Failure scenario: Phase 101 (continuous GPS) adds a table with `booking_id uuid REFERENCES public.bookings(id)`. Every test stays green. From that apply on, `gnet_test_purge_list()` answers `blocked / unknown_dependent` for every call. The first person to notice is the owner on sign-off day in Phase 102, and the repair is a new migration that re-creates the scan and the delete.

**Fix:** Make the test read every migration file numbered 116 or higher (list the directory instead of naming four files), and apply the same regexes to `REFERENCES public.(bookings|gnet_bookings|driver_assignments)`. A new booking-id column then fails CI until it is classified as "blocks" or "deleted". Add one line to the migration checklist: a new table that references a booking must be added to the scan and the delete of the purge.

### WR-02: A sender switched on by mistake cannot be repaired, and the new trigger then refuses real drivers on its trips

**File:** `supabase/migrations/118_gnet_test_flag.sql:204-219` (switch), `254-256` (rule)

**Issue:** This is the consequence of the declared provisional decisions D-03 and D-05, not a deviation. I report it because the SQL leaves no way back and the effect reaches live trips.

`gnet_partner_set_test(…, true, …)` marks every reservation of the sender, and OFF un-marks nothing. No function sets `bookings.is_test` to false, and the text test forbids such a statement in the file. CONTEXT says two partner records hold all reservations (23 and 4) and that the repo cannot tell which one is the robot's. If the office confirms the dialog on the wrong record:

- every reservation of a real partner leaves the revenue statistics;
- one calendar call per active reservation is queued in the same transaction and its office event is deleted;
- `driver_assignments_test_rule` refuses every new assignment of a real driver to that partner's upcoming trips;
- drivers already assigned get no further notices (the send-time guard of D-09).

Switching OFF restores none of it. The only repair is a hand-written `UPDATE public.bookings SET is_test = false …` plus a calendar re-sync, during live dispatch.

**Fix:** Either add an owner-only repair function in the same migration (service_role only, refused while the sender is still a test sender):
```sql
-- gnet_partner_unmark_test(p_partner_id uuid, p_actor uuid): partner must have is_test = false;
-- UPDATE public.bookings SET is_test = false WHERE is_test AND id IN (its gnet_bookings);
-- PERFORM public.gcal_sync_post(id) for each row in a calendar-active status; return the count.
```
or write the exact repair statements into the owner actions of plan 100-26/100-27, and make the read-only query that identifies the robot's partner record a blocking step before anyone opens the dialog.

### WR-03: The 119 smoke never runs three safety branches of the scan

**File:** `.planning/phases/100-certification-tooling-evidence/100-05-smoke-119.sql:16-38` (token list); `supabase/migrations/119_gnet_purge_exchange_log.sql:654-678,712-717,735-738`

**Issue:** Three branches are proven only by text tests:

1. **The two-sender rule** (`DISTINCT ON … ORDER BY b.id, p.evidence_hold DESC` and the `NOT EXISTS` over `g2`/`p2`). The 100-04 SUMMARY records it as an auto-fixed "missing critical". It is the rule that keeps a booking with a row of a held or real sender out of a purge.
2. **`referenced_elsewhere`** (chat lead, open erasure request, linked booking in either direction).
3. **`too_many`.**

The one successful scan does prove that every column name in these branches exists, because names are resolved when the statement is planned. It does not prove the logic. A reversed ORDER BY, or `IS NOT TRUE` typed as `IS TRUE`, would pass the smoke.

**Fix:** Add two steps before `purge_only_smoke_rows_again`, both rolled back with the rest:
```sql
-- purge_two_senders: a second gnet_bookings row for T2 under the held sender H
INSERT INTO public.gnet_bookings (booking_id, gnet_res_no, transaction_id, partner_id, price_calc_state)
  VALUES (bk_t2, 'SMOKE-RES-100-05-B2', 'SMOKE-100-05-B2', pid_h, 'pending') RETURNING id INTO g2;
-- expect: T2 under kept_as_evidence, not removable, count = 1
UPDATE public.gnet_bookings SET partner_id = pid_r WHERE id = g2;
-- expect: T2 in no list at all, count = 1; then DELETE the row and expect count = 2 again

-- purge_reference_stops: UPDATE public.bookings SET linked_booking_id = bk_r1 WHERE id = bk_t2;
-- expect: listing blocked / referenced_elsewhere and delete blocked; then set it back to NULL
```
`too_many` can stay text-only; say so in the smoke header.

## Info

### IN-01: The last data step of the 119 smoke locks `bookings`; a quieter table proves the same refusal

**File:** `.planning/phases/100-certification-tooling-evidence/100-05-smoke-119.sql:437-440`
**Issue:** Declared in the smoke header and in the 100-05 SUMMARY; this is only a cheaper variant. The helper table's foreign key needs SHARE ROW EXCLUSIVE on `bookings`. While it waits (up to 3 s), every new writer queues behind it: Farm In intake (which has a 3-second answer budget), site bookings, Stripe webhooks, and every child insert that checks its foreign key. Real partner traffic is not limited to robot runs.
**Fix:** Reference `public.driver_assignments(id)` instead. The scan answers the same `unknown_dependent` with the same detail, and only assign and driver-tap writers queue. Lowering `lock_timeout` to about 500 ms is a further option.

### IN-02: The confirmation phrase is read from standard input, so it can be piped

**File:** `scripts/gnet-test-purge.sh:68,200`
**Issue:** Key and phrase come from the same stdin. `printf '%s\nDELETE 3 TEST RESERVATIONS\n' "$KEY" | bash scripts/gnet-test-purge.sh <url> --delete` deletes with nothing typed, if the count is known. The database gates (hold, count, fingerprint) still apply.
**Fix:** Read the phrase from the terminal when one exists (`read -r TYPED </dev/tty`), and refuse `--delete` when stdin is not a terminal unless a test-only variable is set.

### IN-03: HTTP 500 on the delete is reported as "Nothing was removed"

**File:** `scripts/gnet-test-purge.sh:212`
**Issue:** A 500 from PostgREST means a database error and a rollback. A 500 produced by a gateway in front of it does not say what the database did.
**Fix:** Keep 4xx as "nothing was removed" and move 500 to the `unknown` branch (exit 3, "list again"). Listing again costs nothing.

### IN-04: Test reservations of a sender that was switched off appear in no list

**File:** `supabase/migrations/119_gnet_purge_exchange_log.sql:667-669`
**Issue:** The candidate rule needs `p.is_test = true` now. After a switch OFF, that sender's reservations keep `is_test = true` but the listing shows them neither as removable nor as kept. They cannot be deleted, which is safe, but they also become invisible to the owner.
**Fix:** Either list them under a fourth key (`not_listed_sender_off`), or say in the script header and the owner actions that a sender must be ON to be listed.

### IN-05: The switch back-fill locks bookings in no fixed order and does not filter by booking source

**File:** `supabase/migrations/118_gnet_test_flag.sql:208-213`
**Issue:** The multi-row UPDATE takes row locks in scan order. `fleet_deactivate_vehicle` and the purge lock several bookings in id order, so two concurrent admin actions on the same trips can deadlock; one is aborted with 40P01. Separately, the UPDATE marks any booking that has a GNet row for the sender, also one whose `booking_source` is not `gnet`; the purge would never list such a row.
**Fix:** Lock first in id order (`PERFORM 1 FROM public.bookings b WHERE … ORDER BY b.id FOR UPDATE`), and add `AND b.booking_source = 'gnet'` to the UPDATE and to the preview counts.

### IN-06: What the text tests cannot catch

**File:** `tests/migration-118.test.ts`, `tests/migration-119.test.ts`
**Issue:** Both files compare text. They would pass with SQL that fails at run time: a wrong column on a table older than 038, a wrong argument type, a missing privilege, a wrong lock mode. Specific gaps:
- "verbatim" is pinned to a named source file, not to the definition that is live (CR-01);
- `latestFunctionBody` ignores definitions that use `$function$`;
- the allow-list parity cases compare the SQL with constants typed from the same plan, so a table name misspelt in both would pass (I checked each name against the migrations; none is misspelt);
- the lock-order cases prove the statements exist, not that two sessions cannot deadlock.
**Fix:** None beyond CR-01 and WR-01. The rolled-back smokes are the real proof, and they have not run yet.

### IN-07: Exchange-log size CHECKs are validated at once, and pathological bodies are lost

**File:** `supabase/migrations/119_gnet_purge_exchange_log.sql:37-63`
**Issue:** `ADD CONSTRAINT … CHECK` scans the table under ACCESS EXCLUSIVE. That is instant while the table is empty. If the writers were ever deployed before 119, one oversized row would abort the whole file, including the erasure and purge sections.

For bodies the TypeScript writer produces, the cap of 131072 bytes is not reachable in normal traffic: the writer stops at 64000 bytes of compact JSON and jsonb text adds at most about half. A crafted body of huge numbers (`1e308`) exceeds it and that row is not stored. The migration comment says so and D-21 accepts it.
**Fix:** Optional: add the constraints `NOT VALID` and `VALIDATE` them in a second statement, so an existing row cannot abort the file.

### IN-08: The money-trace block does not protect real partner reservations

**File:** `supabase/migrations/119_gnet_purge_exchange_log.sql:693-711`
**Issue:** By design a GNet reservation never has a payment row, a Stripe id or a captured amount. Its money facts are the agreed price, `closed_total_eur` and the close versions, which the purge deletes. A real partner's reservations therefore pass the money check exactly as robot reservations do. What keeps them safe is the pair of sender flags only (`is_test`, `evidence_hold`), plus the typed phrase.
**Fix:** None needed in SQL. Record in the Phase 102 procedure that releasing a hold is the single act that makes a sender's reservations deletable, and that it needs the same care as the delete.

## What could not be verified

- **Execution.** No Postgres was available. Syntax, name resolution and lock behaviour were judged by reading.
- **Tables older than migration 038** (`bookings`, `drivers`, `driver_assignments`, `email_log`). Their columns, constraints and triggers are not in the repo. I relied on the production lists in `100-CONTEXT.md`, on the columns live code reads and writes, and on the fixtures of the smokes already run live for 113–115.
- **Whether main's migration 120 is applied on production.** Its header and the merged commit say so; I did not query production.
- **Production drift since 2026-12-22.** The foreign-key, column and trigger lists were not re-read. Plan 100-26 must repeat that query.
- **PostgREST and gateway behaviour.** Not checked: acceptance of the two key headers, the statement timeout that applies to `service_role` (a purge of several hundred reservations must finish inside it), and the HTTP status each database error maps to.
- **Two-session behaviour.** The stamp/switch race and the purge lock order were reasoned from the lock statements only.
- **pg_net.** That queued calls are discarded on rollback is assumed, as in the earlier smokes.
- **Out of scope.** The TypeScript guards for identity, CRM and chat on test reservations (A-05), the send-time driver guard, and the exchange-log writer beyond its size cap.

---

_Reviewed: 2026-12-22T17:12:51Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
