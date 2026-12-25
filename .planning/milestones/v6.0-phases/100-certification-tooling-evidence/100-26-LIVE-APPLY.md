# 100-26 Live apply of migrations 121 and 122

**Status: APPLIED to production on 2026-12-24. Evidence is in the last section of this file.**

## Decision

decision=apply-now (owner, 2026-12-24: asked "on which day", he answered "now"; the hold text below is history)

Recorded 2026-12-22. The owner said the migrations will be done later ("миграции сделаем позже", said on 2026-12-21
about 116 and 117, see `99-11-LIVE-APPLY.md`). He is not available now and told the orchestrator to go on without him.
The orchestrator therefore recorded the hold for 121 and 122 on the same grounds: they sit on top of 116 and 117.
This is **provisional**: the owner can lift the hold at any time.

While the hold lasts, 116, 117, 121 and 122 are files only and stay editable. A SQL defect found now is fixed in
`121_gnet_test_flag.sql` or `122_gnet_purge_exchange_log.sql`, not in a new migration. After the apply it goes into a
new migration.

## Numbering (re-check on apply day)

The production facts below were read by the orchestrator on 2026-12-22, read-only.

- Production `supabase_migrations.schema_migrations`: the latest applied are 120 (recorded there under the name
  `admin_search_bookings_pickup_time_sort`) and `115_stop_marks`.
- Production holds exactly one function `public.admin_search_bookings`. The md5 of its body (`prosrc`) is
  `1e125dbb910bb40495e0ad7bab728780`. That equals the md5 of the body in the repo file
  `supabase/migrations/120_admin_search_bookings_pickup_time_sort.sql` (the repo side was computed again when this file
  was written). So section 8 of migration 121 was built from the right base **as of 2026-12-22**.
- `origin/main` `supabase/migrations/`: files up to `112_booking_change_requests.sql`, plus 120. The numbers 116, 117,
  121 and 122 are free there.
- `origin/main` was merged into branch `docs/97-context` on 2026-12-22 (merge commit `6779beb3`). The branch is not
  pushed and nothing is deployed.

Another session can take a number or change the function at any time. Do all of these checks again right before the
apply. The comparison line that `100-26-PLAN.md` Task 2 asks for is written only after that second comparison.

## What has NOT been proven

- None of migrations 116, 117, 121, 122 and none of the four smokes (`99-01-smoke-116.sql`, `99-04-smoke-117.sql`,
  `100-02-smoke-121.sql`, `100-05-smoke-122.sql`) has ever been parsed or run by a database. The text tests
  (`tests/migration-116.test.ts`, `117`, `121`, `122`) check SQL text only.
- No grants, no RLS state, no constraint validation and no cleanup counts exist. The result lines that
  `100-26-PLAN.md` Task 2 names are added here only by the real apply, never by hand.
- The catalogue pre-check against the allow-lists of migration 122 has not been run for this apply. Parts of the
  catalogue were read on 2026-12-22 (`100-CONTEXT.md` "Production facts", plan 100-04).
- The application code was tested against test doubles only: the keyset paging of the exchange log, the nested read of
  a driver's trips, both exchange-log writers and the partner switch routes have never met the real database.
- No screen was opened in a browser. No phone, mailbox, office calendar or robot check was run.
- The purge script has only run against a fake `curl`. It has never reached a real project.
- The precondition of `100-26-PLAN.md` Task 2 means a real apply of 116 and 117: check the **Status** and
  **decision** lines of `99-11-LIVE-APPLY.md`. Since 2026-12-23 that hold file no longer names the success lines,
  so a text search for them fails until the real apply adds them.

## Deploy order (binding)

1. Apply `116_gnet_partner_changes`, then `117_gnet_partner_update` (plan 99-11 Task 2, all its steps).
2. Apply `121_gnet_test_flag`, then `122_gnet_purge_exchange_log` (plan 100-26 Task 2, steps below).
3. Reload the API schema cache (`NOTIFY pgrst, 'reload schema';`).
4. Deploy the code of Phases 97 to 100 **the same day**. A merge to `main` is a production deploy, so nothing is merged
   before steps 1 to 3 are done.

### What the code needs before it works

Works before 121 and 122:

