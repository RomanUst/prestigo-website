# 97-03 Live apply of migration 111 (gnet_status_pushes)

Applied by the orchestrator through the Supabase MCP on 2026-12-18, project `enakcryrtxlnjvjutfpv` (rideprestigo, eu-west-1).

## Decision

decision=apply-now

The owner answered `apply-now` in the execute-phase session on 2026-12-18. Reason given to the owner: no open GNet
booking existed, the deployed code reads none of the new objects, and the SQL had never been parsed by Postgres.

## Pre-checks

Read-only, before the apply.

- Highest applied migration: `110_gnet_content_review_fixes` (then 109, 108, 107).
- `public.gnet_status_pushes` did not exist; no `gnet_push_*`, decline, close, partner-cancel or alert function existed.
- `integration_config` key `gnet_auth_alert_at`: 0 rows.
- First count (about two hours before the apply): `gnet_bookings` total=21, with last_push_status=19, with last_push_error=0.
  Distribution (booking status / last_push_status / error): cancelled/CONFIRMED/false 7; cancelled/NULL/false 2;
  completed/COMPLETE/false 12.
- At apply time the table held 27 rows: six more robot reservations were created on 2026-12-18 between 12:58 and
  13:03 UTC (pickup 2028-02-04, all cancelled, no status ever pushed). No booking was open at either moment.
- Signatures the migration depends on, checked live: `outbox_enqueue(text, text, uuid, text, timestamptz DEFAULT now())
  -> boolean`; `advance_booking_status(uuid, text, text, text, text, text, jsonb DEFAULT '{}') -> jsonb`;
  `integration_config(key text PRIMARY KEY, value text, updated_at timestamptz)`; `gnet_bookings.created_at` exists.

## Apply

- `apply_migration` name `111_gnet_status_pushes`: success on the first attempt, no error.
- The applied text is the file `supabase/migrations/111_gnet_status_pushes.sql` with the comments outside the function
  bodies shortened. Every statement and every function body is unchanged: `md5(pg_proc.prosrc)` of all ten live
  functions equals the md5 of the body in the file.

| Function | md5 (live = file) |
|---|---|
| gnet_push_chain_rank(text) | 4a925a7ce59d9ef96b1c98c3c3d352c7 |
| gnet_push_plan(uuid, text, text, jsonb) | 09751493e39a89d8502c404836c51c9c |
| gnet_push_claim(uuid, integer) | c788a13d07096b875fbf97ce9648a89d |
| gnet_push_record(uuid, text, text, integer, integer) | fd15d3ae5d6bac41585a35ff0de8ccfc |
| gnet_decline_reservation(uuid, text, text, text) | 7dceb7ce86ce9816e6577fddd0e0dfb5 |
| gnet_close_trip(uuid, numeric) | bd1e445377c4e397b33c956cbe28468a |
| gnet_push_manual_resend(uuid) | a0d9d2411f463f2ba5e1a975259d6bc8 |
| gnet_mark_partner_cancel(uuid) | 9fa590a9552e8135645c49588d9a5834 |
| gnet_claim_auth_alert(integer) | 862df29c18d05418d12d3592a425b097 |
| gnet_push_backfill_legacy() | 02991601ccb1bcfb8b56ae9bfef4af81 |

- `supabase_migrations.schema_migrations` now lists `111_gnet_status_pushes`.

## Grants

`has_function_privilege(<role>, <function>, 'EXECUTE')` after the apply (T-97-09):

gnet_push_chain_rank(text)
anon_execute=false
authenticated_execute=false
service_role_execute=true

gnet_push_plan(uuid, text, text, jsonb)
anon_execute=false
authenticated_execute=false
service_role_execute=true

gnet_push_claim(uuid, integer)
anon_execute=false
authenticated_execute=false
service_role_execute=true

gnet_push_record(uuid, text, text, integer, integer)
anon_execute=false
authenticated_execute=false
service_role_execute=true

gnet_decline_reservation(uuid, text, text, text)
anon_execute=false
authenticated_execute=false
service_role_execute=true

gnet_close_trip(uuid, numeric)
anon_execute=false
authenticated_execute=false
service_role_execute=true

gnet_push_manual_resend(uuid)
anon_execute=false
authenticated_execute=false
service_role_execute=true

gnet_mark_partner_cancel(uuid)
anon_execute=false
authenticated_execute=false
service_role_execute=true

gnet_claim_auth_alert(integer)
anon_execute=false
authenticated_execute=false
service_role_execute=true

