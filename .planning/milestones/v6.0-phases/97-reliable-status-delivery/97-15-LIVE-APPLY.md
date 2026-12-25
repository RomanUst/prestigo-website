# 97-15 — live apply of migration 112 (gnet_push_review_fixes)

Applied by the orchestrator through the Supabase MCP on 2026-12-18, project `enakcryrtxlnjvjutfpv` (rideprestigo, eu-west-1).
Source of truth: `supabase/migrations/112_gnet_push_review_fixes.sql` at branch `docs/97-context`, commit `26dc65cd`.

## Decision

decision=apply-now

The owner answered `apply-now` to the Task 1 checkpoint on 2026-12-18 (this approval covers migration 112 only; the
approval of 111 in plan 97-03 was a separate one).

## Pre-checks

Read-only, run right before the apply.

| Check | Result |
|-------|--------|
| md5(prosrc) of the ten 111 functions | all ten equal the table in `97-03-LIVE-APPLY.md` (nothing changed live since 97-03) |
| `gnet_status_pushes` by state | delivered=91, no other state (no `sending` row: no caller exists yet) |
| `gnet_bookings` | 27 rows, 27 with `exchange_closed_at` |
| `integration_outbox` with `event_type = 'gnet.push'` | 0 |
| `integration_config` key `gnet_auth_alert_at` | absent |
| highest applied migration | `20261218143804 112_booking_change_requests`, then `20261218135124 111_gnet_status_pushes` |

### Deviation from the plan: the number 112 was already taken live

The plan expected `111_gnet_status_pushes` to be the highest applied migration. Another session had applied
`112_booking_change_requests` at 14:38 UTC the same day (it is on `origin/main` as
`supabase/migrations/112_booking_change_requests.sql`). It was read before the apply: one new table
`public.booking_change_requests` with an index, a REVOKE, RLS and one policy; no trigger, no function, nothing that
mentions GNet. The md5 table above proves it left the ten 111 functions alone.

Consequence: two migrations carry the number 112 (`112_booking_change_requests` and `112_gnet_push_review_fixes`). The
repository already has duplicate numbers (044, 089); Supabase orders by the timestamp version, not by the name, and the
two file names differ, so nothing conflicts at merge. The apply went ahead under the planned name. The next free number
is 113.

## Apply

`apply_migration`, name `112_gnet_push_review_fixes`, the file's full text: success on the first attempt, no error.
Recorded live as version `20261218222928`.

## Grants

`has_function_privilege(<role>, <function>, 'EXECUTE')`, `prosecdef` and `proconfig`, read after the apply.

### public.gnet_push_plan(uuid, text, text, jsonb)

- anon_execute=false
- authenticated_execute=false
- service_role_execute=true
- security definer = true, `search_path=""`

### public.gnet_push_claim(uuid, integer)

- anon_execute=false
- authenticated_execute=false
- service_role_execute=true
- security definer = true, `search_path=""`

### public.gnet_push_record(uuid, text, text, integer, integer, timestamptz)

- anon_execute=false
- authenticated_execute=false
- service_role_execute=true
- security definer = true, `search_path=""`

`select to_regprocedure('public.gnet_push_record(uuid, text, text, integer, integer)')` returns NULL.

old_overload_dropped=true

## md5 parity

File md5 = md5 of the text between `AS $$` and `$$;` of each function in the 112 file; live md5 = `md5(pg_proc.prosrc)`.

| Function | file md5 | live md5 | |
|----------|----------|----------|---|
| gnet_push_plan(uuid, text, text, jsonb) | 1b7c15d4c995d704b23dff19cab82bc0 | 1b7c15d4c995d704b23dff19cab82bc0 | md5_match=true |
| gnet_push_claim(uuid, integer) | 8b4a2e820e2a4b25d7e241ad5531e28a | 8b4a2e820e2a4b25d7e241ad5531e28a | md5_match=true |
| gnet_push_record(uuid, text, text, integer, integer, timestamptz) | 5e68a6669a3e1febae19a2197f58f949 | 5e68a6669a3e1febae19a2197f58f949 | md5_match=true |

The seven functions 112 does not touch keep their 97-03 values:

