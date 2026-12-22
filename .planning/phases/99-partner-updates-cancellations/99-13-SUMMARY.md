---
phase: 99-partner-updates-cancellations
plan: 13
subsystem: database
tags: [gap-closure, gnet, supabase, migration, plpgsql, security, smoke]

requires:
  - phase: 99-partner-updates-cancellations
    provides: "plan 99-01: migration 116 (file only), its text test and rolled-back smoke"
provides:
  - "gnet_partner_mark_reviewed(uuid, uuid, uuid[]): Reviewed stamps only the listed events"
  - "gnet_partner_events.notified_at with the partial index gnet_partner_events_unnotified_idx"
  - "gnet_bookings.reference_calc_state and reference_job_key with named CHECKs"
  - "one event and one history row per repeated refused CANCEL (10 minutes, while unreviewed)"
  - "zone test by one AT TIME ZONE call, no catalogue view"
  - "smoke 116 with seven new tokens and reviewed_by_ids"
affects: [99-11, 99-14, 99-15, 99-16, 99-17]

actuals:
  tokens: 6596
  tasks: 3
  commits: 5
plan_head_before: 7f739b16e17ec599e7f59891eb3ec87aeb35ab03
plan_head_after: d5fa369e4728e0a9fce5d0053a9994f964f727df

tech-stack:
  added: []
  patterns:
    - "A definer function that acts on rows shown to a person takes their ids and still scopes by booking id"

key-files:
  created: []
  modified:
    - supabase/migrations/116_gnet_partner_changes.sql
    - tests/migration-116.test.ts
    - .planning/phases/99-partner-updates-cancellations/99-01-smoke-116.sql

key-decisions:
  - "Reviewed clears only the listed events (owner choice 7, recommended option, provisional)"
  - "A repeated refused CANCEL writes one event per 10 minutes while unreviewed (narrows owner choice 8, second half; provisional)"
  - "The zone is tested by one AT TIME ZONE call; it also accepts POSIX-style strings and zone abbreviations (declared, latent)"

patterns-established:
  - "Each new smoke token has its own step with a failing check and a result token"

requirements-completed: [CHG-01, CHG-02, CHG-03]

coverage:
  - id: D1
    description: "Reviewed stamps only the listed unreviewed events of the booking; service role only under the new signature"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-116.test.ts#116 gnet_partner_mark_reviewed: one press, one audited transaction (D-16)"
        status: pass
    human_judgment: true
    rationale: "Text contract only; the SQL has not run. Smoke token reviewed_by_ids proves it in plan 99-11."
  - id: D2
    description: "notified_at, its partial index, reference_calc_state and reference_job_key"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/migration-116.test.ts#116 additive columns (D-15, D-18)"
        status: pass
      - kind: unit
        ref: "tests/migration-116.test.ts#116 gnet_partner_events table"
        status: pass
    human_judgment: true
    rationale: "Text contract only; smoke tokens notified_default and reference_columns run in plan 99-11."
  - id: D3
    description: "A repeated refused CANCEL leaves one event and one history row and answers with the same keys"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/migration-116.test.ts#116 gnet_apply_cancel: one locked decision (CHG-02)"
        status: pass
    human_judgment: true
    rationale: "Text contract only; smoke tokens refused_repeat and refused_repeat_after_review run in plan 99-11. The 10-minute upper bound is proven by text alone."
  - id: D4
    description: "Zone test with one call, unknown or blank zone judged as Europe/Prague, letter case ignored"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/migration-116.test.ts#116 gnet_partner_refusal: the one threshold rule (D-01..D-04)"
        status: pass
    human_judgment: true
    rationale: "PostgreSQL zone behaviour is only proven by smoke tokens bogus_tz and zone_case in plan 99-11."
  - id: D5
    description: "Smoke 116 covers the new rules and the cases the review listed (assigned inside the hour, replay after our own cancel)"
    requirement: "CHG-03"
    verification: []
    human_judgment: true
    rationale: "The smoke cannot run here; no database and no SQL parser."

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 13: Migration 116 Gap Closure Summary