- the bookings page, its list and its KPI cards. The list route retries once without `p_test`, filters that page by the
  stored flag itself and marks the answer; the list then shows "Test filter unavailable";
- the assign route (the driver flag reads as false; every assignment logs one
  `[gnet-test-flag] driver flag read failed ... code=42703` line, which is expected);
- the driver-notice rule, the CRM and identity skip guards, every `TEST` mark and the calendar writer
  (`bookings.is_test` is live since migration 107);
- the statistics figures read directly from `bookings` (not the three sub-tabs, see below);
- both exchange-log writers (the table is live since migration 107), so **rows are written as soon as the code
  deploys**;
- the exchange list in the booking view and the Exchange log tab (slower without the index of 122).

Needs 121:

- the Test sender switch, its preview and the restore step. Before it, the confirm step shows a load error and the
  confirm button stays disabled; a restore call answers 500 and changes nothing;
- the Test driver switch (`drivers.is_test`). Before it, the switch shows off; turning it on fails with 500
  "DB update failed" and writes nothing; other saves work;
- the Hide test / Only test chips filtered by the database, and test reservations left out of the statistics sub-tabs
  (`stats_trips()`);
- the database side of the assignment rule (the trigger) and the stamp at intake. Applying 121 starts stamping
  `bookings.is_test` for reservations of a sender that is switched on.

Needs 122:

- the purge script. Before it, the listing ends with "HTTP 404. Nothing was removed.";
- the erasure of exchange-log bodies (the counter reads 0 before it). **Apply 122 before or with the deploy:** erasure
  does not reach rows until then;
- the size caps of the log, the paging index and the count of reservations under switched-off senders.

Needs 116:

- evidence items "Partner changes" and "Partner cancel" (they read as "could not read" before it);
- the preview function of 121 calls `gnet_current_assignment` from 116. A wrong order is not noticed at apply time,
  only at first use.

From Phase 99 (`99-11-LIVE-APPLY.md`): code before 116 makes every partner CANCEL answer 503 and breaks the partner
data of the list and board and the change history; code before 117 makes every partner UPDATE answer 503. Between 117
and the deploy the still-deployed route reads the new refusals as unknown and answers 503, so keep that window short.

### First check after the deploy

In the bookings list press **Only test**. The answer must not carry the "Test filter unavailable" sign. Rows are listed
once a sender has been switched to Test sender; before that the list is empty. This proves the schema reload worked.

## To do on apply day

Follow `100-26-PLAN.md` Task 2 (its eight steps). This list adds what the executors handed over.

### Before anything is applied

1. **Numbers.** `git fetch origin && git ls-tree --name-only origin/main supabase/migrations/` and the production
   migration list. 116 and 117 applied, 120 applied, 121 and 122 and every higher number free. If not, renumber the two
   files, their tests and the references in the smokes so that they sort after every applied migration.
2. **Tests,** if Phase 99 edited 116 or 117 or `main` added a migration since:
   `npx vitest run tests/migration-121.test.ts tests/migration-122.test.ts tests/migration-redefinition-guard.test.ts`.
3. **Live function against file 120.** Read-only:
   `select count(*), min(md5(p.prosrc)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'admin_search_bookings';`
   Expected: `1` and `1e125dbb910bb40495e0ad7bab728780`. A different md5: read `pg_get_functiondef` of the
   nine-argument form and compare the bodies, white space aside (the body holds four lines with `pickup_time`). If they
   really differ, **STOP**: rebuild section 8 of 121 from the live definition, re-point the verbatim case of
   `tests/migration-121.test.ts`, get the tests green, then continue.
