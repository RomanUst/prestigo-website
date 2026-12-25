---
phase: 99-partner-updates-cancellations
plan: 20
subsystem: database
tags: [gap-closure, gnet, supabase, migration, plpgsql, security, smoke]

requires:
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-14: price half of migration 117 and its smoke with bookings A..J"
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-13: gnet_partner_events in migration 116"
provides:
  - "gnet_apply_update answers past when p_snapshot.pickup_in_past is true, after the refusal rule and before any write"
  - "one event and one set of partner_request rows per repeated refused UPDATE (10 minutes, while unreviewed, same asked values)"
  - "pickup_tz in the snapshot, the diff order, CHANGE_FIELDS and the office labels"
  - "text pins on the instant an event shares with its history rows"
  - "smoke 117 with nine new decision tokens and bookings A..M"
affects: [99-11, 99-15, 99-16]

actuals:
  tokens: 7166
  tasks: 2
  commits: 4
plan_head_before: 59aba436c349bf81c127d4d4c4021321af11e297
plan_head_after: 00115a092a598af6f10725df9d6c34ba829f2d73

tech-stack:
  added: []
  patterns:
    - "A flag computed by the route travels inside an existing jsonb parameter, so the function signature does not change"
    - "A repeat of a refused request is recognised by its asked values, read back from the history rows of the earlier event"

key-files:
  created: []
  modified:
    - supabase/migrations/117_gnet_partner_update.sql
    - tests/migration-117.test.ts
    - .planning/phases/99-partner-updates-cancellations/99-04-smoke-117.sql
    - lib/gnet-partner-change.ts
    - tests/gnet-partner-change.test.ts

key-decisions:
  - "A repeated refused UPDATE with the same asked values is one record per 10 minutes while nobody pressed Reviewed (owner-facing, provisional)"
  - "A past pickup is answered only for a trip still open to the partner; an identical resend whose pickup has passed is answered past, not unchanged"
  - "pickup_tz is recorded for the office and is not driver visible"

patterns-established:
  - "history rows of a partner event carry changed_at = the event's created_at, pinned by text test"

requirements-completed: [CHG-01]

coverage:
  - id: D1
    description: "A past pickup is answered after the refusal rule, writes nothing, and never reaches the writer or the snapshot (WR-01)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#117 a pickup in the past: answered after the refusal rule, before the write (WR-01, D-06, D-07)"
        status: pass
    human_judgment: true
    rationale: "Text contract only; the SQL has not run. Smoke token past runs in plan 99-11."
  - id: D2
    description: "A repeated refused UPDATE leaves one event and one set of rows; another asked value is recorded again (WR-06)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#117 a repeated refused UPDATE is one event (WR-06)"
        status: pass
    human_judgment: true
    rationale: "Text contract only; smoke tokens refused_repeat and refused_repeat_new_value run in plan 99-11. The 10-minute bound and the reviewed case are proven by text alone. The 10-minute rule is an owner-facing provisional choice."
  - id: D3
    description: "A change of the pickup zone alone gets a history row and an event, labelled Pickup time zone (IN-01)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#changed-field vocabulary (CHG-01)"
        status: pass
      - kind: unit
        ref: "tests/migration-117.test.ts#reads the pickup zone from the partner row, so a change of zone alone is recorded (IN-01)"
        status: pass
    human_judgment: true
    rationale: "The label and field list are tested; the SQL snapshot has not run. Smoke token tz_change runs in plan 99-11."
  - id: D4
    description: "An event and its history rows carry one instant: changed_at is now(), event inserts name no created_at, the clock is read once"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#117 an event and its history rows carry the same instant"
        status: pass
    human_judgment: false
  - id: D5
    description: "Smoke 117 covers the decision cases the review listed (IN-06)"
    requirement: "CHG-01"
    verification: []
    human_judgment: true
    rationale: "The smoke cannot run here; no database and no SQL parser. It runs in plan 99-11."

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 20: Migration 117 Gap Closure, Decision Half Summary

**Migration 117 (still a file only) now judges a past pickup after the owner's refusal rule, records a repeated refused UPDATE once, and keeps the pickup time zone in the history of partner changes.**

Nothing was run against a database. The proof so far is the text tests; the smoke runs in plan 99-11.

## Performance

- **Duration:** about 4 min of edits and tests (after reading)
- **Started:** 2026-12-22T01:32:58Z
- **Completed:** 2026-12-22T01:36:21Z
- **Tasks:** 2
- **Files modified:** 5

## Accomplishments

