---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 19
subsystem: database
tags: [gnet, supabase, migration, security, gap-closure]
status: complete

requires:
  - phase: 96-01
    provides: "migration 109 (live): gnet_write_content(uuid, jsonb), visible_to_driver, booking_notes"
provides:
  - "migration 110 file: gnet_write_content(uuid, jsonb, boolean DEFAULT false) with text-following visibility (CR-01)"
  - "gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean): one transactional partner UPDATE (WR-06)"
  - "admin_set_note_visibility(uuid, text, integer, text, boolean, uuid): audited switch, stale-text guard (WR-10)"
  - "erasure_booking_ids(uuid, uuid, text[]) with passenger email and phone match (WR-07)"
  - "96-19-smoke-110.sql rolled-back live smoke"
affects: [96-22, 96-23, 96-24]

actuals:
  tokens: 16400
  tasks: 3
  commits: 3
commits: 3
plan_head_before: 5fda939bbadf22bf207bb230202da524c7061d55
plan_head_after: 88b69e4bc8539bf35d8b3935a83ad6c116630d4a

key-files:
  created:
    - supabase/migrations/110_gnet_content_review_fixes.sql
    - tests/migration-110.test.ts
    - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-19-smoke-110.sql
  modified:
    - tests/migration-109.test.ts

key-decisions:
  - "R5: text the booking did not hold before a partner UPDATE is stored hidden (open question Q1 for the owner); the name sign is exempt (no switch, D-02)"
  - "gnet_apply_update and admin_set_note_visibility have no EXCEPTION block: a failure raises and rolls the whole call back"
  - "admin_set_note_visibility answers not_found for a NULL p_visible instead of raising (the test forbids the word EXCEPTION in its body, and the route validates the boolean)"
  - "A passenger match erases the whole booking's personal data (open question Q3)"

requirements-completed: [NOTE-01, NOTE-02, RECV-04, RECV-05, RECV-06, RECV-07]
---

# Phase 96 Plan 19: Migration 110, content review fixes Summary

Migration 110 makes the office's "show to driver" decision follow the note text on every partner UPDATE path, and folds in the transactional partner UPDATE, the audited visibility switch and the passenger-aware erasure lookup. It is a schema file only: the orchestrator applies it live in plan 96-24.

## Accomplishments

- CR-01: `gnet_write_content` re-created as `(p_booking_id uuid, p_content jsonb, p_partner_update boolean DEFAULT false)`; the two-argument form is dropped first. Everything except the notes statement is the 109 body unchanged (text test compares them). The notes statement reads the pre-call notes in a `cur` CTE and decides the flag per note in a `decided` CTE with one CASE: R1 affiliate hidden, R2 name sign takes the incoming flag, R3 same slot and identical body keeps the stored flag, R4 identical body elsewhere keeps that text's decision (`bool_and`), R5 partner UPDATE gives hidden, R6 first write keeps the incoming flag. `DO UPDATE` now also sets `visible_to_driver`. `gnet_intake_new` is not re-created: its two-argument PERFORM resolves to the default.
- WR-06: `gnet_apply_update` runs the open-status flat update, the content write (`PERFORM public.gnet_write_content(p_booking_id, p_content, true)`), the stale-price reset of a pending booking and the `gnet_bookings` snapshot in one transaction; a cancelled, completed or no_show booking answers `{status: closed}`.
- WR-10: `admin_set_note_visibility` locks with the writer's advisory lock, reads the note `FOR UPDATE`, refuses affiliate, name_sign and other scopes (`not_found`), refuses changed text (`changed`), answers `unchanged` without a write, otherwise updates the flag and inserts the `booking_edit_audit_log` row (`note_visibility:{scope}` / `note_visibility:stop:{n}`, `on`/`off`) in the same function.
- WR-07: `erasure_booking_ids` keeps its 075 body and three conditions and adds a booking_passengers match by normalised email and by the identity's non-shared phones (phone and phones[]). Same signature, so `erasure_scope`, `erasure_confirm` and `erasure_anonymise_person` pick it up unchanged.
- Smoke `96-19-smoke-110.sql`: rolled-back DO block, tokens listed below.

## Test results

- `npx vitest run` on tests/migration-*.test.ts, tests/erasure-*.test.ts, tests/gnet-intake-migration.test.ts, tests/gnet-content-contract.test.ts, tests/backfill-gnet-content.test.ts: 16 files, 430 tests passed.
- `npx tsc --noEmit`: 25 errors, all in tests/ (baseline unchanged, none in files touched here).
- `npx eslint --quiet` on the changed test files: clean.

