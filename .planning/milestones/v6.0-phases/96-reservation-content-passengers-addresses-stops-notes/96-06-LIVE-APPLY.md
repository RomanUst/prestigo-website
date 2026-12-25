# 96-06 Live apply: migration 109

Applied by the orchestrator through the Supabase MCP on 2026-12-17, project `rideprestigo`
(`enakcryrtxlnjvjutfpv`, eu-west-1, Postgres 17).

## Decision

decision=apply-now

The owner chose "apply now" in the session on 2026-12-17 and, after the first confirmation window expired
unanswered, asked for the apply to be sent again. The second `apply_migration` call answered `success`.

## Pre-checks (read-only)

- Highest applied migration before the apply: `108_gnet_intake_review_fixes`.
- CHECK constraints on `public.booking_notes` before the apply: `booking_notes_body_check`,
  `booking_notes_scope_check`, `booking_notes_scope_position_check`, `booking_notes_stop_position_check`.

scope_check_name=booking_notes_scope_check

- `public.booking_notes` rows before the apply: 0. `public.booking_passengers` rows: 0.
- None of `booking_notes.visible_to_driver`, `booking_notes.context`, `bookings.booked_minutes` existed;
  `gnet_write_content` did not exist.
- The unique index the writer's `ON CONFLICT` targets exists:
  `booking_notes_scope_key (booking_id, scope, COALESCE((stop_position)::integer, 0))`.
- `public.booking_stops` has no user triggers; `free_minutes` is NOT NULL without a default (the writer sets 0).
- User triggers on `public.bookings`: `bookings_crm_sync`, `bookings_gcal_sync`, `bookings_lead_outbox`,
  `bookings_status_log`. None rejected the `booked_minutes` write (proved by the smoke, token `minutes_150`).

## Apply

One `apply_migration` call, name `109_gnet_reservation_content_writers`, answered `success`.

The SQL sent is the SQL of the committed file with the comment header and the section comments outside the
function bodies shortened. No statement was changed. Proof that the three function bodies are the committed ones:
`md5(pg_proc.prosrc)` on the live database equals the md5 of the text between the `$$` markers of the file.

| Function | md5 (file) | md5 (live) |
|---|---|---|
| `gnet_write_content` | 9c6351a6388e604889e1bba575417e76 | 9c6351a6388e604889e1bba575417e76 |
| `gnet_intake_new` | 6c283663abc7f583e093f18dda8b0943 | 6c283663abc7f583e093f18dda8b0943 |
| `erasure_anonymise_person` | d24d09ebd070e44c70960ea5e4c095b4 | d24d09ebd070e44c70960ea5e4c095b4 |

Highest applied migration after the apply: `109_gnet_reservation_content_writers`.

## Grants

`has_function_privilege(role, signature, 'EXECUTE')` after the apply.

`public.gnet_write_content(uuid, jsonb)`:
anon_execute=false
authenticated_execute=false
service_role_execute=true

`public.gnet_intake_new(text,text,text,jsonb,jsonb,text,text,text,text,text,boolean,text,text)`:
anon_execute=false
authenticated_execute=false
service_role_execute=true

`public.erasure_anonymise_person(uuid)`:
anon_execute=false
authenticated_execute=false
service_role_execute=true

## Columns and constraints

- `booking_notes.visible_to_driver` boolean NOT NULL default `false`
- `booking_notes.context` text, nullable
- `bookings.booked_minutes` integer, nullable
- CHECK constraints on `public.booking_notes` after the apply: `booking_notes_affiliate_hidden_check`,
  `booking_notes_body_check`, `booking_notes_context_check`, `booking_notes_scope_check`,
  `booking_notes_scope_position_check`, `booking_notes_stop_position_check`.

## Smoke

The full text of `96-01-smoke-109.sql` was run with `execute_sql`. It failed with its own RAISE EXCEPTION, as designed:

```
ERROR:  P0001: SMOKE_OK_109 booking passengers_3 name_clamped iata_upper parts_2 stops_free0 stop_iata_upper notes_8 affiliate_hidden context_other_only minutes_150 switch_kept note_removed notes_7 passenger_cap_50 affiliate_check intake_content intake_no_content
CONTEXT:  PL/pgSQL function inline_code_block line 174 at RAISE
```

All 18 tokens are present; no `SMOKE_FAIL_109` line.

## Cleanup

Counted after the smoke:

- bookings with reference `PRG-SMK96%`: 0
- gnet_bookings with transaction id `SMOKE-96%`: 0
- gnet_partners with account number `SMOKE-96%`: 0
- integration_outbox rows of the last 30 minutes for a booking that does not exist: 0
- booking_notes rows: 0; booking_passengers rows: 0

Nothing was left behind.
