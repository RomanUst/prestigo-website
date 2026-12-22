---
phase: 100-certification-tooling-evidence
plan: 43
subsystem: database
tags: [gap-closure, gnet, supabase, migration, security, smoke]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-30: the test-flag migration renumbered to 121, sorting after the live migration 120"
provides:
  - "section 8 of migration 121: admin_search_bookings built from the live 120 body plus the p_test filter"
  - "latestFunctionDefinition(name, later?) in tests/helpers/latest-migration.ts"
  - "tests/migration-redefinition-guard.test.ts: a later re-creation without this phase's additions fails"
  - "smoke token search_sort_time in 100-02-smoke-121.sql"
affects: [100-31, 100-32, 100-26, 100-27]

actuals:
  tokens: 3600
  tasks: 2
  commits: 3
plan_head_before: caf1a29745f1901708a5b40a0813a0842cbc222b
plan_head_after: 99d7d41899cc8989e8a877ebedf6d8a4ec82430d
commits: 3

tech-stack:
  added: []
  patterns:
    - "A migration that re-creates a function starts from its LATEST definition; the redefinition guard reads that definition with any dollar tag"

key-files:
  created:
    - tests/migration-redefinition-guard.test.ts
  modified:
    - supabase/migrations/121_gnet_test_flag.sql
    - tests/migration-121.test.ts
    - tests/helpers/latest-migration.ts
    - .planning/phases/100-certification-tooling-evidence/100-02-smoke-121.sql

key-decisions:
  - "The base of admin_search_bookings in migration 121 is the live 120 definition; a later migration must start from the 121 text"
  - "The redefinition guard also reads CREATE FUNCTION without OR REPLACE and fails on a body it cannot read"

patterns-established:
  - "Redefinition guard: one marker table per re-created function, checked against the last definition in file order"

requirements-completed: [CERT-01, CERT-02]

coverage:
  - id: D1
    description: "admin_search_bookings in migration 121 is the 120 body plus p_test and its filter; the pickup-time order stays at both ORDER BY sites"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/migration-121.test.ts#is the 120 body verbatim plus one clause, delimiter normalised"
        status: pass
      - kind: unit
        ref: "tests/migration-121.test.ts#keeps the pickup-time order of migration 120 where the page is cut and where it is returned"
        status: pass
    human_judgment: false
  - id: D2
    description: "A later migration that drops this phase's additions from one of the three re-created functions fails a test"
    requirement: "CERT-02"
    verification:
      - kind: unit
        ref: "npx vitest run tests/migration-redefinition-guard.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Smoke step search_sort_time proves the order on the real database after the apply"
    requirement: "CERT-01"
    verification: []
    human_judgment: true
    rationale: "The smoke has not run: no database here. It runs with the live apply (plan 100-26)."

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 43: Rebuild admin_search_bookings from the live 120 body Summary

**Section 8 of migration 121 now carries the live pickup-time order of migration 120 plus the test filter, with a guard that fails when a later migration re-creates one of this phase's functions from an older body (CR-01, body half).**

**Nothing was run against a database.** No SQL was executed anywhere. Migration 121 is still a file only.

## Performance

- **Duration:** about 4 min
- **Completed:** 2026-12-22T18:44:50Z
- **Tasks:** 2
- **Files:** 5

## Task Commits

1. **Task 1 (tracer), RED:** `4eff4226` (test) - helper export, guard test, migration-121 cases pointed at file 120. 3 cases failed on the 089-based body, 59 passed.
2. **Task 1, GREEN:** `49003572` (security) - section 8 rebuilt.
3. **Task 2:** `99d7d418` (test) - smoke step search_sort_time.

Tracer gate: verify is automated only and `human_verify_mode` is end-of-phase; it passed, so Task 2 followed without a checkpoint. The GREEN commit carries the `security(100-43):` prefix the plan asks for, not `feat`.

## Section 8 against the definition of file 120

Compared by script, from `CREATE OR REPLACE FUNCTION` to the closing tag (77 lines in 120, 82 in 121). The lines that differ:

