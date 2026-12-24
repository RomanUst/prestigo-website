# 101-11 Live apply of migration 123

**Status: APPLIED to production on 2026-12-24. Evidence is in the last section of this file.**

## Decision

decision=apply-now (owner, 2026-12-24: asked "on which day", he answered "now"; the hold text below is history)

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

## Apply evidence (2026-12-24)

Applied through the Supabase connector by a sub-run of the orchestrator. Sections above that say "NOT APPLIED" or "has
never been run" describe the state before this day.

- Order kept: 116 (`20261224164503`), 117 (`20261224165101`), 121 (`20261224172724`), 122 (`20261224174230`), then 123.
- Pre-checks repeated: `gps_columns_before=0`; neither function existed; two UPDATE triggers of ours on
  `driver_assignments` (`driver_assignments_gcal_sync` on released_at, status, vehicle_id; `driver_assignments_test_rule`
  on booking_id, driver_id); `gnet_rows_missing=0`, `gnet_rows_double=0`; 100 rows; `booking_id_nullable=YES`.
- `123_driver_position`: version `20261224175519`, first attempt, no lock timeout. `apply_lock_timeout=5s`: the apply
  text was `SET lock_timeout = '5s';`, the file verbatim, `RESET lock_timeout;`. Stored statement 15856 bytes, md5
  `cb1276b0fc2a8fb54c171b6a4f0c0bdf` (the file alone: 15812 bytes, md5 `0f5e8a6abd97b906540f50c1c5efb423`).
- md5(prosrc): `driver_position_report` `5c90ba3fe50b00a814e57167a87ddb32`, `driver_position_result`
  `2a3d78613c16def6e1f3f9f90de48649`, both equal to the file bodies.
- `schema_reload=sent`. `columns_present=10`. The three CHECK constraints are convalidated=true.
- Grants, both functions: `anon_execute=false`, `authenticated_execute=false`, service_role executes, no PUBLIC entry.
- SMOKE_OK_123: all 37 tokens, no retry. SMOKE_OK_121, SMOKE_OK_122, SMOKE_OK_116 and SMOKE_OK_117 passed again.
- Cleanup counts: all zero; no assignment has a `gps_` value; `gnet_test_purge_runs` 0 rows; partners 3, fleet 5.
- During the run two real office assignments were made in the admin (100 to 102 rows); they are not smoke rows.
- GNet was not called and the position-sharing switch was not set.
- Not done here: the owner's position check, the Upstash check, the switch and the phone checks (plan 101-12).