4. **Catalogue pre-check** against the allow-lists of `100-04-SUMMARY.md` (section "The three allow-lists"). Record
   names and numbers only. The queries below were written for this file and have never run.
   - Foreign keys that point at the three parent tables:
     `select c.conrelid::regclass as child, c.confrelid::regclass as parent, c.confdeltype from pg_constraint c where c.contype = 'f' and c.confrelid in ('public.bookings'::regclass, 'public.gnet_bookings'::regclass, 'public.driver_assignments'::regclass) order by 2, 1;`
   - Columns named like a booking id (the production list of 2026-12-22 holds 24 pairs; after 116,
     `gnet_partner_events.booking_id` joins it):
     `select c.table_name, c.column_name from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and (c.column_name in ('booking_id', 'booking_ids') or c.column_name like '%\_booking\_id' or c.column_name like '%\_booking\_ids') order by 1, 2;`
   - Triggers that fire on DELETE on the three tables (expected none):
     `select tgrelid::regclass, tgname from pg_trigger where not tgisinternal and (tgtype & 8) <> 0 and tgrelid in ('public.bookings'::regclass, 'public.gnet_bookings'::regclass, 'public.driver_assignments'::regclass);`
   - **Foreign keys that point at the tables on the purge delete list** (the function itself cannot see these, so a
     future cascade from a child table would go unnoticed). In the repo there is one:
     `gnet_close_versions.ledger_row_id` to `gnet_status_pushes` (SET NULL, both purged).
     `select c.conrelid::regclass as child, c.confrelid::regclass as parent, c.confdeltype from pg_constraint c join pg_class p on p.oid = c.confrelid join pg_namespace n on n.oid = p.relnamespace where c.contype = 'f' and n.nspname = 'public' and p.relname in ('gnet_exchange_log', 'integration_outbox', 'email_log', 'gnet_partner_events', 'booking_stop_marks', 'driver_assignments', 'gnet_close_versions', 'gnet_status_pushes', 'booking_passengers', 'booking_location_parts', 'booking_notes', 'booking_stops', 'booking_status_log', 'booking_edit_audit_log', 'booking_identity', 'booking_manage_tokens', 'booking_change_requests', 'gnet_bookings', 'bookings') order by 2, 1;`

   Anything outside the allow-lists: **STOP**, add it to migration 122 (deleted, or blocks the run) and to
   `tests/migration-122.test.ts`, get the tests green, then continue. Never apply with a known gap.
5. **Counts, numbers only:** GNet bookings per partner record; bookings with `is_test = true` (expected 0); rows of
   `gnet_exchange_log`; partners with `is_test = true`. On 2026-12-22 the orchestrator read: two partner records hold all
   reservations (23 and 4), no booking is test, the exchange log is empty.
6. **Counts for the owner (A-05), numbers only:**
   `select o.event_type, o.status, count(*) from integration_outbox o join bookings b on b.id = o.aggregate_id where b.booking_source = 'gnet' group by 1, 2;`
   and `select count(*) from booking_identity bi join bookings b on b.id = bi.booking_id where b.booking_source = 'gnet';`
   Copy the numbers to section "Records the existing robot bookings already created" of `100-OWNER-ACTIONS.md`.

### Apply

7. `apply_migration` `121_gnet_test_flag`, then `122_gnet_purge_exchange_log`, each with the file's full text. Stop at
   the first error.
8. Right after: `NOTIFY pgrst, 'reload schema';`. Until the API layer has reloaded, a list call with `p_test` answers
   "function not found" and the list falls back and shows "Test filter unavailable".

### After the apply

9. **Grants.** `has_function_privilege` for `anon`, `authenticated` and `service_role` on the eleven functions. Expected:

   | Function | anon, authenticated | service_role |
   |---|---|---|
   | `gnet_partner_test_preview(uuid)` | no | yes |
   | `gnet_partner_set_test(uuid, boolean, uuid)` | no | yes |
   | `gnet_partner_restore_real(uuid, uuid)` | no | yes |
   | `stats_trips()` | no | yes |
   | `admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean, text)` | no | yes |
   | `erasure_anonymise_person(uuid)` | no | yes |
   | `gnet_test_purge_list()` | no | yes |
   | `gnet_test_purge_delete(integer, text, text)` | no | yes |
   | `gnet_test_purge_scan()` | no | **no** |
   | `gnet_stamp_test_booking()` | no | trigger function, not granted by the file |
   | `driver_assignments_test_rule()` | no | trigger function, not granted by the file |

