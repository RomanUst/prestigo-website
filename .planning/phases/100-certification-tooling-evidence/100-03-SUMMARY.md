---
phase: 100-certification-tooling-evidence
plan: 03
subsystem: database
tags: [gnet, supabase, migration, security, erasure, exchange-log, gdpr]

requires:
  - phase: 95-reliable-intake-partner-mapping
    provides: "public.gnet_exchange_log (migration 107, live, empty, deny-all)"
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: "public.erasure_anonymise_person as defined in migration 115"
provides:
  - "Migration 119 sections 1-2 (schema file only, not applied)"
  - "Constraints gnet_exchange_log_request_body_size_check and gnet_exchange_log_response_body_size_check (131072 bytes)"
  - "Index gnet_exchange_log_created_idx (created_at DESC, id DESC)"
  - "erasure_anonymise_person(uuid) re-created: blanks exchange-log rows and returns exchange_log_scrubbed"
  - "AnonymiseCounts.exchange_log_scrubbed in lib/erasure-store.ts"
affects: [100-04, 100-05, 100-06, 100-26]

actuals:
  tokens: 8000
  tasks: 3
  commits: 6
  commits_note: "task commits only; the SUMMARY and state commits come after"

plan_head_before: a90daae161b2a5852d433dca78e32e269129cf64
plan_head_after: 36b2a40af5905f38a635ccca5b0be5323024a5f2
commits: 6

tech-stack:
  added: []
  patterns:
    - "A live function is re-created by copying its file text programmatically and inserting the new pieces; a text test removes the pieces and compares with the old definition"

key-files:
  created:
    - supabase/migrations/119_gnet_purge_exchange_log.sql
    - tests/migration-119.test.ts
  modified:
    - tests/migration-115.test.ts
    - lib/erasure-store.ts
    - tests/erasure.test.ts

key-decisions:
  - "Erasure keeps the exchange-log rows and sets only request_body, response_body and message to NULL (D-23, D-24)"
  - "The erasure body of 119 was copied from file 115 by script, not retyped"

patterns-established:
  - "A new erasure counter is additive: the TypeScript side reads a missing key as 0, so code and migration can ship in either order"

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "The exchange log refuses a body over 131072 bytes and can be listed by time"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/migration-119.test.ts (119 gnet_exchange_log: size caps and time index)"
        status: pass
    human_judgment: true
    rationale: "Text test only: the SQL has never been executed. Behaviour is proven by the rolled-back smoke of plan 100-05 at the live apply (100-26)."
  - id: D2
    description: "GDPR erasure blanks the bodies and message of an erased booking's exchange rows, by booking id and by transaction id"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/migration-119.test.ts (119 erasure_anonymise_person reaches the exchange log)"
        status: pass
    human_judgment: true
    rationale: "Text test only. plpgsql binds names when a statement first runs, so only a run of the statement proves it; the smoke of plan 100-05 runs the same text on throwaway rows."
  - id: D3
    description: "The erasure report counts the blanked exchange rows; a database without migration 119 reads as 0"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/erasure.test.ts#anonymisePerson reports the blanked exchange-log rows (migration 119)"
        status: pass
      - kind: unit
        ref: "tests/erasure.test.ts#anonymisePerson reads the 115 answer, without exchange_log_scrubbed, as 0 and no error"
        status: pass
    human_judgment: false

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 03: Exchange log caps and erasure Summary

**Migration 119 (first part) caps the GNet exchange log at 131072 bytes per body, indexes it by time, and makes GDPR erasure blank an erased booking's log rows, with the count reported by the TypeScript side.**

Nothing was run against a database. Migration 119 is a file only; every SQL claim here rests on text tests.

## Performance

- **Duration:** 4 min
- **Started:** 2026-12-22T04:56:49Z
- **Completed:** 2026-12-22T05:00:00Z
- **Tasks:** 3
- **Files modified:** 5

## Accomplishments

