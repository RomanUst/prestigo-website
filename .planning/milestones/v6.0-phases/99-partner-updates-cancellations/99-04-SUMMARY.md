---
phase: 99-partner-updates-cancellations
plan: 04
subsystem: database
tags: [gnet, supabase, migration, security, plpgsql]

requires:
  - phase: 99-01
    provides: "migration 116 file: gnet_partner_refusal, gnet_current_assignment, gnet_vehicle_class_allows, gnet_partner_events, audit source, reference_amount_eur"
  - phase: 99-02
    provides: "CHANGE_FIELDS, DRIVER_VISIBLE_CHANGE_FIELDS and the answer shape parseUpdateAnswer accepts"
provides:
  - "Migration 117 file (not applied): gnet_change_snapshot, gnet_change_diff, gnet_update_write, gnet_apply_update v2"
  - "Rolled-back live smoke ending in SMOKE_OK_117"
affects: [99-06, 99-07, 99-09, 99-11]

actuals:
  tokens: 21800
  tasks: 3
  commits: 5
plan_head_before: a12c1742251f928f45e15e4be8af839fba231fdc
plan_head_after: cce9b66f4a3373a88146e6a2f614656aa5c832da

tech-stack:
  added: []
  patterns:
    - "Diff = snapshot, real writer, snapshot; the history describes what was stored, not what was sent"
    - "A refused write is dry-run in a sub-transaction rolled back by its own SQLSTATE (P0099); only the plpgsql variables survive"

key-files:
  created:
    - supabase/migrations/117_gnet_partner_update.sql
    - tests/migration-117.test.ts
    - .planning/phases/99-partner-updates-cancellations/99-04-smoke-117.sql
  modified: []

key-decisions:
  - "booking_status in the 'updated' answer is the status after the call ('confirmed' after a D-09 step back); previous_status carries the old one"
  - "The release object carries the pickup date and time from before the change: that is what the removed driver had on his list"
  - "The snapshot reads every column the content writer stores (all stop address parts, further passenger phones), so no stored change passes without a history row"

patterns-established:
  - "A text test checks the snapshot against the column lists of the writer it describes"

requirements-completed: []  # CHG-01 is shared with later Phase 99 plans and stays open.

coverage:
  - id: D1
    description: "An applied partner UPDATE writes one history row per changed field and one applied event in the transaction of the write"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "npx vitest run tests/migration-117.test.ts (text contract of 117)"
        status: pass
      - kind: integration
        ref: ".planning/phases/99-partner-updates-cancellations/99-04-smoke-117.sql"
        status: unknown
    human_judgment: true
    rationale: "The SQL has never been executed; runtime behaviour is proven only when plan 99-11 applies 116 and 117 and runs the smoke."
  - id: D2
    description: "A closed trip refuses the UPDATE with nothing kept and the asked values stored as partner_request rows"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#117 refused UPDATE: dry run, nothing applied, the request stored (D-06, D-07)"
        status: pass
      - kind: integration
        ref: "99-04-smoke-117.sql tokens refused_near_no_trace, refused_started"
        status: unknown
    human_judgment: true
    rationale: "That the sub-transaction leaves no trace is a database behaviour; only the live smoke compares the rows."
  - id: D3
    description: "A class the assigned vehicle no longer satisfies removes driver and vehicle (D-09)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#117 D-09: a class the assigned vehicle no longer satisfies releases driver and vehicle"
        status: pass
      - kind: integration
        ref: "99-04-smoke-117.sql tokens release_class, release_unconfirmed, keep_class"
        status: unknown
    human_judgment: true
    rationale: "Status step, assignment rows and log rows are proven only live."
  - id: D4
    description: "An agreed or CONFIRMED-delivered price is never re-priced; it only gets a reference job (D-18)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#117 D-18: an agreed or delivered price is never re-priced"
        status: pass
      - kind: integration
        ref: "99-04-smoke-117.sql tokens price_agreed, price_delivered_lock, price_unlocked"
        status: unknown
    human_judgment: true
    rationale: "Text contract only until the smoke runs."
  - id: D5
    description: "The driver-visible flag in SQL equals the 14 fields of lib/gnet-partner-change.ts (D-12)"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-117.test.ts#sets driver_visible from the list of lib/gnet-partner-change.ts (D-12)"
        status: pass
    human_judgment: false

duration: 8min
completed: 2026-12-21
status: complete
---

# Phase 99 Plan 04: Migration 117, partner UPDATE as one decision Summary

**A partner UPDATE is now one locked SQL decision: applied with a history row per changed field, or refused with nothing kept and the request stored, plus the D-09 driver and vehicle release and the D-18 price lock. The migration is a file only; it has not been applied or executed.**

## Performance

- **Duration:** about 8 min from the start record (after the context reading)
- **Started:** 2026-12-21T22:41:47Z
- **Completed:** 2026-12-21T22:49:31Z
- **Tasks:** 3 of 3
- **Files created:** 3

## Accomplishments

