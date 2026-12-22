---
phase: 100-certification-tooling-evidence
plan: 02
subsystem: database
tags: [gnet, supabase, migration, security, test-flag, stats, smoke]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-01: migration 118 sections 1-6 and tests/migration-118.test.ts"
provides:
  - "Migration 118 sections 7 and 8 (file only, not applied): stats_trips without test reservations, admin_search_bookings with p_test"
  - "100-02-smoke-118.sql: rolled-back smoke of the whole of migration 118, not run yet"
affects: [100-17, 100-26]

actuals:
  tokens: 8100
  tasks: 3
  commits: 5
  commits_note: "task commits only; the SUMMARY/state commit comes after"

plan_head_before: 0ca16346796dcb0498eab4a07230e0b7987106cc
plan_head_after: f06e329dab34b3ddd49c0ab97b1b69b8fee0550e
commits: 5

tech-stack:
  added: []
  patterns:
    - "A live SQL function is re-created by copying its body by script from the defining file and pinned as 'source verbatim plus one clause'"

key-files:
  created:
    - .planning/phases/100-certification-tooling-evidence/100-02-smoke-118.sql
  modified:
    - supabase/migrations/118_gnet_test_flag.sql
    - tests/migration-118.test.ts

key-decisions:
  - "p_test is two AND-ed IS DISTINCT FROM comparisons: 'hide' and 'only' filter, NULL and any other word filter nothing"
  - "The smoke gives one reservation a real driver before its sender is switched on again, so the preview's personal-data check reads a non-empty list"

patterns-established:
  - "admin_search_bookings is now written with $$, so latestFunctionBody reads it"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "stats_trips is the 084 definition plus b.is_test = false, so the three statistics sub-tabs leave test reservations out"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/migration-118.test.ts (118 stats_trips); tests/booking-status-parity.test.ts"
        status: pass
    human_judgment: true
    rationale: "Text test only: the SQL has never been executed. Behaviour is proven by smoke step stats_excludes at the live apply (100-26)."
  - id: D2
    description: "admin_search_bookings takes p_test; totals and pages follow the filter; callers naming eight or nine arguments still resolve"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/migration-118.test.ts (118 admin_search_bookings)"
        status: pass
    human_judgment: true
    rationale: "Same as D1; proven by smoke step search_filter at the live apply."
  - id: D3
    description: "Rolled-back smoke of migration 118, one token per rule, ending in SMOKE_OK_118"
    requirement: CERT-01
    verification:
      - kind: other
        ref: "token and no-transaction-statement check of the plan's Task 3 verify, on 100-02-smoke-118.sql"
        status: pass
    human_judgment: true
    rationale: "The file was only checked as text; it runs for the first time in plan 100-26."

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 02: Statistics and admin list filter, smoke of 118 Summary

**Migration 118 now re-creates `stats_trips` without test reservations and `admin_search_bookings` with a `p_test` filter, and a rolled-back smoke covers the whole file.**

Nothing was run against a database. There is no database or SQL parser here; the proof so far is the text test and a text check of the smoke. Migration 118 is a file only and is not applied anywhere.

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T05:20Z
- **Completed:** 2026-12-22T05:25Z
- **Tasks:** 3
- **Files:** 1 created, 2 modified

## Task Commits

1. **Task 1 (tracer): stats_trips** - `0c284deb` (test), `8aa43014` (security)
2. **Task 2: admin_search_bookings with p_test** - `d189ddbd` (test), `3e789170` (security)
3. **Task 3: rolled-back smoke of 118** - `f06e329d` (security)

Tracer gate: the automated verify of Task 1 was re-run after its commit and passed (59 tests), then Tasks 2 and 3 were built.

Both function bodies were copied by script from migrations 084 and 089, not retyped.

## Smoke tokens

