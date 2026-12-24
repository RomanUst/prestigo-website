---
phase: 100-certification-tooling-evidence
plan: 32
subsystem: database
tags: [gap-closure, gnet, supabase, migration, security, purge, smoke]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-30: the purge migration renumbered to 122; plan 100-43: the helper latestFunctionDefinition"
provides:
  - "a guard over every migration numbered 116 or higher: a new booking reference the purge does not know fails a test"
  - "sender_off_count in the answer of gnet_test_purge_scan and gnet_test_purge_list"
  - "size checks of gnet_exchange_log that cannot abort migration 122"
  - "smoke steps purge_two_senders and purge_reference_stops; the last data step locks driver_assignments"
affects: [100-33, 100-26, 100-27, 101]

actuals:
  tokens: 5300
  tasks: 3
  commits: 6
plan_head_before: 855534001ae0be535869c98083d45ebc856428c1
plan_head_after: 53e1fd404d3018c7df0b1e7f4d683d36a87a1bc9
commits: 6

tech-stack:
  added: []
  patterns:
    - "A schema allow-list is checked against the migrations directory, not against named files, and against the last definition of the function"

key-files:
  created: []
  modified:
    - supabase/migrations/122_gnet_purge_exchange_log.sql
    - tests/migration-122.test.ts
    - .planning/phases/100-certification-tooling-evidence/100-05-smoke-122.sql

key-decisions:
  - "The guard reads the lists from the last definition of gnet_test_purge_scan, so a migration written after the apply can extend them"
  - "The guard also requires that the last scan or delete reads every table it finds: being listed is not enough"
  - "sender_off_count is 0 in the blocked answer of the catalogue checks and means not counted there"

patterns-established:
  - "BOOKING_ID_COLUMNS_AFTER_APPLY in tests/migration-122.test.ts takes the columns of migrations written after the apply"

requirements-completed: [CERT-01, CERT-02]

coverage:
  - id: D1
    description: "A migration from 116 on that adds a booking reference the purge does not know fails a test"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "npx vitest run tests/migration-122.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The scan and the listing count the test reservations of a sender that is not a test sender now"
    requirement: "CERT-02"
    verification:
      - kind: unit
        ref: "tests/migration-122.test.ts#counts, in one statement, the test GNet bookings with a row of a sender that is not a test sender now"
        status: pass
    human_judgment: true
    rationale: "The SQL has not run: no database here. The smoke step purge_two_senders proves it at the apply (plan 100-26)."
  - id: D3
    description: "One oversized exchange row cannot abort migration 122, and new oversized rows are refused"
    requirement: "CERT-02"
    verification:
      - kind: unit
        ref: "tests/migration-122.test.ts#validates gnet_exchange_log_request_body_size_check in a block of its own, so one oversized row cannot abort the file (IN-07)"
        status: pass
    human_judgment: true
    rationale: "Plan 100-26 reads convalidated for both constraints after the apply."
  - id: D4
    description: "The smoke runs the two-sender rule and the reference block, and no longer locks bookings"
    requirement: "CERT-01"
    verification:
      - kind: other
        ref: "text checks of plan 100-32 Task 3 over 100-05-smoke-122.sql (tokens, order, no transaction statement)"
        status: pass
    human_judgment: true
    rationale: "The smoke has not run. It runs on production at the apply, inside one transaction that is rolled back."

duration: 7min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 32: Purge guard over later migrations, sender-off count and two more smoke steps Summary

**A test now reads every migration from 116 on and fails on a booking reference the purge does not know; the purge listing counts test reservations of switched-off senders; the smoke runs the two-sender rule and the reference block without locking `bookings` (WR-01, WR-03, IN-01, IN-04, IN-07).**

**Nothing was run against a database.** No SQL was executed anywhere, the smoke has not run, and no delete was run on any real booking. Migration 122 is still a file only.

## Performance

- **Duration:** about 7 min
- **Started:** 2026-12-22T18:54:11Z
- **Completed:** 2026-12-22T19:01:10Z
- **Tasks:** 3
- **Files:** 3

## Task Commits

1. **Task 1 (tracer), RED:** `9ba9ddbb` (test) - detector cases and allow-list cases, stub detector, 6 cases failed.
2. **Task 1, GREEN:** `5f0aa0da` (security) - detector, and three lines in the comment above the scan.
3. **Task 2, RED:** `3b80294e` (test) - 8 cases failed.
4. **Task 2, GREEN:** `5a62aa41` (security) - counter and size checks. The `verify` skill before it: PASS.
5. **Task 3:** `52f3c1fd` (test) - smoke.
6. **After Task 3:** `53e1fd40` (test) - treatment case (deviation 1).

