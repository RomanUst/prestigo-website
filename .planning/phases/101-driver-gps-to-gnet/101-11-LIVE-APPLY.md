# 101-11 Live apply of migration 123

**Status: NOT APPLIED. Plan 101-11 is open (Task 1 decided, Tasks 2 and 3 wait for the owner). No 101-11-SUMMARY.md
is written while the hold lasts.**

## Decision

decision=hold

Recorded 2026-12-23 by the orchestrator. The owner said the migrations will be done later ("миграции сделаем позже",
said on 2026-12-21 about 116 and 117, see `99-11-LIVE-APPLY.md`) and told the orchestrator to go on without him. The
holds of `99-11-LIVE-APPLY.md` (116, 117) and `100-26-LIVE-APPLY.md` (121, 122) are still in force, and 123 sits on
top of them (D-35). This is **provisional**: the owner can lift the hold at any time.

While the hold lasts, 116, 117, 121, 122 and 123 are files only and stay editable. A SQL defect found now is fixed in
`123_driver_position.sql`, not in a new migration. After the apply it goes into a new migration.

## Changed after the code review (2026-12-23)

Migration 123 was changed in its file by plan 101-15, because it has never been applied.

- It now adds ten `gps_` columns. The tenth, `gps_renew_paused_until`, is the end of an assignment's renewal pause.
- Its two functions keep their names, arguments, grants and lock timeout.
- The smoke has one more step (37 steps) and six rewritten ones; a seventh changed only its comment. Plan 101-11 still
  speaks of thirty-six smoke tokens in one place: the smoke file and `101-15-SUMMARY.md` are right.
- The pre-checks read ahead of time (below) still stand: nothing has been applied since, so the database has no `gps_`
  column and neither function yet. They are still to be repeated on apply day.
- On apply day the column count that plan 101-11 records must be ten.

## Numbering (re-check on apply day)

Read by the orchestrator on 2026-12-23, read-only.

- Production `supabase_migrations.schema_migrations`: the latest applied are `admin_search_bookings_pickup_time_sort`
  (repo file 120), then `115_stop_marks`, `114_gnet_close_lines_correction`, `113_fleet_vehicle_assignment`. Nothing
  newer.
- `origin/main` (`aa632272`, 2026-12-22) `supabase/migrations/`: files up to `112_booking_change_requests.sql`, plus 120. The
  numbers 116, 117, 121, 122 and 123 are free there.
- Branch `docs/97-context` holds 116, 117, 120, 121, 122 and 123. It is not pushed and nothing is deployed.

Another session can take a number at any time. Do these checks again right before the apply (plan 101-11 Task 2,
step 1).

## Pre-checks read ahead of time (2026-12-23, read-only, to be repeated on apply day)

These are the read-only pre-checks of plan 101-11 Task 2 step 2, run early so that a surprise shows now. They are
NOT the apply-day evidence.

- `gps_columns_before=0` (no column of `public.driver_assignments` starts with `gps_`).
- No function named `driver_position_report` or `driver_position_result` in schema `public`.
- Triggers of ours on `public.driver_assignments` that fire on UPDATE: one, `driver_assignments_gcal_sync`, with the
  column list `released_at, status, vehicle_id`. A position write touches none of these, so it does not wake the
  calendar. The assignment rule of migration 121 is not there yet (121 is not applied); on apply day it is expected
  as a second trigger with the column list `driver_id, booking_id`.
- `gnet_rows_missing=0`, `gnet_rows_double=0` (every `booking_source = 'gnet'` booking has exactly one
  `gnet_bookings` row today).
- `public.driver_assignments` holds 98 rows (the three CHECKs scan the table once).
- `booking_id_nullable=YES`.

## What has NOT been proven

- Migration 123 and its smoke `101-02-smoke-123.sql` (37 steps) have never been parsed or run by a database. The text
  test `tests/migration-123.test.ts` checks SQL text only. The same holds for 116, 117, 121, 122 and their smokes.
- No grants, no constraint validation and no cleanup counts exist. The result lines that plan 101-11 Task 2 names
  (`SMOKE_OK` lines, `apply_lock_timeout`, `schema_reload`, `columns_present`, `anon_execute`) are added here only by the
  real apply, never by hand.
- The application code was tested against test doubles only: the position route, the relay, the office read and the
  exchange-log row have never met the real database.
- No request was ever sent to GNet's position service. Whether GNet accepts our login's token for it, and what its
  answers really look like, is unknown until the owner's one run of `scripts/gnet-position-check.sh` on a test
  reservation.
- Nothing was opened in a browser or on a phone: the permission prompt, the wake lock, the status line, the office
  line and the board chip are unchecked.
- The robot check FI-17 has not been run.

## Deploy order (binding)

1. Apply `116_gnet_partner_changes`, then `117_gnet_partner_update` (plan 99-11 Task 2).
2. Apply `121_gnet_test_flag`, then `122_gnet_purge_exchange_log` (plan 100-26 Task 2).
3. Apply `123_driver_position` (plan 101-11 Task 2, all its steps, with the 5-second lock timeout).
4. Reload the API schema cache (`NOTIFY pgrst, 'reload schema';`).
5. Deploy the code of Phases 97 to 101 **the same day**, with position sharing switched **off**. A merge to `main` is
   a production deploy, so nothing is merged before steps 1 to 4 are done.
6. Then, by the owner, in this order: the position check of the owner page (plan 101-12) on a test reservation, the
   Upstash check, the switch on and a redeploy, the phone checks.

What needs which step:

- With the switch off, the position route answers `unavailable` without a limiter or database call, and no office
  row carries a position. The code of Phase 101 is therefore safe before or after step 3.
- With the switch on before step 3, the route still answers `unavailable` (each request then costs a limiter check
  and one refused database call), and each list load with a trip on its way logs
  `[gnet-position-info] read failed code=42703`. After steps 3 and 4 that line must be gone.

## To do on apply day

1. Repeat the numbering check and every pre-check above; stop on any difference that is not explained here.
2. Run plan 99-11 Task 2 and plan 100-26 Task 2 first (their hold files list the steps).
3. Run plan 101-11 Task 2 steps 3 to 8 and replace this file's Status and Decision by the real evidence.
4. Run plan 101-11 Task 3, then write `101-11-SUMMARY.md`.
5. Never call GNet, never set the position-sharing switch and never run the purge delete outside the rolled-back smoke
   of 122 as part of the apply.
