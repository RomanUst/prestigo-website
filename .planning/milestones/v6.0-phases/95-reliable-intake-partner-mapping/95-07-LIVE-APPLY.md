# 95-07 Live apply: migrations 104-107

Applied by the orchestrator through the Supabase MCP on 2026-12-14 (UTC evening), project `rideprestigo`
(`enakcryrtxlnjvjutfpv`, eu-west-1, Postgres 17). The owner confirmed the apply in the Supabase dialog.

## Pre-checks (read-only)

- Highest applied migration before the apply: `103_gnet_agreed_amount`.
- `public.booking_stops` has a CHECK named `booking_stops_position_check` (`position >= 1 AND position <= 5`), so the
  `DROP CONSTRAINT IF EXISTS` in 106 hits the real constraint.
- Orphan check (`bookings.booking_source = 'gnet'` with no `gnet_bookings` row): `gnet_orphans=1` (informational only,
  a leftover of the old insert-then-delete branch).
- `gnet_bookings` rows before the apply: 25.
- None of the seven new tables and none of the new columns existed. `public.driver_assignments` exists.

## Apply

One `apply_migration` call per file, in order, each answered `success`:

1. `104_gnet_partners_vehicle_types`
2. `105_gnet_intake`
3. `106_gnet_reservation_content`
4. `107_gnet_fleet_exchange_log`

The SQL sent is the SQL of the committed files with the comment header shortened. No statement was changed.

## Grants and RLS

`gnet_intake_new`:
anon_execute=false
authenticated_execute=false
service_role_execute=true

`gnet_find_booking`:
anon_execute=false
authenticated_execute=false
service_role_execute=true

`gnet_apply_price`:
anon_execute=false
authenticated_execute=false
service_role_execute=true

`relrowsecurity` is true for all seven new tables: `gnet_partners`, `gnet_vehicle_types`, `booking_passengers`,
`booking_location_parts`, `booking_notes`, `fleet_vehicles`, `gnet_exchange_log`.

`booking_stops_position_check` is now `position >= 1 AND position <= 20`.

Supabase security advisors after the apply: no finding names a Phase 95 object (the list is the same older
`rls_enabled_no_policy` INFO rows for social-automation tables and the leaked-password WARN).

## Backfill counts

gnet_vehicle_types=12 exact=3
service_partner=1 name='GNet - no account'
partners_total=3 (the service record plus 2 accounts found in stored payloads)
partner_id_null=0
price_calc_state_null=0
gnet_bookings=25 (unchanged)

## Smoke

First run of `95-01-smoke-104-105.sql` failed with `SMOKE_FAIL_105 price_applied`. Cause: a defect in the smoke file,
not in the migration. Test 10 called `gnet_apply_price` and read the row back inside one IF expression, so the
sub-selects used the snapshot taken before the function wrote. A diagnostic run (also rolled back) showed the function
itself answering `applied` with `amount_eur=120`, `amount_czk=3000`, `distance_km=12.5`, `price_calc_state=done`. The
smoke file was fixed (the call result goes into a variable first; same change for the agreed-amount and res_no_conflict
calls) and re-run. No migration was edited.

Second run, `95-01-smoke-104-105.sql`:

```
SMOKE_OK_105 created_partner_created partner_to_review_auto duplicate_same_booking one_booking_row byte_exact_key_second_tx_same_partner two_accounts_two_partners blank_account_service_record one_service_record outbox_pending booking_unpriced_pending vehicle_types_12 vehicle_types_exact_3 find_booking_hit find_booking_miss_null price_applied agreed_price_skipped res_no_conflict
```

`95-02-smoke-106-107.sql` (first run):

```
SMOKE_OK_107 two_passengers passenger_position_unique pickup_parts iata_check notes note_scope_position_check note_scope_unique stop_position_12 stop_position_cap_20 vehicle_inserted plate_unique exchange_logged direction_check is_test_false vehicle_fk_set_null cascade_clean exchange_log_kept
```

## Cleanup

Checked after all smoke and diagnostic runs:

- bookings with a `PRG-SMK95%` reference: 0
- gnet_partners with an account number starting `SMOKE-`: 0
- integration_outbox rows with event type `gnet.price`: 0
- gnet_exchange_log rows: 0
- fleet_vehicles rows: 0
- gnet_partners: 3, gnet_bookings: 25 (same as right after the apply)

## Migration 108 (review follow-up, 2026-12-15)

Applied `108_gnet_intake_review_fixes` to `rideprestigo` after the owner's go-ahead (WR-03, WR-06).

- Before: unique constraints `gnet_bookings_gnet_res_no_key (gnet_res_no)` and `gnet_bookings_transaction_id_key`; 25 rows, `partner_id` null 0, duplicate `(partner_id, gnet_res_no)` pairs 0.
- After: `gnet_bookings_partner_res_no_key UNIQUE NULLS NOT DISTINCT (partner_id, gnet_res_no)` plus the transaction id constraint; one `gnet_intake_new`; EXECUTE anon false, authenticated false, service_role true.
- Rolled-back smoke `SMOKE_OK_108`: created; replay answers `duplicate` with `booking_status` pending, then cancelled; another partner with the same reservation number is created; the same partner with the same number gets `res_no_conflict` and leaves no booking.
- Cleanup: 0 smoke bookings, 0 smoke partners, 25 rows as before.

Next migration number: 109.