## Deviations from Plan

None - plan executed as written. Notes:
- The only edit outside the plan's logic is in `tests/migration-109.test.ts`, which the plan lists: the `writer` constant now reads the 109 file, and a "superseded by 110" case was added.
- The smoke adds three tokens beyond the plan (`unchanged_text_kept`, `erasure_passenger_phones_array`, `erasure_shared_phone_absent`) and uses a fourth throwaway booking reference PRG-SMK110D for the intake call.

## For the orchestrator

Functions that 110 creates, re-creates or drops, with full signatures (use these for the md5 and privilege checks):

| Action | Signature | Grants |
|---|---|---|
| DROP | `public.gnet_write_content(uuid, jsonb)` | - |
| CREATE (re-created, new signature) | `public.gnet_write_content(uuid, jsonb, boolean DEFAULT false)` | service_role only |
| CREATE (new) | `public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean)` | service_role only |
| CREATE (new) | `public.admin_set_note_visibility(uuid, text, integer, text, boolean, uuid)` | service_role only |
| CREATE OR REPLACE (same signature) | `public.erasure_booking_ids(uuid, uuid, text[])` | nobody (internal helper) |

Check before applying:
- Run the smoke in a rolled-back transaction together with the migration first (the migration, then `96-19-smoke-110.sql`); success is an error starting `SMOKE_OK_110`, failure `SMOKE_FAIL_110 <step>`. The file could not be run here (no Postgres, no Supabase MCP), so its SQL has never executed: expect the first live run to be the first syntax check. Points most likely to need a touch: `jsonb_build_object(... 'hours', NULL ...)` in `upd_in`, `INSERT INTO public.contact_identities DEFAULT VALUES`, and the phone normaliser accepting the fake `+4200000000xx` numbers.
- After the real apply, check `has_function_privilege('anon'|'authenticated', ..., 'EXECUTE')` is false for all four signatures, and that `pg_proc` holds exactly one `gnet_write_content` (3 arguments).
- The live `gnet_intake_new` (13 arguments) calls the writer with two arguments; the smoke token `intake_two_arg` proves that call still resolves.
- Production code deployed today never calls the writer (it sends no content key), so DROP + CREATE is safe. The not-yet-deployed route in this branch calls `rpc('gnet_write_content', {p_booking_id, p_content})` with two named arguments, which PostgREST resolves to the three-argument function through its default (it means 'first write'); plans 96-22 and 96-23 move the route to `gnet_apply_update` and the admin PATCH to `admin_set_note_visibility`.

Smoke tokens, in order: `bookings`, `drop_create_3arg`, `first_write_defaults`, `same_text_kept`, `other_changed_hidden`, `stop_shift_hidden`, `note_removed`, `resend_hidden`, `update_new_text_hidden`, `name_sign_follows`, `affiliate_hidden`, `unchanged_text_kept`, `moved_text_kept`, `intake_two_arg`, `apply_update_atomic`, `apply_update_rollback`, `apply_update_closed`, `visibility_updated`, `visibility_stale`, `visibility_unchanged`, `visibility_refused`, `visibility_stop_field`, `erasure_passenger_email`, `erasure_other_email_absent`, `erasure_passenger_phone`, `erasure_passenger_phones_array`, `erasure_shared_phone_absent`.

Open questions for the owner (do not block):
- Q1 (R5): when a partner UPDATE brings a trip, pickup, drop-off, stop or driver note text the booking did not hold before, should the driver see it at once (D-09 default) or only after the office switches it on (planned here)? Text the office already decided keeps that decision either way; unrecognised notes stay OFF either way; the affiliate note is never shown. For certification: if the GNet robot checks an UPDATE with a changed driver note on the driver screen, the planned reading needs one office click first. Changing the answer later is the one `WHEN p_partner_update THEN false` branch plus its smoke token.
- Q3 (WR-07, information): a match on a non-lead passenger erases the personal data of the whole booking (the lead passenger's name, contacts, addresses, notes and raw payload go too), because the person's data can also sit in free-text notes, the name sign and the raw payload. The booking keeps its accounting data as today.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat register (T-96-54 to T-96-59 are mitigated in the SQL and pinned by text tests; the live proof is the smoke).

## Self-Check: PASSED
