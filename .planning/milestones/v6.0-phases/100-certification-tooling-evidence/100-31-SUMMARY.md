---
phase: 100-certification-tooling-evidence
plan: 31
subsystem: database
tags: [gap-closure, gnet, supabase, migration, security, test-flag, smoke]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-30 (the file is 121) and plan 100-43 (section 8 and the smoke step search_sort_time, both untouched here)"
provides:
  - "public.gnet_partner_restore_real(uuid, uuid): the one way back for a sender marked test by mistake"
  - "gnet_partner_set_test: ordered booking lock, source gnet only, test_total in the ON answer"
  - "gnet_partner_test_preview: source gnet only, plus reservations_to_restore and with_test_driver_count"
  - "smoke 121 with five new tokens (19 in all)"
affects: [100-37, 100-40, 100-26, 100-27]

actuals:
  tokens: 6700
  tasks: 3
  commits: 5
plan_head_before: eefc81cd214597056f6b728f7c3b124730b2d6f6
plan_head_after: f5c097e09436bb70f47f864104830aa0c54277ba
commits: 5

tech-stack:
  added: []
  patterns:
    - "A candidate rule used by a lock, a count and an UPDATE is written with identical text, so the text test can compare the uses"

key-files:
  created: []
  modified:
    - supabase/migrations/121_gnet_test_flag.sql
    - tests/migration-121.test.ts
    - .planning/phases/100-certification-tooling-evidence/100-02-smoke-121.sql

key-decisions:
  - "A sender marked test by mistake is repaired by gnet_partner_restore_real: sender off first, whole call refused while a test driver is assigned (provisional owner choice)"
  - "The switch ON locks its bookings in id order and marks booking_source gnet only; a repeat answers marked 0 with the true test_total"

patterns-established: []

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "Restore function with its refusals, candidate rule, lock order, calendar re-sync, trace and grants"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/migration-121.test.ts#121 gnet_partner_restore_real: the way back for a sender marked test by mistake (WR-02)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Switch ON locks in id order, marks only GNet bookings and answers test_total"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/migration-121.test.ts#121 gnet_partner_set_test: the sender switch (D-03, D-07)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Preview counts only GNet bookings and answers what a restore would un-mark and what would block it"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/migration-121.test.ts#121 gnet_partner_test_preview: what the confirm step shows (D-03)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Smoke proves the restore and the truthful repeat on the real database"
    requirement: "CERT-01"
    verification: []
    human_judgment: true
    rationale: "The smoke has not run: there is no database here. It runs with the live apply (plan 100-26)."

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 31: A way back for a sender marked test by mistake Summary

**Migration 121 now has `gnet_partner_restore_real`, which gives a wrongly flagged sender its reservations back as real ones and refuses in every doubtful case; the switch locks in id order, marks only GNet bookings and answers the true total (WR-02, IN-05, SQL half of SIN-09).**

**Nothing was run against a database.** No SQL was executed anywhere. Migration 121 is still a file only; the text test and the smoke are the only proof until plan 100-26 runs.

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T18:47:20Z
- **Completed:** 2026-12-22T18:52:00Z
- **Tasks:** 3
- **Files modified:** 3

## Accomplishments

- The restore is one call per sender. D-03 stays the default (switching off un-marks nothing) and D-05 stays (no control for a single booking).
- Exactly one statement of the file sets `bookings.is_test` to false, inside the restore. `admin_search_bookings` is still the last function of the file; section 8 was not touched.
- The preview tells the screen, before anyone clicks, how many reservations a restore would give back and how many of them would block it.

## Task Commits

1. **Task 1 (tracer), RED:** `61d3149d` (test) - 12 new cases failed, 49 passed.
2. **Task 1, GREEN:** `8cdcbfa3` (security) - restore function, header, smoke step `restore_refused_while_on`, grants step.
3. **Task 2, RED:** `07e6211f` (test) - 7 cases failed, 59 passed.
4. **Task 2, GREEN:** `b194d4bd` (security) - switch and preview.
5. **Task 3:** `f5c097e0` (test) - smoke steps.

Tracer gate: verify is automated only and `human_verify_mode` is end-of-phase; it passed, so Task 2 followed without a checkpoint.

## Contract for plans 100-26, 100-37 and 100-40

All three are SECURITY DEFINER, empty search_path, REVOKEd from PUBLIC, anon, authenticated and GRANTed to service_role.

**`public.gnet_partner_restore_real(uuid, uuid)`** - arguments `p_partner_id uuid, p_actor uuid` (new)

| Answer | When |
|---|---|
| `{status: 'invalid', restored: 0}` | `p_actor` is NULL (before any read) |
| `{status: 'not_found', restored: 0}` | unknown partner id |
| `{status: 'service_record', restored: 0}` | the row without an account number |
| `{status: 'still_test', restored: 0}` | the sender is still on: switch it off first |
| `{status: 'test_driver_assigned', restored: 0, with_test_driver: n}` | n candidates have a current assignment to a test driver |
| `{status: 'restored', restored: n}` | done; a second call answers 0 |