| # | Line(s) in 120 | In 121 | Why |
|---|---|---|---|
| 1 | `p_hide_cancelled boolean DEFAULT false` | the same with a trailing comma, then `p_test text DEFAULT NULL` | the tenth argument |
| 2 | none | four lines after the hide-cancelled group: `AND (`, the `'hide'` condition, the `'only'` condition, `)` | the filter |
| 3 | `AS $function$` | `AS $$` | quoting tag only (the plan asks for the plain tag) |
| 4 | `$function$;` | `$$;` | the same tag, closing |

Nothing else differs: with the argument and the filter group removed and the tag restored, the text equals file 120 character for character. Lines 3 and 4 go beyond "only the argument and its filter"; the dollar tag only delimits the body and is not stored as part of the function.

Around the definition, as before this plan: the DROP of the nine-argument form, then REVOKE FROM PUBLIC, anon, authenticated and GRANT to service_role under the ten argument types. The section comment and two header sentences of 121 now name 120 as the base.

## New helper export

```ts
latestFunctionDefinition(
  name: string,
  later: ReadonlyArray<{ file: string; sql: string }> = [],
): { file: string; text: string }
```

`later` adds texts that sort after every migration file; the guard uses it to try itself on a migration that does not exist. `latestFunctionBody`, `latestCheckValues` and `latestStatusCheckValues` are unchanged (the diff of the helper only adds lines).

## Marker table of the guard

| Function | The last definition must hold |
|---|---|
| `admin_search_bookings` | `p_test text`; the `'hide'` and `'only'` comparisons on `b.is_test`; the four `pickup_time` CASE lines (asc and desc, plain and `paged.`) |
| `stats_trips` | `AND b.is_test = false` |
| `erasure_anonymise_person` | `UPDATE public.gnet_exchange_log`; `'exchange_log_scrubbed'` |

It also checks that 121 and 122 sort after 120. The synthetic "later migrations" are the real texts of 120, 084 and 115, the older bases.

## Verification

- The nine files that mention `admin_search_bookings` or the KPI cards: 288 tests passed.
- All 35 callers of the shared migration helper (without the baseline load failure): 1331 tests passed.
- `migration-115`, `116`, `117`, `121`, `122`, the guard and `admin-search-bookings-pickup-time-sort`: 324 tests passed.
- `migration-121` and the guard again after Task 2: 62 tests passed.
- `npx tsc --noEmit`: 25 errors (baseline). ESLint on the changed TypeScript files: clean.
- The `verify` skill before the SQL commit: PASS (no UI, no i18n in scope).
- Smoke: text checks of the plan pass; the smoke itself was not run.

## Decisions Made

- No application code changed. The list route still retries without `p_test` and the KPI cards still work against the live nine-argument function.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] The helper matches more forms than the plan named**
- **Found during:** Task 1
- **Issue:** matching only `CREATE OR REPLACE FUNCTION public.<name>(` would let a later `DROP` plus `CREATE FUNCTION` (or a lowercase or unqualified definition) pass the guard unseen; a body without a dollar tag could also borrow the next function's text.
- **Fix:** optional `OR REPLACE` and `public.`, case-insensitive; a definition whose body cannot be read throws. Two guard cases cover it.
- **Files modified:** tests/helpers/latest-migration.ts, tests/migration-redefinition-guard.test.ts
- **Committed in:** `4eff4226`

### Small additions

- The smoke step also checks a page of one row in each direction, so the ORDER BY that cuts the page is proven, not only the one that returns it. The step comments after it were renumbered (13 to 15).

**Total deviations:** 1 auto-fixed, 1 small addition. No scope change.

## Issues Encountered

None.

## Notes for later plans

- **100-26:** the smoke of 121 now answers 14 tokens (100-02-SUMMARY says 13); the new one is `search_sort_time`, after `search_filter`. Before the apply, compare the body of the live nine-argument function with file 120 and stop if it differs.
- **100-31, 100-32 (if they edit 121):** section 8 stays last; `tests/migration-121.test.ts` pins exactly four `pickup_time` lines in the file (comments not counted).

## Provisional owner choices

None. No new sentence on screen.

## User Setup Required

None - no external service configuration required.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The five changed files exist; commits 4eff4226, 49003572 and 99d7d418 exist.