In order: `stamp_off_partner`, `switch_marks_existing`, `hold_default`, `stamp_at_intake`, `switch_off_keeps`, `service_record_refused`, `preview_counts`, `calendar_queued` (or `calendar_queued_skipped`), `assign_guard_both_ways`, `stats_excludes`, `search_filter`, `triggers_present`, `grants`.

Success is an error whose message starts with `SMOKE_OK_118` and lists all 13.

**Sanity only:** `triggers_present` (without the triggers, `stamp_at_intake` and `assign_guard_both_ways` fail first), and the `test_changed_at IS NOT NULL` part of `switch_marks_existing` (one `now()`).

**Not proven by the smoke:** the two-session race of a reservation arriving during a switch. The row locks are pinned by the text test.

## Functions of migration 118, for the grants check of plan 100-26

| Signature | anon / authenticated | service_role |
|---|---|---|
| `public.gnet_stamp_test_booking()` | no | not granted by the file (trigger function) |
| `public.gnet_partner_test_preview(uuid)` | no | yes |
| `public.gnet_partner_set_test(uuid, boolean, uuid)` | no | yes |
| `public.driver_assignments_test_rule()` | no | not granted by the file (trigger function) |
| `public.stats_trips()` | no | yes |
| `public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean, text)` | no | yes |

The nine-argument form of `admin_search_bookings` must no longer exist after the apply.

## Decisions Made

See `key-decisions` in the frontmatter. The smoke also checks more than the plan lists: a change of `driver_id` to the other kind of driver is refused, the nine-argument form is gone, and a word other than `hide` or `only` filters nothing.

## Provisional owner choices

Built as the plan says; the owner has not confirmed them.

- **D-06:** test reservations are left out of all revenue statistics.
- **D-13:** the admin list keeps test reservations visible unless the office picks "hide" or "only".

## Deviations from Plan

None - plan executed as written.

## Notes for later plans

- **100-17:** send `p_test` only for `hide` and `only`. The dispatch route names eight arguments and needs no change.
- **100-26:** apply 116, 117, 118 in that order, each file as one transaction, then run the smoke verbatim. If the list answers "function not found" right after the apply, the PostgREST schema cache has not reloaded yet (research assumption A10, not verified).
- **100-26:** the smoke locks the service partner record until it ends, so a real reservation without an account number waits for that moment. If `calendar_queued` fails on a count, another session moved the queue: run the smoke again.

## Issues Encountered

- The `/verify` gate was run once after the SQL commits and before the closing commit, not before each commit. Result: PASS (types: 25 baseline errors, none new; lint clean; 4 test files, 82 tests; no price or secret added; i18n and browser not applicable).
- `tests/admin-search-bookings-hide-cancelled.test.ts` and `tests/admin-search-bookings-email.test.ts` stay green but read files 089 and 071, not the live definition. `tests/migration-118.test.ts` asserts both clauses and the search path again.

## Verification

- `npx vitest run tests/migration-118.test.ts tests/booking-status-parity.test.ts tests/admin-search-bookings-hide-cancelled.test.ts tests/admin-search-bookings-email.test.ts`: 4 files, 82 tests passed.
- `tests/admin-bookings`, `admin-bookings-dispatch`, `phase91-e2e`, `stats-migration`, `stats-customers-b2b-migration`, `migration-116`, `migration-117`, `migration-119`: 8 files, 454 tests passed.
- `npx eslint --quiet tests/migration-118.test.ts`: clean. `npx tsc --noEmit`: 25 errors, the baseline.
- The smoke file: every token has a failing check and a result line; no transaction statement of its own.

## Threats

T-100-06 to T-100-09 are mitigated as planned at the text level; `has_function_privilege` is still to be checked live (100-26). No new surface outside the threat model, and no stubs.

## Next Phase Readiness

Migration 118 is complete as a file: six functions, two triggers, four columns. It waits for the live apply of plan 100-26.

## Self-Check: PASSED

The smoke file, the migration and the test exist, and the five task commits are in the repository.