10. **Other post-checks:** `gnet_test_purge_runs` has RLS on and zero policies; `drivers.is_test` and
    `gnet_partners.evidence_hold` exist; exactly one `admin_search_bookings` exists, it holds `p_test` and four
    `pickup_time` lines (the nine-argument form is gone); `convalidated` is true for
    `gnet_exchange_log_request_body_size_check` and `gnet_exchange_log_response_body_size_check`
    (`select conname, convalidated from pg_constraint where conname like 'gnet_exchange_log_%_body_size_check';`);
    no partner has `evidence_hold = false`.
11. **Smokes,** each verbatim through `execute_sql`, at a moment with no robot run in progress. Each must fail with its
    own success message. Token counts, counted in the files when this note was written:
    - `100-02-smoke-121.sql`: **19 tokens** — `stamp_off_partner`, `switch_marks_existing`, `hold_default`,
      `stamp_at_intake`, `switch_off_keeps`, `service_record_refused`, `preview_counts`, `calendar_queued`,
      `assign_guard_both_ways`, `stats_excludes`, `search_filter`, `search_sort_time`, `switch_repeat_truthful`,
      `restore_refused_while_on`, `restore_service_record`, `restore_test_driver_blocks`, `restore_marks_real`,
      `triggers_present`, `grants`. `calendar_queued_skipped` replaces `calendar_queued` when the pg_net queue table or
      the two vault secrets are missing. The smoke locks the service partner record until it ends. A count failure on
      `calendar_queued` can come from another session moving the queue: run it again.
    - `100-05-smoke-122.sql`: **22 tokens** — `log_size_check`, `erasure_scrubs_log`, `purge_only_smoke_rows`,
      `purge_hold_keeps`, `purge_real_untouched_list`, `purge_list_no_pii`, `purge_wrong_count`,
      `purge_wrong_fingerprint`, `purge_money_stops`, `purge_unknown_column`, `purge_two_senders`,
      `purge_reference_stops`, `purge_only_smoke_rows_again`, `purge_real_ids_kept`, `purge_deletes_all`,
      `purge_others_kept`, `purge_run_record`, `purge_again_nothing`, `purge_unknown_dependent`, `triggers_absent`,
      `rls`, `grants`. It holds the identity lock from its erasure step to the end; its last data step waits at most
      3 seconds for a lock on `driver_assignments`. `lock_not_available` is not a defect: run it again. `email_log` has
      no migration in the repo, so a failure in a `setup` step points at the smoke file. The reference step writes
      `bookings.linked_booking_id`, which exists only on production; an unknown constraint there ends the smoke with a
      plain error and changes nothing.
    - `99-01-smoke-116.sql` and `99-04-smoke-117.sql` again, so the two new triggers are shown not to have broken the
      partner cancel and update. Step `refused_no_calendar_call` of the 117 smoke counts the queue twice: run it again
      if another session's call left the queue between the counts.

    Any other failure is a defect: fix it in a **new** migration, never by editing an applied file.
12. **Cleanup counts:** zero rows of any SMOKE-100 or SMOKE-99 account or transaction in `gnet_bookings`, `bookings`,
    `gnet_partners`, `drivers` (`example.invalid`), `gnet_exchange_log`, `integration_outbox`; zero rows in
    `gnet_test_purge_runs`; zero bookings marked test by a smoke.
13. **Purge: listing only.** `select public.gnet_test_purge_list();` — record status, count, `sender_off_count` and the
    lengths of the three lists. Expected before any sender is switched on: status `ok`, count 0, `sender_off_count` 0,
    nothing removable. **Never call `gnet_test_purge_delete`** outside the rolled-back smoke, never call
    `gnet_partner_restore_real` outside it, never write `evidence_hold`.
14. Write the evidence into this file (sections of `100-26-PLAN.md` Task 2 step 8) and run Task 3.

### Live checks after the deploy

