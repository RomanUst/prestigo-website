# 96-24 Live apply: migration 110

Applied by the orchestrator through the Supabase MCP on 2026-12-18, project `rideprestigo`
(`enakcryrtxlnjvjutfpv`, eu-west-1, Postgres 17).

This file holds ids, counts and fixed smoke strings only: no passenger name, phone or note text.

## Decision

decision=apply-now

The owner decided on 2026-12-17, before the file existed, that 110 is applied as soon as it is written and its tests
pass ("apply migration 110 now"), and asked again on 2026-12-18 for the apply to be sent. The plan checker confirmed the
early apply is safe for production (the deployed code calls none of the functions). So the apply ran right after plan
96-19, before plans 96-22 and 96-23 finished, instead of after them as the plan's wave order had it. Accepted cost: a
defect found later in 110 needs migration 111 instead of an edit.

Open owner question Q1 (rule R5: a note text that is new to the booking on a partner UPDATE arrives hidden) is NOT
settled by this apply. It must be answered before the Phase 96 code merges to main; a different answer is one CASE
branch in a follow-up migration 111.

## Pre-checks (read-only)

- Highest applied migration before the apply: `109_gnet_reservation_content_writers`.
- Functions before the apply: exactly one `gnet_write_content`; `gnet_apply_update` and `admin_set_note_visibility` did
  not exist.

writer_signature_before=gnet_write_content(uuid, jsonb)

- `erasure_booking_ids(uuid, uuid, text[])` existed (md5 of the body f5a480c4c0dc436e72a4464174f53f12); EXECUTE was
  false for anon and authenticated, true for service_role.
- The deployed production code (`origin/main` at 52252415) was searched under `app`, `lib`, `components` and `scripts`
  for `gnet_write_content`, `gnet_apply_update` and `admin_set_note_visibility`: no file calls any of them.

prod_calls_writer=0

- `public.booking_notes` rows: 0. `public.booking_passengers` rows: 0. Open GNet bookings on production: 0.
- Objects 110 relies on exist: `identity_normalize_email(text)`, `identity_normalize_phone(text)`, `identity_phones`,
  `phone_flags.shared`, `booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id)`,
  `gnet_bookings.pickup_tz / pickup_tz_source / price_calc_state / mapping_exact`.

## Dry run (rolled back)

Before the real apply, the whole migration, an md5 check of the four function bodies and the full smoke ran inside one
explicit transaction (`BEGIN … ROLLBACK`).

- First attempt (2026-12-17): the Supabase confirmation window expired unanswered. Nothing ran.
- Second attempt (2026-12-18): the migration created, the md5 check passed, the smoke passed 22 tokens and then raised
  `SMOKE_FAIL_110 erasure_passenger_phone`. The transaction rolled back: afterwards the writer still had two arguments,
  the two new functions did not exist and no smoke row was left.
- Cause: a defect in the smoke DATA, not in 110. The live `identity_normalize_phone` deliberately returns NULL for
  placeholder numbers that start `+4200` or `+4210`, and the smoke used `+4200000000xx` for the passenger phone
  lookup. The three numbers were changed to the `+999000000xx` shape (an unassigned country code) in
  `96-19-smoke-110.sql` (commit e2389b6b). Migration 110 was not changed.

## Apply

One `apply_migration` call, name `110_gnet_content_review_fixes`, answered `success`.

The SQL sent is the SQL of the committed file with the comment header and the rule text outside the function bodies
shortened. No statement was changed. Highest applied migration after the apply: `110_gnet_content_review_fixes`.

writer_signature_after=gnet_write_content(uuid, jsonb, boolean)

Exactly one `gnet_write_content` exists after the apply (3 arguments, the third with a default). `gnet_intake_new` was
not re-created: its body md5 is still 6c283663abc7f583e093f18dda8b0943 (the 109 value).

## Function bodies (md5)

`md5(pg_proc.prosrc)` on the live database against the md5 of the text between the `$$` markers of the committed file.

| Function | md5 (file) | md5 (live) |
|---|---|---|
| `gnet_write_content` | 5abf2cc063b9fc2af8aee9c5d37f110f | 5abf2cc063b9fc2af8aee9c5d37f110f |
| `gnet_apply_update` | c36552242456f5130ed1a7b1bf023920 | c36552242456f5130ed1a7b1bf023920 |
| `admin_set_note_visibility` | ae87cfc82de472a418f784cb462fcaea | ae87cfc82de472a418f784cb462fcaea |
| `erasure_booking_ids` | d2ba223b80e240182edbbba3cb3e6514 | d2ba223b80e240182edbbba3cb3e6514 |

All four are SECURITY DEFINER with `search_path=""`.

## Grants

`has_function_privilege(role, signature, 'EXECUTE')` after the apply.

`public.gnet_write_content(uuid, jsonb, boolean)`:
anon_execute=false
authenticated_execute=false
service_role_execute=true

`public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean)`:
anon_execute=false
authenticated_execute=false
service_role_execute=true

`public.admin_set_note_visibility(uuid, text, integer, text, boolean, uuid)`:
anon_execute=false
authenticated_execute=false
service_role_execute=true

`public.erasure_booking_ids(uuid, uuid, text[])` (internal helper, 110 grants it to nobody):
anon_execute=false
authenticated_execute=false
observed for service_role: true (unchanged from before the apply; the grant predates 110 and CREATE OR REPLACE keeps it)

## Smoke

The full text of `96-19-smoke-110.sql` (with the `+999` numbers) was run with `execute_sql` after the real apply. It
failed with its own RAISE EXCEPTION, as designed:

```
ERROR:  P0001: SMOKE_OK_110 bookings drop_create_3arg first_write_defaults same_text_kept other_changed_hidden stop_shift_hidden note_removed resend_hidden update_new_text_hidden name_sign_follows affiliate_hidden unchanged_text_kept moved_text_kept intake_two_arg apply_update_atomic apply_update_rollback apply_update_closed visibility_updated visibility_stale visibility_unchanged visibility_refused visibility_stop_field erasure_passenger_email erasure_other_email_absent erasure_passenger_phone erasure_passenger_phones_array erasure_shared_phone_absent
CONTEXT:  PL/pgSQL function inline_code_block line 336 at RAISE
```

All 27 tokens are present; no `SMOKE_FAIL_110` line. The three CR-01 paths are among them: `other_changed_hidden`,
`stop_shift_hidden`, `resend_hidden`. `intake_two_arg` proves the live `gnet_intake_new` still resolves its
two-argument call.

## Cleanup

Counted after the smoke:

- bookings with reference `PRG-SMK110%`: 0
- gnet_bookings with transaction id `SMOKE-110%`: 0
- gnet_partners with account number `SMOKE-110%`: 0
- integration_outbox rows of the last 60 minutes for a booking that does not exist: 0
- booking_notes rows: 0; booking_passengers rows: 0
- identity_phones and phone_flags rows with a `+999000000%` number: 0
- booking_edit_audit_log rows with a `note_visibility:%` field: 0

Nothing was left behind.

## Deploy gate

Before the PR for Phase 96 is opened, the live signatures are re-checked once more (the three function signatures above
must still exist), and owner question Q1 must be answered.

DEPLOY_GATE: open

The Phase 96 merge to main may now go to production; the post-deploy steps P1-P5 of 96-14-LIVE-APPLY.md follow it as
written there.