Tracer gate: verify is automated only and `human_verify_mode` is end-of-phase; it passed, so Task 2 followed without a checkpoint.

## New answer key (for plans 100-26 and 100-33)

`gnet_test_purge_scan()` and `gnet_test_purge_list()` now answer `sender_off_count` (integer):

- the number of bookings with `is_test = true` and `booking_source = 'gnet'` that have a `gnet_bookings` row whose sender is not a test sender now;
- those bookings are in none of the three lists;
- in the blocked answer of the three catalogue checks (`unknown_dependent`, `unknown_booking_column`, `unknown_delete_trigger`) it is `0` and means "not counted";
- the delete does not read it. Signatures and grants are unchanged.

## Smoke tokens added

The smoke of 122 now answers 22 tokens (20 before). New, between `purge_unknown_column` and `purge_only_smoke_rows_again`:

- `purge_two_senders` - a second GNet row of the held sender keeps T2 as evidence; with a row of the real sender T2 is in no list and `sender_off_count` is at least 1; without the row T2 is removable again.
- `purge_reference_stops` - `linked_booking_id` pointing at the real reservation blocks the listing and the delete.

The helper table of `purge_unknown_dependent` now references `driver_assignments(id)`. The later step comments are renumbered (13 to 22).

## Declared limits

- `too_many` (more than 500 removable bookings) is proven by the text test only; the smoke header says so.
- The detector reads `CREATE TABLE` and `ALTER TABLE ... ADD` (column, or `FOREIGN KEY` constraint), also inside a `DO` block, and nothing else: not `RENAME`, not `CREATE TABLE ... AS`, `LIKE`, `INHERITS` or `PARTITION OF`, not a name built at run time, not a table made outside the migrations.
- Migrations numbered below 116 are not read.
- The treatment case only looks for `FROM public.<table>` in the last scan or delete. It cannot judge whether the condition or the removal is the right one. For a new column on `bookings` itself it is always satisfied.
- The text tests compare SQL text. The behaviour of the new counter and of the two size-check blocks is proven only at the apply.

## Verification

- `tests/migration-122`, `gnet-test-purge-script`, `migration-121`, `migration-115`, `migration-redefinition-guard`: 5 files, 294 tests passed (before the last commit); `tests/migration-122` after it: 113 passed.
- `tests/migration-122`, `gnet-test-purge-script`, `migration-redefinition-guard`, `migration-115`, `gnet-data-model-migration`: 253 passed after Task 2.
- The other files that mention the purge functions, the log table or the erasure function, plus `migration-121`: 15 files, 696 tests passed.
- `npx tsc --noEmit`: 25 errors (baseline). ESLint on the test file: clean.
- Smoke text checks of Task 3: pass. `IF` and `END IF` counts match, brackets balance.

## Decisions Made

See `key-decisions`. No application code changed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] A listed table without a treatment would have passed after the apply**
- **Found during:** close-out, against the first must-have of the plan
- **Issue:** while 122 is a file, the older parity cases force a treatment for every listed table. A migration written after the apply only had to add its table to the lists of a re-created scan.
- **Fix:** one more guard case: the last scan or delete must read every table the detector finds.
- **Files modified:** tests/migration-122.test.ts
- **Committed in:** `53e1fd40`

### Small additions

- The detector also reads `ADD <name>` without the word `COLUMN`, which PostgreSQL accepts.
- The existing case "runs all three, in order, before the first read of any row" now checks up to the last refusal, because the counter is read between the refusals and the candidate query.

**Total deviations:** 1 auto-fixed, 2 small additions. No scope change.

## Issues Encountered

None.

## Notes for later plans

- **100-26:** read `convalidated` for `gnet_exchange_log_request_body_size_check` and `gnet_exchange_log_response_body_size_check` after the apply; both should be true. The smoke now answers 22 tokens. `bookings.linked_booking_id` exists only on production (no migration here creates it); the new step writes it, so a constraint this repo does not show would end the smoke with a plain error, and nothing would be changed.
- **100-33:** print `sender_off_count` when it is above 0.
- **101 (and any later phase):** a new table that references a booking fails `tests/migration-122.test.ts`. Add it to the scan lists and give it a treatment; after the apply, in a new migration, and add its column to `BOOKING_ID_COLUMNS_AFTER_APPLY`.

## Provisional owner choices

- Test reservations of a switched-off sender are counted, not listed (disposition of IN-04). To reverse: add a fourth list to the scan.
- The count also takes a test reservation whose GNet row has no sender at all.
- No new sentence on screen.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for plan 100-33.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The three changed files and this summary exist; commits 9ba9ddbb, 5f0aa0da, 3b80294e, 5a62aa41, 52f3c1fd and 53e1fd40 exist.
