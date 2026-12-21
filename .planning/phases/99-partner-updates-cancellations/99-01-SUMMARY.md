---
phase: 99-partner-updates-cancellations
plan: 01
subsystem: database
tags: [gnet, supabase, migration, security, plpgsql, rls]

requires:
  - phase: 97-reliable-status-delivery
    provides: gnet_status_pushes ledger, gnet_mark_partner_cancel, advance_booking_status as the one status writer
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: vehicle on the assignment, released_at, class rule of lib/fleet.ts
provides:
  - "Migration 116 file (not applied): gnet_apply_cancel, gnet_partner_refusal, gnet_current_assignment"
  - "gnet_partner_events table, booking_edit_audit_log.source, gnet_bookings.reference_amount_eur"
  - "gnet_vehicle_class_allows and gnet_partner_mark_reviewed"
  - "Rolled-back live smoke ending in SMOKE_OK_116"
affects: [99-02, 99-04, 99-05, 99-06, 99-08, 99-09, 99-10, 99-11]

actuals:
  tokens: 14800
  tasks: 3
  commits: 5
plan_head_before: 303c2d5fb54bc0c260e3af1bb1c22a310d612d68
plan_head_after: 9d496c6184296a2134aecc2a7965309d02646498

tech-stack:
  added: []
  patterns:
    - "Partner request = one locked RPC that decides, writes and builds the answer from what it wrote"
    - "Lock order: content advisory lock, then gnet_bookings, then bookings"

key-files:
  created:
    - supabase/migrations/116_gnet_partner_changes.sql
    - tests/migration-116.test.ts
    - .planning/phases/99-partner-updates-cancellations/99-01-smoke-116.sql
    - .planning/phases/99-partner-updates-cancellations/deferred-items.md
  modified: []

key-decisions:
  - "A missing or empty pickup date or time is judged too_close: a NULL cast does not raise, so it has its own arm"
  - "The pg_timezone_names lookup runs only for confirmed and assigned bookings"
  - "The threshold uses now() as the plan states, so a call that waits on a lock is judged at its transaction start"

patterns-established:
  - "Internal definer helpers are revoked from PUBLIC, anon, authenticated and service_role"

requirements-completed: []  # Plan requirements CHG-01, CHG-02, CHG-03 are shared with later Phase 99 plans and stay open.

coverage:
  - id: D1
    description: "A partner CANCEL is decided, written and answered in one locked SQL transaction by the 1-hour / driver-left rule"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "npx vitest run tests/migration-116.test.ts (text contract of 116)"
        status: pass
      - kind: integration
        ref: ".planning/phases/99-partner-updates-cancellations/99-01-smoke-116.sql"
        status: unknown
    human_judgment: true
    rationale: "The SQL has never been executed; runtime behaviour is proven only when plan 99-11 applies 116 and runs the smoke."
  - id: D2
    description: "Partner event table, audit source column and reference-figure column, closed to anon and authenticated"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "npx vitest run tests/migration-116.test.ts"
        status: pass
    human_judgment: true
    rationale: "Schema is not applied yet; RLS and grants are checked live by the smoke tokens rls and grants."
  - id: D3
    description: "SQL class rule equal to ALLOWED_VEHICLE_CLASSES, and the audited Reviewed RPC"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-116.test.ts#allows exactly the classes of ALLOWED_VEHICLE_CLASSES, and has no fourth arm"
        status: pass
    human_judgment: true
    rationale: "Text parity and contract only; execution is proven by the smoke tokens class_allows and reviewed."
  - id: D4
    description: "No money path and nothing planned for GNet on a partner cancel"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/migration-116.test.ts#plans and sends nothing to GNet and touches no money (97 D-17)"
        status: pass
    human_judgment: true
    rationale: "The plan marks the money prohibition as judgment; the no-push rule also needs the live smoke token no_gnet_push."

duration: 8min
completed: 2026-12-21
status: complete
---

# Phase 99 Plan 01: Migration 116, partner CANCEL and shared schema Summary

**A partner CANCEL is now one locked SQL decision (too_close from exactly 1 hour before pickup, in_progress once the driver has left), with the partner event table, audit source, reference figure, class rule and Reviewed RPC the later plans build on. The migration is a file only; it has not been applied or executed.**

