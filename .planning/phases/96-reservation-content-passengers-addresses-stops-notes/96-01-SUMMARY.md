---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 01
subsystem: database
tags: [gnet, supabase, migration, security-definer, postgres, erasure]

requires:
  - phase: 95-reliable-intake-partner-mapping
    provides: tables booking_passengers / booking_location_parts / booking_notes (106), gnet_intake_new (108), erasure_anonymise_person (096)
provides:
  - "public.gnet_write_content(uuid, jsonb): one SECURITY DEFINER writer for passengers, address parts, stops, notes and booked minutes"
  - "gnet_intake_new calls the writer inside the intake transaction when p_booking carries a content key"
  - "booking_notes.visible_to_driver, booking_notes.context, scope 'other', booking_notes_affiliate_hidden_check, bookings.booked_minutes"
  - "erasure_anonymise_person covers the new personal data"
  - "rolled-back live smoke 96-01-smoke-109.sql"
affects: [96-02, 96-03, 96-06, 96-07, 96-08, gnet-farmin-route, admin-booking-panel, driver-view]

actuals:
  tokens: 15600
  tasks: 3
  commits: 3
plan_head_before: 2643914d6e1364f20283a2daf1f43e5e658b13af
plan_head_after: c7df6432f5c5f240ea2100b3cb0dbe05c4b9ddc6

tech-stack:
  added: []
  patterns:
    - "Single SQL writer shared by intake, UPDATE branch and backfill (no drift between callers)"
    - "Clamp every partner text with left() to the CHECK limit and cast a payload value only inside a CASE that checked jsonb_typeof first, so partner text cannot roll a NEW back"
    - "Data-modifying CTE (delete the notes not sent + upsert the rest) in one statement; ON CONFLICT never assigns the office-owned flag"

key-files:
  created:
    - supabase/migrations/109_gnet_reservation_content_writers.sql
    - tests/migration-109.test.ts
    - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-01-smoke-109.sql
  modified:
    - tests/migration-096.test.ts

key-decisions:
  - "Add-alongside for passengers: bookings.client_* stay NOT NULL and keep the lead passenger; the list lives in booking_passengers (accepted debt, per the plan)"
  - "A note carrying a stop_position on a non-stop scope keeps the note and ignores the position (lenient), a stop note without a valid 1..20 position is dropped"
  - "Content replace semantics: a content object without a passengers/parts/stops/notes key clears that kind for the booking"
  - "gnet_write_content takes a jsonb_typeof array guard instead of COALESCE(...,'[]') so a non-array value cannot raise inside jsonb_array_elements"

patterns-established:
  - "Erasure re-creation copies the previous definition character for character and the test removes the added statements to prove it"

requirements-completed: [RECV-04, RECV-05, RECV-06, RECV-07, NOTE-01, NOTE-02]

coverage:
  - id: D1
    description: "gnet_write_content writes passengers, address parts, stops, notes and booked minutes with clamps, ordinality positions and no waiting fee"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/migration-109.test.ts#109 gnet_write_content"
        status: pass
    human_judgment: false
  - id: D2
    description: "gnet_intake_new is the 108 body plus one content call in the same transaction"
    requirement: "RECV-05"
    verification:
      - kind: unit
        ref: "tests/migration-109.test.ts#109 gnet_intake_new"
        status: pass
    human_judgment: false
  - id: D3
    description: "visible_to_driver survives a partner re-send, affiliate notes are always hidden, scope other and context exist"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/migration-109.test.ts#109 new columns and constraints"
        status: pass
    human_judgment: false
  - id: D4
    description: "erasure_anonymise_person is the 096 body plus four statements for the new personal data"
    requirement: "RECV-06"
    verification:
      - kind: unit
        ref: "tests/migration-109.test.ts#109 erasure_anonymise_person"
        status: pass
    human_judgment: false
  - id: D5
    description: "Behaviour on the live database (writer, switch-keeping upsert, affiliate CHECK, intake call) proven by the rolled-back smoke"
    verification: []
    human_judgment: true
    rationale: "No Supabase access in the executor; plan 96-06 applies 109 and runs 96-01-smoke-109.sql, expecting an error starting SMOKE_OK_109"

duration: 12min
completed: 2026-12-17
status: complete
---

# Phase 96 Plan 01: Reservation content writers Summary

**Migration 109: one SECURITY DEFINER `gnet_write_content` writes a GNet reservation's passengers, address parts, stops, notes and booked minutes inside the intake transaction, the office's per-note "show to driver" switch survives partner re-sends, affiliate notes are CHECK-locked hidden, and erasure covers the new personal data.**

