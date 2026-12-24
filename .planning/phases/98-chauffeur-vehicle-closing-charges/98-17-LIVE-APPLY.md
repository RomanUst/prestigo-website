# Phase 98 — live apply of migrations 113, 114, 115

**Applied:** 2026-12-19 (orchestrator, Supabase MCP, project `enakcryrtxlnjvjutfpv`)
**Plan:** 98-17

## Decision

decision=apply-now

The owner answered "Применить сейчас" (apply now) on 2026-12-19 after the checkpoint was presented with both options
and the one-way nature of the step. Phase 97 took the same route.

## Numbering

- `git fetch origin` then `git ls-tree --name-only origin/main supabase/migrations/`: highest files are
  `110_gnet_content_review_fixes.sql` and `112_booking_change_requests.sql`. No 113, 114 or 115 on `origin/main` or on
  any remote branch.
- Prod `supabase_migrations.schema_migrations` before the apply: highest was `20261218222928 112_gnet_push_review_fixes`
  (then `112_booking_change_requests`, `111_gnet_status_pushes`, `110_gnet_content_review_fixes`).
- 113, 114 and 115 were free. No renumbering.

## Pre-checks (read only)

- fleet_vehicles_count=0
- `driver_assignments` CHECK constraints: `status = ANY (ARRAY['pending', 'accepted', 'declined'])` and the
  `trip_progress` list. `declined` is allowed (RESEARCH R16).
- Bookings in status `assigned` with pickup in the next 30 days: 2 (the extra reminder recipients of D-23).
  Bookings in status `confirmed` in the same window: 11.
- Drivers: 6, drivers with an empty phone: 0 (the new `driver_phone_missing` refusal blocks nobody today).
- Functions the migrations rely on exist with the expected signatures: `advance_booking_status(uuid, text, text, text,
  text, text, jsonb)`, `gnet_push_plan(uuid, text, text, jsonb)`, `gnet_push_claim(uuid, integer)`,
  `gnet_push_manual_resend(uuid)`, `gnet_close_trip(uuid, numeric)`, `erasure_anonymise_person(uuid)`,
  `notify_assignment_gcal_sync()`, `gnet_intake_new(13 args)`.
- Live `erasure_anonymise_person` body before the apply: md5 `d24d09ebd070e44c70960ea5e4c095b4`, identical to the body in
  `supabase/migrations/109_gnet_reservation_content_writers.sql`. The 115 body minus its one Phase 98 block equals the
  109 body character for character (checked by script).

## Apply

Applied in order with `apply_migration`; each returned `success: true`.

| Migration | Version on prod |
|-----------|-----------------|
| `113_fleet_vehicle_assignment` | 20261219223614 |
| `114_gnet_close_lines_correction` | 20261219223923 |
| `115_stop_marks` | 20261219224245 |

The SQL sent was each file with full-line comments and blank lines OUTSIDE dollar-quoted bodies removed; function and
DO bodies were sent unchanged. Proof that the live functions are the committed ones — `md5(prosrc)` on prod equals the
md5 of the body in the file for all ten functions:

| Function | md5 (prod = file) |
|----------|-------------------|
| `fleet_vehicle_trip_set(uuid)` | 67c834f73f49b46ffed8ad11aeee8d94 |
| `fleet_vehicle_trips(uuid)` | e982680e9e014aa36fe7fb05feef5a03 |
| `fleet_deactivate_vehicle(uuid, text)` | 8fc7d5a446721386c26f357c7621fa5c |
| `gnet_close_lines_total(numeric, jsonb)` | e3d913b25df1f278fbe288a085743119 |
| `gnet_close_trip_lines(uuid, numeric, jsonb, text)` | 88979f22ad693cb9e42b677653a395d6 |
| `gnet_close_correct(uuid, numeric, jsonb, text)` | a1fbce342eebe82d437fe535e45c1085 |
| `gnet_push_claim(uuid, integer)` | 96773f5e39aee56f912c48cd97249ae8 |
| `gnet_push_manual_resend(uuid)` | ed9c5b574bf39a19dc264ea7611c2d22 |
| `driver_mark_stop(uuid, smallint, text, double precision, double precision, real)` | 6ded4a388da5104ab4100e70655669c2 |
| `erasure_anonymise_person(uuid)` | ff750b2e3896aea6f2c979e26fd647ec |

## Grants

`has_function_privilege` after the apply:

- `public.fleet_vehicle_trips(uuid)`: anon_execute=false authenticated_execute=false service_role_execute=true
- `public.fleet_deactivate_vehicle(uuid, text)`: anon_execute=false authenticated_execute=false service_role_execute=true
- `public.gnet_close_trip_lines(uuid, numeric, jsonb, text)`: anon_execute=false authenticated_execute=false service_role_execute=true
- `public.gnet_close_correct(uuid, numeric, jsonb, text)`: anon_execute=false authenticated_execute=false service_role_execute=true
- `public.gnet_push_claim(uuid, integer)`: anon_execute=false authenticated_execute=false service_role_execute=true
- `public.gnet_push_manual_resend(uuid)`: anon_execute=false authenticated_execute=false service_role_execute=true
- `public.driver_mark_stop(uuid, smallint, text, double precision, double precision, real)`: anon_execute=false authenticated_execute=false service_role_execute=true
- `public.erasure_anonymise_person(uuid)`: anon_execute=false authenticated_execute=false service_role_execute=true