## Performance

- **Duration:** about 8 min
- **Started:** 2026-12-21T22:12:17Z
- **Completed:** 2026-12-21T22:20:00Z
- **Tasks:** 3 of 3
- **Files created:** 3 plan files plus deferred-items.md

## Accomplishments

- `gnet_apply_cancel` takes the advisory lock, then `gnet_bookings`, then `bookings`, writes the status only through `advance_booking_status` (source `gnet_partner_cancel`), closes the exchange, writes one history row and one event, and answers with the driver to tell.
- `gnet_partner_refusal` is the one threshold rule, reusable by `gnet_apply_update` in migration 117; it never raises and fails closed.
- Shared schema and RPCs in place: `gnet_partner_events`, `booking_edit_audit_log.source`, `gnet_bookings.reference_amount_eur`, `gnet_vehicle_class_allows`, `gnet_partner_mark_reviewed`.

## Task Commits

1. **Task 1 (tracer): threshold helper and gnet_apply_cancel** - `4099c24d` (test), `9a9c9a31` (security)
2. **Task 2: class-rule mirror and Reviewed RPC** - `114dded4` (test), `55127640` (security)
3. **Task 3: rolled-back live smoke** - `9d496c61` (test)

## Verification

| Check | Result |
|---|---|
| `npx vitest run tests/migration-116.test.ts` | 41/41 pass |
| All test files that read migrations (53) | 52 files and 1649 tests pass; 1 file fails to load (pre-existing, see deferred-items.md) |
| `npx tsc --noEmit` | 25 errors, the baseline; none in the new test |
| `npx eslint --quiet tests/migration-116.test.ts` | clean |
| Task 3 grep verify | pass |
| Live smoke 99-01-smoke-116.sql | NOT RUN (plan 99-11) |

Tracer gate: the Task 1 verify was re-run after its commit (34/34) before Task 2 started.

## Decisions Made

See `key-decisions` in the frontmatter. Everything else follows the plan.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical check] A NULL or empty pickup date/time would have accepted the cancel**
- **Found during:** Task 1
- **Issue:** The planned expression casts `date || ' ' || time`. With a NULL part the cast returns NULL without raising, the comparison is NULL, and a confirmed booking would fall through to "accept". An empty time would read as midnight. The plan's truth says an unreadable pickup is `too_close`.
- **Fix:** `NULLIF(btrim(..), '')` on both parts and an explicit `v_pickup IS NULL` arm; smoke covers NULL date and empty time.
- **Files modified:** supabase/migrations/116_gnet_partner_changes.sql, tests/migration-116.test.ts, 99-01-smoke-116.sql
- **Committed in:** `9a9c9a31`, `9d496c61`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Makes the planned fail-closed truth hold. No scope change.

## Issues Encountered

- There is no local PostgreSQL or SQL parser in this worktree, so neither the migration nor the smoke has been syntax-checked by a database. The first execution is in plan 99-11.
- `check tdd-red-evidence` reads neither vitest's default output nor its JUnit output correctly. The RED records were built from `--reporter=tap-flat` output of the same run with the `# tests / # pass / # fail` counters appended; both records returned `RED_EVIDENCE_OK`.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Ready for 99-02 and the plans that read the `gnet_apply_cancel` answer shape.
- For 99-11: apply 116 and run `99-01-smoke-116.sql`; success is an error starting with `SMOKE_OK_116`. Also worth timing one `gnet_apply_cancel` on a confirmed booking: the planned `pg_timezone_names` lookup was not measured on prod, and the Farm In answer has a 3-second budget.
- For 99-04 (migration 117): keep the content advisory lock first and take `gnet_bookings` before `bookings`. The current `gnet_apply_update` (110) takes the two rows in the opposite order.
- The plan's flagged assumptions stay open for the owner at verify time: an unreadable pickup is refused, and a repeated CANCEL after a refusal writes a second refused event.

## Self-Check: PASSED

- FOUND: supabase/migrations/116_gnet_partner_changes.sql, tests/migration-116.test.ts, 99-01-smoke-116.sql, deferred-items.md
- FOUND commits: 4099c24d, 9a9c9a31, 114dded4, 55127640, 9d496c61

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-21*