- WR-01 (SQL half): `gnet_apply_update` answers `{status: past, booking_reference, booking_status}` for the JSON true in `p_snapshot.pickup_in_past`, after the whole refusal branch. The signature and all old answer keys are unchanged.
- WR-06 (UPDATE half): the newest refused update event is reused when reason, fields and every asked value match, it is unreviewed and younger than 10 minutes. The answer carries its id and the current changes.
- IN-01: `pickup_tz` is in the snapshot, the diff order, the moved-inside-hour check, `CHANGE_FIELDS` and the office labels. The section 1 header now lists what is stored but not compared.
- IN-06 (117 decision cases): smoke tokens `past`, `refused_repeat`, `refused_repeat_new_value`, `tz_change`, `offered_no_notice`, `no_vehicle_class_change`, `assigned_near_refused`, `refused_no_calendar_call`, `history_time_equals_event`.

## Task Commits

1. **Task 1 (tracer): past pickup after the refusal rule** - `dfd536d4` (test, RED: 3 failed), `8a7349dd` (security)
2. **Task 2: refused repeat, pickup zone, timestamp pins, smoke cases** - `62247b03` (test, RED: 9 failed), `00115a09` (security)

Tracer gate: the Task 1 verify (both commands) was re-run and passed before Task 2.

## Verification

- `npx vitest run tests/migration-117.test.ts tests/migration-116.test.ts tests/gnet-partner-change.test.ts tests/booking-change-history.test.tsx tests/migration-110.test.ts tests/gnet-intake-migration.test.ts`: 6 files, 361 tests passed.
- Token greps of both tasks over the smoke: passed. Quote, bracket and `IF` / `END IF` counts of the smoke and of 117 balance.
- `npx tsc --noEmit`: 25 errors, the baseline, none outside `tests/`. `npx eslint --quiet` on the three changed TypeScript files: clean.
- The changed-at and created-at pins passed at once (the SQL already behaved so); they guard against a later change.
- By reading, the Phase 96 smoke `96-19-smoke-110.sql` still holds: its calls carry no `pickup_in_past`, and their pickup zone is `Europe/Prague`, the one the intake stored.

## Applied price-relevant updates per booking (smoke header)

| Booking | A | B | C | D | E | F | G | H | I | J | K | L | M |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Updates | 5 | 0 | 0 | 5 | 0 | 1 | 1 | 2 | 2 | 0 | 1 | 1 | 0 |
| Jobs queued | 3 reference | 0 | 0 | 5 re-price | 0 | 1 reference | 1 reference | 1 reference | 1 reference | 0 | 0 | 1 reference | 0 |

The limit is 8 per booking.

## Provisional owner choices

- **A repeated refused UPDATE with the same asked values is one record per 10 minutes** while nobody pressed Reviewed. To go back, remove the reuse block in the refused branch before the apply.

## Declared limits

- **An identical resend whose pickup has passed is answered past,** not unchanged: on a still-open booking the past check comes before the diff. Such an answer has no price key and schedules no notice catch-up. The route answers this way today.
- **Only the newest refused event is compared.** Two different refused requests sent in turn are recorded each time.
- **Asked values are compared as stored in the history,** clamped to 1000 characters.
- **A change of the pickup zone alone is not told to the driver,** although it moves the instant of the pickup. The office gets the event and the history row.

## Decisions Made

- The section 1 header also names the context of a note as stored but not compared; the plan's list did not have it.
- Smoke steps `refused_repeat` and `refused_repeat_new_value` run directly after step 9. Events of one transaction share `created_at`, so a later third refused request on B would make "the newest" depend on the event id.
- The new cases use fresh bookings K, L and M, and `tz_change` uses H, so no existing per-booking count changes.
- The existing text case for the single clock use moved into the new shared-instant group.

## Deviations from Plan

None - plan executed as written.

## Issues Encountered

None.

## For the following plans

- **99-15:** the route does not send `pickup_in_past` yet, and `parseUpdateAnswer` returns null for `past`. **Do not apply 117 before plan 99-15 is in.**
- **99-11:** step `refused_no_calendar_call` counts `net.http_request_queue` twice. If it fails with a smaller second count, another session's call left the queue: run the smoke again. The step only bites where the two vault secrets of migration 063 exist.
- **State:** `state.advance-plan` may decline while other gap plans have no SUMMARY.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Migration 117 has both gap-closure halves. Plan 99-15 reads the new `past` answer.

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-22*

## Self-Check: PASSED

The five changed files, this summary and the four task commits were found.