- `gnet_apply_update` keeps its 5-argument signature. It locks (advisory, `gnet_bookings`, `bookings`), judges `gnet_partner_refusal` on the stored pickup before any write, and answers `closed`, `unchanged`, `refused` or `updated` with every key `parseUpdateAnswer` reads.
- A refused request runs through the real writer in a rolled-back sub-transaction, so "was -> asked for" is exactly what would have been stored, and nothing of it is kept.
- An applied UPDATE records history, one event, the class release and the price decision in the same transaction.

## Task Commits

1. **Task 1 (tracer): snapshot, diff, applied path** - `1ab0add2` (test), `ccf5bab8` (security)
2. **Task 2: refusal, release, price decision** - `5fe6fa20` (test), `206c8bbf` (security)
3. **Task 3: rolled-back live smoke** - `cce9b66f` (test)

## Verification

| Check | Result |
|---|---|
| `npx vitest run` on migration-117, 116, 110 tests | 127/127 pass |
| All test files that read migrations (39) | 1352 tests pass; `booking-status-migration.test.ts` fails to load (pre-existing, in deferred-items.md) |
| `npx tsc --noEmit` | 25 errors, the baseline; none in the new test |
| `npx eslint --quiet tests/migration-117.test.ts` | clean |
| Task 3 grep verify and all smoke tokens | pass |
| Live smoke 99-04-smoke-117.sql | NOT RUN (plan 99-11) |

Tracer gate: the Task 1 verify was re-run after its commit (34/34) before Task 2 started. The `verify` skill steps for types, lint, tests and invariants were applied; i18n and browser do not apply (no message keys, no UI).

## Decisions Made

See `key-decisions` in the frontmatter. The refused event also records the current assignment and previous status, as the refused cancel of 116 does.

## Wave-1 hand-over notes

- **Lock order:** followed. Advisory lock, `gnet_bookings`, `bookings`; `driver_assignments` only after them.
- **Every answer key:** `updated` sends all ten keys of the parser, with null or false where empty; a text test and the smoke check it.
- **`reference_amount_eur`:** cleared whenever `price_job` is `reference`.
- **Migration 116:** not edited.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] The planned snapshot formats left stored columns out of the diff**
- **Found during:** Task 1
- **Issue:** The plan's `stops` text used the address, or the parts only when there was no address, without state or flight; `passenger_contacts` had no further phone numbers. A partner change in those columns would have been stored and answered `unchanged`, with no history row, against the plan's own rule.
- **Fix:** Each stop lists the address followed by all its parts; contacts append the other numbers of `phones`. A test compares the snapshot with the column lists of the 110 writer.
- **Files modified:** supabase/migrations/117_gnet_partner_update.sql, tests/migration-117.test.ts
- **Committed in:** `ccf5bab8`

**2. [Rule 1 - Bug] A flight number without an airline code would vanish from the address parts**
- **Found during:** Task 1
- **Issue:** The planned `airline_code || flight_number` is NULL when either side is NULL.
- **Fix:** `NULLIF(concat(airline_code, flight_number), '')`.
- **Committed in:** `ccf5bab8`

---

**Total deviations:** 2 auto-fixed (1 Rule 2, 1 Rule 1)
**Impact on plan:** Office history text for stops is longer than planned. No change to field names or the answer shape.

Smoke additions beyond the plan's list: tokens `release_unconfirmed`, `price_delivered_lock`, `moved_inside_hour`, and a ninth booking (`SMOKE-99-04-I`).

## Issues Encountered

- There is no local PostgreSQL or SQL parser, so neither 117 nor the smoke has been syntax-checked by a database. Both were reviewed by hand. The first execution is in plan 99-11; 117 is unapplied until then, so a fault found there can still be fixed in the file.
- The executor's generic worktree rule allows commits only on `agent-*` branches. The commits are on `docs/97-context`, as the orchestrator pinned, like plans 99-01 to 99-03.

## Known gaps

- A note whose context label changes while its text stays the same gets no history row (the snapshot holds note bodies, as planned).
- If the office edited `client_*` by hand on a partner booking, a partner UPDATE still overwrites it with the lead passenger (110 behaviour); that overwrite has no history row when the passenger list did not change.
- The price lock needs a delivered CONFIRMED row, as planned. A CONFIRMED still waiting to be sent does not lock, so an unlocked booking is re-priced as before.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **99-11:** apply 116, then 117, then run `99-01-smoke-116.sql` and `99-04-smoke-117.sql`; success is an error starting with `SMOKE_OK_116` / `SMOKE_OK_117`. Apply before the code deploy: until the deploy the old route answers 503 to a `refused` or `unchanged` answer and GNet retries.
- **99-09:** `release.pickup_date` / `pickup_time` are the values from before the change. Map `price_job` `reference` to `gnetPriceCheckKey`.

## Self-Check: PASSED

- FOUND: supabase/migrations/117_gnet_partner_update.sql, tests/migration-117.test.ts, 99-04-smoke-117.sql
- FOUND commits: 1ab0add2, ccf5bab8, 5fe6fa20, 206c8bbf, cce9b66f

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-21*