**`public.gnet_partner_set_test(uuid, boolean, uuid)`** - same signature, one new key

- `{status: 'on', marked, test_total}` - `test_total` is the number of test reservations of the sender after the call
- `{status: 'off', marked: 0}`
- `{status: 'service_record' | 'not_found' | 'invalid', marked: 0}`

**`public.gnet_partner_test_preview(uuid)`** - same signature, two new keys

- `{status: 'ok', is_service_record, is_test, reservations_total, reservations_to_mark, with_real_driver_count, with_real_driver, reservations_to_restore, with_test_driver_count}` or `{status: 'not_found'}`

For 100-37 and 100-40: `partnerTestPreviewSchema` in `lib/gnet-admin-schemas.ts` drops unknown keys, so `reservations_to_restore` and `with_test_driver_count` must be added there before the screen can read them. The same applies to `test_total` wherever the route reads the switch answer.

**Candidate rule** (identical text in the restore's lock, count and UPDATE and in both new preview counts): a booking with `is_test = true`, `booking_source = 'gnet'`, a `gnet_bookings` row of this partner, and no `gnet_bookings` row of another partner that is a test sender.

**Smoke (100-26):** `100-02-smoke-121.sql` now answers 19 tokens (14 after plan 100-43). New: `switch_repeat_truthful`, `restore_refused_while_on`, `restore_service_record`, `restore_test_driver_blocks`, `restore_marks_real`. The grants step now covers seven functions, five of them for service_role.

## Decisions Made

- The new section is numbered 5b, so the existing section numbers (which comments, tests and earlier summaries name) keep their meaning.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The preview's "with a real driver" list also counts GNet bookings only**
- **Found during:** Task 2
- **Issue:** the task text named "both existing counts" (total and to mark). Without the same condition on the list, the preview could name a booking of another source that the switch will not mark, and `with_real_driver_count` would contradict the plan's own truth "the preview counts only bookings of source gnet".
- **Fix:** `b.booking_source = 'gnet'` on the list query too; its shape and 200-entry limit are unchanged.
- **Files modified:** supabase/migrations/121_gnet_test_flag.sql, tests/migration-121.test.ts
- **Committed in:** `07e6211f`, `b194d4bd`

### Small additions (smoke)

- `restore_test_driver_blocks` also checks the preview before the restore (4 to restore, 1 with a test driver), so the later "0 after" check cannot pass on a count that is always 0.
- `restore_service_record` also compares the partner row before and after.
- The header says the rule that leaves out a reservation another test sender holds is pinned by the text test only, next to the two gaps the plan asked to name.

**Total deviations:** 1 auto-fixed, 3 small smoke additions. No scope change.

## Verification

- `npx vitest run` over `migration-121`, `migration-122`, `migration-redefinition-guard`, `admin-gnet-partner-test`, `admin-gnet-partners-page`, `booking-status-parity`, `gnet-test-purge-script`, `gnet-test-flag`, `admin-fleet-deactivate`: 9 files, 424 tests passed.
- `npx tsc --noEmit`: 25 errors (baseline). ESLint on the test file: clean.
- The `verify` skill before the first SQL commit: PASS (no UI, no i18n in scope).
- Smoke: the text checks of the plan pass; the smoke itself was not run.

## Issues Encountered

The shell (bash 3.2) refused the inline project-root guard of the brief. The same guard, unchanged in what it checks (plus a branch check), was run from a script in the session scratchpad before the first write and before every commit.

## Provisional owner choices

- **The restore exists** (recommended option). To reverse: remove section 5b, its test cases and the four restore smoke steps before the apply.
- **It is refused as a whole** while any candidate has a test driver assigned; no reservation is skipped one by one.
- **The trace is overwritten:** after a restore, `test_changed_at` and `test_changed_by` name the restore, not the earlier switch.
- No new sentence on screen.

## Declared limits

- **No database guard for a true test sender that was switched off.** The test-driver refusal protects only reservations that have a current test-driver assignment. Today's reservations have none, and neither has a robot reservation that is new, cancelled or released. A restore then turns them into real ones. Nothing is deleted and the evidence hold is untouched; switching the sender on again marks them all TEST again. The guard is the typed confirmation on screen (plan 100-40) and the owner's page, which says not to restore `gnettest` (plan 100-27).
- A restored reservation keeps its event in the optional test calendar (`GOOGLE_CALENDAR_TEST_ID`) until it is removed by hand.
- The source filter of the switch, the calendar call of the restore and the "another test sender" exclusion are pinned by the text test only.
- An assignment of a test driver inserted while the restore runs can commit on a reservation that becomes real in the same moment (the assign route inserts directly and its BEFORE trigger reads the flag before the foreign-key lock waits).

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for plans 100-37 (route) and 100-40 (screen), which make the restore reachable. Until migration 121 is applied, a call to the new function answers "function not found", so the route must treat that as a failure that changed nothing.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The three changed files and this summary exist; commits 61d3149d, 8cdcbfa3, 07e6211f, b194d4bd and f5c097e0 exist.