- Two named size CHECKs on `public.gnet_exchange_log`, each added through a guarded `DO` block, and the index for the log tab. The deny-all policies of migration 107 are not touched.
- `public.erasure_anonymise_person(uuid)` re-created as the 115 definition plus exactly three insertions:
  1. the counter `n_xlog integer := 0;`
  2. one `UPDATE public.gnet_exchange_log` (by booking id and by the booking's transaction id) with its `GET DIAGNOSTICS`, directly after the statement that empties `gnet_bookings.raw_payload`
  3. the returned key `'exchange_log_scrubbed', n_xlog`
- `REVOKE` from PUBLIC, anon, authenticated and `GRANT` to service_role restated.
- The counter key was added in `lib/erasure-store.ts` (type `AnonymiseCounts` and `COUNT_KEYS`) and in the typed literal of `tests/erasure.test.ts`. A search for `gnet_payloads_scrubbed` under `app`, `lib` and `components` hits only `lib/erasure-store.ts`, so nothing else changed.

## Task Commits

1. **Task 1 (tracer): size caps and time index** - `65095c38` (test), `436fcc34` (security)
2. **Task 2: erasure reaches the exchange log** - `69bc97fb` (test), `d6b4d06e` (security)
3. **Task 3: the new counter in TypeScript** - `3f987b9a` (test), `36b2a40a` (security)

The tracer gate was passed by re-running its automated verify after the commit (39 tests green) before the expansion tasks.

## Verification

- `npx vitest run` on migration-119, migration-115, migration-109, erasure, erasure-migration, admin-erasure and gnet-data-model-migration: 7 files, 226 tests passed.
- `npx tsc --noEmit`: 25 errors before and after, none in the touched files.
- `npx eslint --quiet` on the changed TypeScript files: clean.

## Files Created/Modified

- `supabase/migrations/119_gnet_purge_exchange_log.sql` - header, section 1 (CHECKs, index), section 2 (erasure)
- `tests/migration-119.test.ts` - text contract of 119
- `tests/migration-115.test.ts` - pins the 115 definition itself and names 119 as the one that supersedes it
- `lib/erasure-store.ts` - `exchange_log_scrubbed`
- `tests/erasure.test.ts` - two counter cases and the typed literal

## Decisions Made

None beyond the plan.

## Provisional owner choices

No new choice was made. The plan builds on two that are already on the owner's list: D-23 (log rows are kept as long as the booking exists, no cleanup by age) and A-04 (rows without a booking are stored without passenger values; the writer of plan 100-06 does that, erasure cannot reach such rows).

## Deviations from Plan

None - plan executed exactly as written.

The executor's generic worktree rule allows commits only on `agent-*` branches; the shared brief pins this sequential run to `docs/97-context`, so the commits are on that branch, as in plan 100-01.

## Issues Encountered

None.

## Notes for later plans

- **100-04 and 100-05 (same file, same test):** `tests/migration-119.test.ts` pins the exact list of created functions (`['erasure_anonymise_person']`) and forbids any `DROP` statement and any `CREATE POLICY` in the file. Extend the list when adding functions. The header test reads the first comment block, so keep the header contiguous when adding items to "What this file adds".
- **100-26:** apply order stays 116, 117, 118, 119, then the code. The log writers must not deploy before 119, otherwise rows could be written that erasure does not reach.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for plan 100-04 (purge functions in the same file).

CERT-02 is not ticked in `REQUIREMENTS.md`: later plans of this phase declare it too, so this plan delivers only its database and erasure part.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

All five files exist and all six task commits are in the branch log.

## Follow-up fix (orchestrator full-suite run)

The full suite showed 4 failures in `tests/erasure-payment-pii.test.ts`, `tests/migration-089.test.ts` and `tests/migration-091.test.ts`: the key `exchange_log_scrubbed` had been inserted inside the first `v_counts := jsonb_build_object(...)` statement, so the older bodies were no longer contained statement by statement. Commit `170e64ce` restores that statement and appends the key with its own `v_counts := v_counts || jsonb_build_object(...)` after the quote counters, as 089 and 091 did. This replaces insertion 3 as described above; the returned JSON is unchanged in content. `tests/migration-119.test.ts` pins the new form (one case added). The 21 test files that mention erasure code pass (644 tests); `tsc` stays at 25 errors. The plan's own verification list had left out these three files. Still nothing run against a database.
