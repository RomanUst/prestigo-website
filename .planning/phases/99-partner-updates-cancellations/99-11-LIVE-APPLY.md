# 99-11 Live apply of migrations 116 and 117

**Status: NOT APPLIED. Plan 99-11 is open (Task 1 decided, Tasks 2 and 3 wait for the owner).**

## Decision

decision=hold

Recorded 2026-12-22. During the Phase 99 run on 2026-12-21 the owner said the migrations will be done later
("миграции сделаем позже"). Migrations 116 and 117 therefore stay files only and stay editable: a SQL defect found
by code review or verification is fixed in `116_gnet_partner_changes.sql` / `117_gnet_partner_update.sql`, not in
a new 118.

## Numbering (checked 2026-12-21, must be re-checked right before the apply)

- Production `supabase_migrations.schema_migrations`: highest applied is `115_stop_marks` (version 20261219224245).
  Production also carries the unrelated `112_booking_change_requests`.
- `origin/main` `supabase/migrations/`: highest file is `112_booking_change_requests.sql`.
- 116 and 117 were free in both places on 2026-12-21. Another session can take a number at any time: repeat both
  checks on apply day and renumber the files and their tests first if either number is taken.

## What has NOT been proven

- Neither migration and neither smoke (`99-01-smoke-116.sql`, `99-04-smoke-117.sql`) has ever been parsed or run by a
  database. `tests/migration-116.test.ts` and `tests/migration-117.test.ts` check the SQL text only.
- No grants, no RLS state and no cleanup counts exist yet. The lines `SMOKE_OK_116`, `SMOKE_OK_117`, `SMOKE_OK_110`
  and the nine `anon_execute=false` lines are added here only by the real apply (plan Task 2), never by hand.

## Deploy order (binding)

1. Apply `116_gnet_partner_changes`, then `117_gnet_partner_update` (plan 99-11 Task 2, all seven steps).
2. Deploy the Phase 99 code the same day.

Why the order is strict, from the executors of this phase:

- Code before 116: every partner CANCEL answers 503 and cancels nothing (99-05); every GNet row in the bookings list
  and on the dispatch board loses its partner, mapping and status-push information because the main read selects
  `gnet_bookings.reference_amount_eur` (99-06); the change history answers 500 for every booking because it selects
  `booking_edit_audit_log.source` (99-07).
- Code before 117: every partner UPDATE answers 503 although the change is already written, and no price job is
  queued (99-09).
- 117 before the code: the old route reads the new `refused` / `unchanged` answers as unknown and answers 503; GNet
  retries (RESEARCH Pitfall 5). Keep this window to the same day.

## To do on apply day (carried from the executors)

- Time one `gnet_apply_cancel` on a confirmed booking: the `pg_timezone_names` lookup was never measured on
  production, against a 3-second answer budget (99-01).
- Open the bookings list and the dispatch board on real data: the new events query (`.or` filter and the
  `driver_assignments` embed) has only run against a test double (99-06).
- Open the change history of one partner booking; press "Reviewed" once on a real GNet booking with a partner event
  and check the `partner_reviewed` history row (99-07, 99-10).