gnet_push_backfill_legacy()
anon_execute=false
authenticated_execute=false
service_role_execute=true

Nine functions are SECURITY DEFINER (`prosecdef=true`); `gnet_push_chain_rank` is a plain IMMUTABLE SQL helper.

rls_gnet_status_pushes=true

The six new `gnet_bookings` columns are present: closed_total_eur, decline_comment, decline_reason_code, declined_at,
exchange_closed_at, exchange_closed_code.

## Backfill

The backfill ran once inside the apply (last statement of the migration).

- `gnet_bookings` total=27, all 27 have `exchange_closed_at` set (every booking is completed or cancelled).
- `exchange_closed_code`: CLOSE 12 (completed, COMPLETE delivered by the old engine with CLOSE in the same call);
  CONFIRMED 7 (cancelled after CONFIRMED was delivered); NULL 8 (cancelled, nothing ever delivered: the 2 old ones and
  the 6 robot reservations of 2026-12-18).
- Ledger: 91 rows for 19 bookings, all `delivered` (12 x 7 chain codes + 7 x CONFIRMED).
- Drift query (legacy rank above the ledger's furthest delivered rank, open exchange, no error): zero rows.

drift_rows=0

- Robot (gnettest) bookings: none removed. The row count only grew (21 -> 27) through new reservations; the migration
  deletes nothing.
- `integration_outbox` rows with event_type `gnet.push`: 0 (the backfill enqueues nothing).

## Smoke

Full text of `97-01-smoke-111.sql` (comments dropped) through `execute_sql`, after the apply. It failed with its own
RAISE EXCEPTION, as designed, on the first run, with no change needed to migration 111:

```
ERROR:  P0001: SMOKE_OK_111 bookings plan_one same_code_merges backfill_order step_back watchdog claim_head head_only record_delivered claim_next failed_once retry_wait cap_six claim_exhausted resend_keeps_delivered declined decline_twice_refused cancelled_gate reject_closes reject_final complete_delivered update_refused_completed close_planned already_closing close_once cancel_planned cancel_refused_recorded cancel_refused partner_cancel alert_throttle backfill backfill_error_one_less backfill_idempotent
CONTEXT:  PL/pgSQL function inline_code_block line 254 at RAISE
```

33 proof tokens, all present.

## Cleanup

After the smoke (T-97-10):

- bookings with a `SMOKE-97` transaction: 0
- `gnet_partners` with account number starting `SMOKE-97`: 0
- `gnet_status_pushes` rows keyed to a smoke booking: 0 (table total still 91)
- `integration_outbox` rows with event_type `gnet.push`: 0
- `integration_config` key `gnet_auth_alert_at`: 0 (the smoke's DELETE and inserts rolled back)
- `gnet_bookings` total 27, closed 27: unchanged by the smoke.

## Post-deploy checklist

To run on merge day, after the Vercel production deploy of the Phase 97 code is live. Migration 111 is already live, so
the code can ship at any time; between now and the deploy the old engine keeps writing only `last_push_*`.

(a) `select public.gnet_push_backfill_legacy();` — fills the ledger for GNet bookings created between this apply and
    the deploy (it touches only bookings with an open exchange and no ledger row).

(b) Re-run the drift query, expect zero rows:

```sql
select g.booking_id from public.gnet_bookings g
 where public.gnet_push_chain_rank(g.last_push_status) >
       coalesce((select max(public.gnet_push_chain_rank(p.code)) from public.gnet_status_pushes p
                  where p.booking_id = g.booking_id and p.kind = 'status' and p.state = 'delivered'), 0)
   and g.last_push_error is null and g.exchange_closed_at is null;
```

    If rows come back, insert the missing delivered rows by hand and record them here.

(c) Owner-run GNet Integration Robot pass: FI-9, FI-10, FI-11, FI-12, FI-18, FI-24, one scenario that skips a step in
    dispatch (D-06 burst), one decline (STAT-09). On the Full lifecycle scenario press **Close trip** on the booking
    within the robot's step window: CLOSE is no longer sent together with COMPLETE (D-13, RESEARCH Pitfall 9).

(d) Owner-run probe: cancel an assigned gnettest trip from the admin and record GNet's answer to the CANCEL (D-19,
    RESEARCH A6: the HTTP form of a refusal is still an assumption).

Note for the deploy order: since plan 97-08 the admin list reads the new `gnet_bookings` columns, so the Phase 97 code
must not be deployed against a database without migration 111. That condition is now met.