| # | Check | Expected |
|---|---|---|
| 1 | **Only test** in the bookings list | no "Test filter unavailable" sign |
| 2 | Open the confirm step of the Test sender switch for one partner, before confirming anything (read-only) | counts load; proves the preview function against the live schema |
| 3 | Switch Test driver on for a real driver who has an open real trip | 422, not 500 (500 means the trip read failed; nothing is written) |
| 4 | After a sender is switched on: assign a real driver to a test booking | 422, not 500 (the trigger refusal is proven only against a test double) |
| 5 | Function log after an assignment | no more `code=42703` driver flag lines |
| 6 | Open **GNet evidence** of one GNet booking | items 6 to 8 show lists, not "could not read" (`partnerEvents` and `partnerValues` are arrays) |
| 7 | Exchange log tab, press **Show 50 older** once | older rows are added |
| 8 | One authenticated request from GNet | exactly one log row |
| 9 | One status push | one log row for each HTTP attempt |
| 10 | One inbound and one outbound exchange of a normal live booking | bodies show real values; no `erased_check` line in the function log |
| 11 | First run of `scripts/gnet-test-purge.sh` without a flag (owner) | the listing answers; HTTP 401 would point at the two auth headers |

Phase 99 has its own live checks (bookings list and board on real data, change history, one "Reviewed" press): see
`99-11-LIVE-APPLY.md` "To do on apply day". The owner's checks are in `100-OWNER-ACTIONS.md`.

## Apply evidence (2026-12-24)

Applied through the Supabase connector by sub-runs of the orchestrator, each file verbatim. Sections above that say
"NOT APPLIED" or "has never been run" describe the state before this day.

- Numbers re-checked: 116 and 117 applied the same day; no 121/122 name before the apply.
- Live function against file 120, second comparison: count 1, md5 `1e125dbb910bb40495e0ad7bab728780` = expected.
- Catalogue pre-check against the allow-lists of 122: clean. 23 foreign keys to `bookings` (exactly the list),
  `driver_assignments` referenced by `booking_stop_marks` and `gnet_partner_events` (SET NULL), `gnet_bookings` by none;
  25 booking-id column pairs (24 plus `gnet_partner_events.booking_id`); no DELETE trigger on the three tables or on any
  of the 19 purge tables; the one extra foreign key is `gnet_close_versions.ledger_row_id` to `gnet_status_pushes`.
- Counts before: GNet bookings per partner record 23 and 4 (third record 0); test bookings 0; exchange log 0 rows;
  test partners 0. Owner counts (A-05): outbox rows of GNet bookings `sync.booking` 72, `lead.booking` 61, `sync.espo`
  34, `gnet.price` 7, all sent; `booking_identity` rows 17.
- `121_gnet_test_flag`: version `20261224172724`. Stored statement 27367 bytes, md5
  `33b5760d8b9a26d0a0805deef0f57c20`, equal to the file. md5(prosrc) of all seven functions equals the file bodies. The
  first `apply_migration` call ended as an expired confirmation and applied nothing (checked); the second identical
  call succeeded, so there is one record.
- `122_gnet_purge_exchange_log`: version `20261224174230`. Stored statement 45548 bytes, md5
  `981287ab72e54355d7f51ab6a62a48ad`, equal to the file. md5(prosrc) of all four functions equals the file bodies.
- schema_reload=sent after each apply.
- Grants: anon and authenticated execute none of the eleven functions; no PUBLIC entry; service_role executes the
  three partner functions, `stats_trips`, `admin_search_bookings`, `erasure_anonymise_person`, `gnet_test_purge_list`,
  `gnet_test_purge_delete`; `gnet_test_purge_scan` service_role=false. The two trigger functions show service_role=yes
  from the project's default privileges, not from the file.
- Post-checks: one `admin_search_bookings`, ten arguments, `p_test` last with default NULL, four `pickup_time` lines;
  `drivers.is_test` and `gnet_partners.evidence_hold` exist; no partner has `evidence_hold = false`; triggers
  `gnet_bookings_stamp_test` and `driver_assignments_test_rule` exist; `gnet_test_purge_runs` RLS on, 0 policies; both
  body-size constraints convalidated=true; index `gnet_exchange_log_created_idx` exists.
- SMOKE_OK_121: 19 tokens, `calendar_queued` not skipped. SMOKE_OK_122: 22 tokens. SMOKE_OK_116 and SMOKE_OK_117
  again after each. No retry was needed.
- Cleanup counts: all zero; partners 3 (0 test, 0 with hold off); no test booking, no test driver.
- Purge, listing only: status `ok`, count 0, `sender_off_count` 0, nothing removable, kept or blocked.
- Not done here: the live checks after the deploy and the owner's checks.