Internal helpers, callable by the owner only:

- `public.fleet_vehicle_trip_set(uuid)`: anon_execute=false authenticated_execute=false service_role_execute=false
- `public.gnet_close_lines_total(numeric, jsonb)`: anon_execute=false authenticated_execute=false service_role_execute=false

RLS: `gnet_close_versions` relrowsecurity=true, `booking_stop_marks` relrowsecurity=true.

Columns present: `drivers.default_vehicle_id` (uuid), `driver_assignments.released_at` (timestamptz),
`pricing_globals.pickup_free_wait_city_min` (integer, default 15), `pricing_globals.pickup_free_wait_airport_min`
(integer, default 60). `pricing_globals` row 1 reads 15 / 60.

Foreign keys to `fleet_vehicles`: one from `drivers` (`default_vehicle_id`) and one from `driver_assignments`
(`vehicle_id`), so the PostgREST embeds `fleet_vehicles(...)` used by the cabinet, reminders, calendar and push loader
are unambiguous and need no hint.

## Smokes

Each smoke is a `DO` block that ends in `RAISE EXCEPTION`, so the whole block rolls back. The DO blocks were run as
written in the files (header comments left out). Output, verbatim:

```
ERROR:  P0001: SMOKE_OK_113 fleet_empty_before=0 plate_norm_unique plate_norm_format plate_norm_class settings_defaults trip_set no_gnet_push release calendar_trigger grants
```

```
ERROR:  P0001: SMOKE_OK_114 bookings chain_delivered block_boundary pickup_free_edge precision rules_null lines_total bad_lines close_lines already_closing not_closed deliver correct_v2 carve_out resend_carve_out supersede_unsent stays_closed closed_empty window_over resend_closed window_exact window_edge resend_in_window narrow narrow_correct closed_no_update_row legacy legacy_carve versions_kept agreed_untouched grants_locked
```

```
ERROR:  P0001: SMOKE_OK_115 arrive_saved stored_positions no_coordinates_in_answer arrive_replay leave_needs_arrive leave_saved leave_replay bad_geo_dropped unknown_stop bad_event not_on_board not_driver table_shape erasure_text grants
```

Phase 97 smokes re-run after 114 re-created `gnet_push_claim` and `gnet_push_manual_resend`
(`97-01-smoke-111.sql`, `97-13-smoke-112.sql`):

```
ERROR:  P0001: SMOKE_OK_111 bookings plan_one same_code_merges backfill_order step_back watchdog claim_head head_only record_delivered claim_next failed_once retry_wait cap_six claim_exhausted resend_keeps_delivered declined decline_twice_refused cancelled_gate reject_closes reject_final complete_delivered update_refused_completed close_planned already_closing close_once cancel_planned cancel_refused_recorded cancel_refused partner_cancel alert_throttle backfill backfill_error_one_less backfill_idempotent
```

```
ERROR:  P0001: SMOKE_OK_112 bookings update_repeats_sending update_behind_sending price_while_confirm_sending sending_does_not_cover_pending_does cancel_behind_sending busy_not_superseded failed_superseded_by_cancel cancel_next claim_skips_cancelled claim_returns_lease stale_record_ignored fenced_record_applied unfenced_in_lease unfenced_after_lease_ignored bad_lease_refused old_overload_dropped grants_locked
```

All five passed on the first run.

## Cleanup

Counted after the last smoke:

| Check | Rows |
|-------|------|
| `gnet_bookings` with `transaction_id LIKE 'SMOKE-%'` | 0 |
| `bookings` with reference `PRG-SMK%` or email `smoke@example.invalid` | 0 |
| `fleet_vehicles` with plate `SMK%` | 0 |
| `fleet_vehicles` total | 0 |
| `drivers` with `@example.invalid` | 0 (6 real drivers unchanged) |
| `gnet_close_versions` | 0 |
| `booking_stop_marks` | 0 |
| `gnet_partners` with account `SMOKE-%` | 0 |
| `integration_outbox` gnet.push rows without a booking | 0 |
| `driver_assignments` with `released_at` | 0 |

Nothing was left behind.

## Deploy order

1. Migrations 113, 114, 115 — done (this file).
2. Then the Phase 98 code. It must NOT be deployed to a database without these migrations: the settings read selects
   `pickup_free_wait_*`, the push loader and the cabinet embed `fleet_vehicles` through `driver_assignments.vehicle_id`,
   the close routes read `gnet_close_versions`, the stop marks call `driver_mark_stop`.
3. The Phase 97 code (branch `docs/97-context`, not yet deployed) ships before or together with the Phase 98 code:
   migration 114 keeps every signature of 111 and 112, so the Phase 97 engine runs unchanged on the new functions (the
   111 and 112 smokes above prove it).
4. Production `main` as deployed today does not call any function re-created here except `erasure_anonymise_person`,
   whose new body is the old one plus one statement on a table that is empty.

## Still open after this apply (deploy day, plan 98-18)

- One real close and one real correction of a test partner booking through the admin, to confirm the lines the
  TypeScript builds are accepted by `gnet_close_lines_total` end to end.
- A real vehicle switch-off with a test driver (push and email to the removed driver).
- A real stop mark from a phone (geolocation permission states).
- One 24 h reminder dry run against real PostgREST.
- Any SQL change from here on is migration 116.