**Migration 116 (still a file only) now clears only the listed partner events on "Reviewed", records a repeated refused cancel once, checks the pickup zone with one call, and carries `notified_at`, `reference_calc_state` and `reference_job_key` for plans 99-14 to 99-17.**

Nothing was run against a database. The proof so far is the text test; the smoke runs in plan 99-11.

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-22T01:13:48Z
- **Completed:** 2026-12-22T01:17:47Z
- **Tasks:** 3
- **Files modified:** 3

## Accomplishments

- WR-05 / UWR-02: `gnet_partner_mark_reviewed` takes `p_event_ids uuid[]`; NULL or empty writes nothing; a foreign id does nothing because the booking id still scopes the write.
- CR-01 and UWR-05 / IN-02 schema: the three new nullable columns and the unsent-notice index.
- WR-06 (CANCEL half): a refusal of the same reason, unreviewed and younger than 10 minutes, is reused. The answer keys are unchanged, so `parseCancelAnswer` needs no change.
- IN-05: no read of `pg_timezone_names`.
- IN-06 (116 half): new smoke steps `refused_repeat`, `refused_repeat_after_review`, `assigned_near`, `replay_own_cancel`, `zone_case`, `notified_default`, `reference_columns`, and `reviewed` rebuilt as `reviewed_by_ids`.

## Task Commits

1. **Task 1 (tracer): Reviewed stamps only the listed events** - `517487ff` (test, RED: 6 failed), `c5e50efe` (security)
2. **Task 2: columns, zone test, repeated refused cancel** - `4f489d93` (test, RED: 9 failed), `98fbf260` (security)
3. **Task 3: smoke** - `d5fa369e` (test)

Tracer gate: the Task 1 verify was re-run and passed before Task 2.

## Verification

- `npx vitest run tests/migration-116.test.ts tests/migration-117.test.ts tests/gnet-partner-change.test.ts tests/admin-gnet-partner-review.test.ts`: 4 files, 256 tests passed.
- Task 3 token grep over the smoke: passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none from this plan. `npx eslint --quiet tests/migration-116.test.ts`: clean.

## Provisional owner choices

- **Choice 7, built (recommended option):** "Reviewed" clears only the listed events.
- **Choice 8, second half, narrowed by WR-06:** the recommended option was "keep". Built: one event per 10 minutes while nobody pressed Reviewed. To go back, remove the reuse block of `gnet_apply_cancel` before the apply.
- **Choice 8, first half, and choice 4, kept:** an unreadable pickup on a confirmed or assigned booking is still refused as `too_close`.

## Decisions Made

- The section comment of `gnet_partner_refusal` declares that zone abbreviations (for example CEST) are accepted too, next to the POSIX-style strings the plan named. The resolver emits IANA names only.
- The `reviewed_by_ids` smoke step also passes a NULL array next to the empty one, so the live run proves both halves of that rule.

## Deviations from Plan

None - plan executed as written. The two small additions are under "Decisions Made".

## Issues Encountered

- One Task 2 assertion failed after the first SQL edit because an inline SQL comment stayed in the comment-stripped text (the loader removes whole comment lines only). The comment was moved to its own line.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **Do not apply 116 before plan 99-17 is in.** `app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts` still calls the function with two arguments, and `tests/admin-gnet-partner-review.test.ts` still pins that call. Plan 99-17 changes both. Nothing is live today, so there is no current effect.
- `notified_at`, `reference_calc_state` and `reference_job_key` have no writer yet: plans 99-14, 99-15 and 99-16 add them.
- Plan 99-11 is unchanged; its grants list already names the three-argument signature.

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-22*

## Self-Check: PASSED

The three changed files, this summary and the five task commits were found.