## Performance

- **Duration:** about 12 min
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files modified:** 4 (3 created, 1 modified)

## Accomplishments

- `public.gnet_write_content(uuid, jsonb)`: advisory lock first, early return on a non-object, passengers (1..50) and stops (1..20) positioned by WITH ORDINALITY, parts one row per role (first non-empty wins), every text clamped with `left()` to the 106 limits, airport code kept only as `^[A-Z]{3}$`, lat/lng only inside range, stops with wait 0 / free 0 / blocks 0 / fee 0, notes upserted with `visible_to_driver` never assigned on conflict and notes no longer sent removed, `booked_minutes` written from the json number.
- `gnet_intake_new`: 108 body verbatim (13 args) plus an `IF p_booking ? 'content'` call placed after the gnet_bookings insert and before the outbox job, so a NEW stays exactly-once and one database call.
- `booking_notes`: `visible_to_driver` (NOT NULL DEFAULT false), `context` (<= 200), scope list widened with `'other'`, `booking_notes_affiliate_hidden_check`. `bookings.booked_minutes` integer 1..10080.
- `erasure_anonymise_person`: 096 body character for character plus deletion of passengers, location parts and notes, and nulling of the nine stop part columns and the stop note.
- Rolled-back smoke `96-01-smoke-109.sql` (tokens passengers_3 ... intake_no_content, plus passenger_cap_50, stop_iata_upper, context_other_only) ending in `SMOKE_OK_109`.

## Task Commits

1. **Task 1 (tracer): writer + intake call + columns** - `29b9f334` (security)
2. **Task 2: erasure extension + 096 pin adjusted** - `32505538` (security)
3. **Task 3: rolled-back smoke** - `c7df6432` (test)

## Verification

- `npx vitest run tests/migration-109.test.ts tests/gnet-intake-migration.test.ts tests/gnet-data-model-migration.test.ts` : 81 passed (after Task 1).
- `npx vitest run tests/migration-109.test.ts tests/migration-096.test.ts tests/migration-091.test.ts tests/migration-089.test.ts tests/erasure-payment-pii.test.ts tests/erasure-migration.test.ts` : 211 passed (after Task 2). Isolation guard tests that name the erasure function (dashboard-app-isolation-guard, webhook-isolation-guard, webhook-isolation-runtime): 77 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the files of this plan. ESLint on both changed test files: clean.
- Not run locally: the SQL itself (no Postgres in the sandbox). Syntax and behaviour are proven only by the live smoke in plan 96-06.

## Deviations from Plan

### Auto-fixed / judgment calls

**1. [Rule 2 - Robustness] COALESCE on the visible flag and array-type guards**
- **Issue:** a missing `visible_to_driver` key would evaluate to NULL and violate NOT NULL, and `jsonb_array_elements` raises on a non-array value.
- **Fix:** `COALESCE(..., false)` on the flag; `jsonb_typeof(...) = 'array'` guards instead of `COALESCE(..., '[]')` for passengers, parts, stops and notes.
- **Commit:** 29b9f334

**2. [Judgment] Stray stop_position on a non-stop note is ignored, not a reason to drop the note**
- The plan says stop_position is a number "exactly when scope is stop"; the writer stores NULL for other scopes and keeps the note.

**3. [Process] Branch namespace check skipped**
- The generic pre-commit rule that a worktree HEAD must be in the `agent-*` namespace was not applied: the orchestrator explicitly pinned this worktree to branch `docs/96-context`. The protected-branch check (not main/master/develop/trunk/release) holds.

None of these change a requirement.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-96-01..04 mitigated in the migration and pinned by tests).

## For the orchestrator (plan 96-06)

1. Confirm the live constraint name `booking_notes_scope_check` (assumption A4) before applying 109, and that `bookings` has no UPDATE trigger that rejects `booked_minutes`.
2. Apply `supabase/migrations/109_gnet_reservation_content_writers.sql`, then run `96-01-smoke-109.sql`; success is an error whose message starts with `SMOKE_OK_109`. The SQL was not executed anywhere yet (a syntax slip would only show there).
3. After apply, check `has_function_privilege` for anon/authenticated on `gnet_write_content`, `gnet_intake_new` and `erasure_anonymise_person` is false.
4. Content JSON contract is in the 96-01 plan context; plan 96-02's mapper must emit exactly those keys (`notes[].context` only for scope other).

## Self-Check: PASSED

- 109 migration, tests/migration-109.test.ts, smoke file: present.
- Commits 29b9f334, 32505538, c7df6432: present on `docs/96-context`.
