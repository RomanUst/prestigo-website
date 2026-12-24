# 99-11 Live apply of migrations 116 and 117

**Status: APPLIED to production on 2026-12-24. Evidence is in the last section of this file.**

## Decision

decision=apply-now (owner, 2026-12-24: asked "on which day", he answered "now"; the hold text below is history)

Recorded 2026-12-22. During the Phase 99 run on 2026-12-21 the owner said the migrations will be done later
("миграции сделаем позже"). Migrations 116 and 117 therefore stay files only and stay editable: a SQL defect found
by code review or verification is fixed in `116_gnet_partner_changes.sql` / `117_gnet_partner_update.sql`, not in
a new migration.

## Numbering (checked 2026-12-22, must be re-checked right before the apply)

- Production `supabase_migrations.schema_migrations`: the latest applied are 120 (recorded there under the name
  `admin_search_bookings_pickup_time_sort`) and `115_stop_marks`. Production also carries the unrelated
  `112_booking_change_requests`. Read by the orchestrator on 2026-12-22, read-only.
- `origin/main` `supabase/migrations/`: files up to `112_booking_change_requests.sql`, plus 120.
- `origin/main` was merged into branch `docs/97-context` on 2026-12-22 (merge commit `6779beb3`).
- 116 and 117 are free in both places. Phase 100's migrations are numbered 121 and 122 (not 118 and 119), so that they
  sort after the live 120.
- Another session can take a number at any time: repeat the checks on apply day and renumber the files and their tests
  first if a number is taken.

## What has NOT been proven

- Neither migration and neither smoke (`99-01-smoke-116.sql`, `99-04-smoke-117.sql`) has ever been parsed or run by a
  database. `tests/migration-116.test.ts` and `tests/migration-117.test.ts` check the SQL text only.
- No grants, no RLS state and no cleanup counts exist yet. The SMOKE_OK line of 116 / 117 / 110 and the ten lines that
  record that `anon` may not execute are added here only by the real apply (plan Task 2), never by hand.
- The grants check covers ten functions; the list is in the `must_haves` of `99-11-PLAN.md`.
  `gnet_partner_mark_reviewed(uuid, uuid, uuid[])` replaced the two-argument form, and the re-created
  `gnet_apply_price(uuid, double precision, integer, integer)` was added to the list.

## Deploy order (binding)

1. Apply `116_gnet_partner_changes`, then `117_gnet_partner_update` (plan 99-11 Task 2, all seven steps).
2. Apply `121_gnet_test_flag`, then `122_gnet_purge_exchange_log` (plan 100-26; its steps, checks and schema reload are
   in `../100-certification-tooling-evidence/100-26-LIVE-APPLY.md`).
3. Deploy the code of Phases 97 to 100 the same day. A merge to `main` is a production deploy, so nothing is merged
   before steps 1 and 2 are done.

Why the order is strict, from the executors of this phase:

- Code before 116: every partner CANCEL answers 503 and cancels nothing (99-05); every GNet row in the bookings list
  and on the dispatch board loses its partner, mapping and status-push information because the main read selects
  `gnet_bookings.reference_amount_eur` (99-06); the change history answers 500 for every booking because it selects
  `booking_edit_audit_log.source` (99-07).
- Code before 117: every partner UPDATE answers 503 although the change is already written, and no price job is
  queued (99-09).
- 117 before the code: the old route reads the new `refused` / `unchanged` answers as unknown and answers 503; GNet
  retries (RESEARCH Pitfall 5). Keep this window to the same day.
- In that window the old route also queues its own price job next to the one the database queued. This is harmless (a
  second job, or a short "failed" price state that the job overwrites), and one more reason to deploy the same day.

## To do on apply day (carried from the executors)

- Step `refused_no_calendar_call` of `99-04-smoke-117.sql` counts `net.http_request_queue` twice. If another session's
  call leaves the queue between the two counts, the step fails: run the smoke again (99-20).
- Open the bookings list and the dispatch board on real data: the new events query (`.or` filter and the
  `driver_assignments` embed) has only run against a test double (99-06).
- Open the change history of one partner booking; press "Reviewed" once on a real GNet booking with a partner event
  and check the `partner_reviewed` history row (99-07, 99-10).

## Apply evidence (2026-12-24)

Applied through the Supabase connector by sub-runs of the orchestrator, each file verbatim. Sections above that say
"NOT APPLIED" or "has never been run" describe the state before this day.

- `116_gnet_partner_changes`: version `20261224164503`. Stored statement 21593 bytes, md5
  `0790fe21a997ed49728e01306b12d645`, equal to the file. md5(prosrc) of all five functions equals the file bodies.
- `117_gnet_partner_update`: version `20261224165101`. Stored statement 34985 bytes, md5
  `834afb99783fdab3e68a09dc533be74d`, equal to the file. md5(prosrc) of all five functions equals the file bodies. One
  function per name; the two-argument `gnet_partner_mark_reviewed` is gone.
- Before 117 (rollback reference): `gnet_apply_update` md5 `c36552242456f5130ed1a7b1bf023920`, `gnet_apply_price` md5
  `77727241968aa478cb77bbebd4e0fcec`.
- Grants, ten functions: anon_execute=false and authenticated_execute=false ten times; no PUBLIC entry; service_role
  executes only `gnet_apply_cancel`, `gnet_partner_mark_reviewed`, `gnet_apply_update`, `gnet_apply_price`.
- `gnet_partner_events`: RLS on, 0 policies, 0 rows.
- SMOKE_OK_116: all 26 tokens. SMOKE_OK_117: all 37 tokens, `refused_no_calendar_call` ran for real. SMOKE_OK_110
  (`96-19-smoke-110.sql`): passed unchanged. 116 and 117 smokes passed again after 121 and after 122.
- Cleanup counts: all zero. Known and unchanged: 10 older `booking_edit_audit_log` rows with field `partner_price_eur`
  (the plan's pre-check expected 0 `partner%` rows; these are not from 116 or its smoke).
- Not done here: the live checks of "To do on apply day" (bookings list and board on real data, change history, one
  "Reviewed" press) wait for the deploy and the owner.