| Function | md5 (live, unchanged) |
|----------|-----------------------|
| gnet_push_chain_rank(text) | 4a925a7ce59d9ef96b1c98c3c3d352c7 |
| gnet_decline_reservation(uuid, text, text, text) | 7dceb7ce86ce9816e6577fddd0e0dfb5 |
| gnet_close_trip(uuid, numeric) | bd1e445377c4e397b33c956cbe28468a |
| gnet_push_manual_resend(uuid) | a0d9d2411f463f2ba5e1a975259d6bc8 |
| gnet_mark_partner_cancel(uuid) | 9fa590a9552e8135645c49588d9a5834 |
| gnet_claim_auth_alert(integer) | 862df29c18d05418d12d3592a425b097 |
| gnet_push_backfill_legacy() | 02991601ccb1bcfb8b56ae9bfef4af81 |

untouched_md5_unchanged=7

## Smoke 112

The DO block of `97-13-smoke-112.sql`, run through `execute_sql`. It ended in its own RAISE EXCEPTION (full rollback), on
the first run:

```
ERROR:  P0001: SMOKE_OK_112 bookings update_repeats_sending update_behind_sending price_while_confirm_sending sending_does_not_cover_pending_does cancel_behind_sending busy_not_superseded failed_superseded_by_cancel cancel_next claim_skips_cancelled claim_returns_lease stale_record_ignored fenced_record_applied unfenced_in_lease unfenced_after_lease_ignored bad_lease_refused old_overload_dropped grants_locked
CONTEXT:  PL/pgSQL function inline_code_block line 230 at RAISE
```

18 tokens: CR-01 (update_repeats_sending, update_behind_sending, price_while_confirm_sending,
sending_does_not_cover_pending_does), WR-01 (cancel_behind_sending, busy_not_superseded, failed_superseded_by_cancel,
cancel_next), WR-02 (claim_skips_cancelled), WR-03 (claim_returns_lease, stale_record_ignored, fenced_record_applied,
unfenced_in_lease, unfenced_after_lease_ignored, old_overload_dropped, grants_locked), IN-05 (bad_lease_refused).

## Smoke 111 re-run

The DO block of `97-01-smoke-111.sql`, run unchanged against the database with 112 applied. `gnet_push_record` changed
its signature; the smoke's five-argument calls resolve to the six-argument function through the DEFAULT of
`p_lease_until`, and each record follows its own claim inside the 120-second lease. The signatures of `gnet_push_plan`
and `gnet_push_claim` are unchanged. First run:

```
ERROR:  P0001: SMOKE_OK_111 bookings plan_one same_code_merges backfill_order step_back watchdog claim_head head_only record_delivered claim_next failed_once retry_wait cap_six claim_exhausted resend_keeps_delivered declined decline_twice_refused cancelled_gate reject_closes reject_final complete_delivered update_refused_completed close_planned already_closing close_once cancel_planned cancel_refused_recorded cancel_refused partner_cancel alert_throttle backfill backfill_error_one_less backfill_idempotent
CONTEXT:  PL/pgSQL function inline_code_block line 267 at RAISE
```

The same 33 tokens, in the same order, as in `97-03-LIVE-APPLY.md`.

## Cleanup

Read after both smokes.

| Check | Result |
|-------|--------|
| `gnet_bookings` with a `SMOKE-112%` or `SMOKE-97%` transaction id | 0 |
| `bookings` with the smoke e-mail `smoke@example.invalid` | 0 |
| `gnet_partners` with an account number `SMOKE-112%` or `SMOKE-97%` | 0 |
| `gnet_status_pushes` rows not tied to a real (non-smoke) GNet booking | 0 |
| `integration_outbox` with `event_type = 'gnet.push'` | 0 (as before) |
| `integration_config` key `gnet_auth_alert_at` | absent (as before) |
| `gnet_bookings` / with `exchange_closed_at` | 27 / 27 (as before) |
| `gnet_status_pushes` by state | delivered=91 (as before) |

## Deploy order

(a) The Phase 97 code is still undeployed (branch `docs/97-context`, not pushed). Production main calls none of
`gnet_push_plan`, `gnet_push_claim`, `gnet_push_record`, so replacing them and dropping the five-argument
`gnet_push_record` changes nothing on the live site.

(b) The branch code must match the 112 signatures before it is deployed: deploy only a commit that contains plan 97-14,
whose record call passes `p_lease_until` and reads `lease_until` from the claim. Such code fails every record against a
database without 112, so 112 must be live first. It is live now.

(c) The merge-day checklist of `97-03-LIVE-APPLY.md` (backfill re-run, drift query, owner-run robot pass, CANCEL probe)
still applies unchanged after the deploy.

From here on, any change to these three functions needs a new migration (113 or later); 112 is live and is not edited.
