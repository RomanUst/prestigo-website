---
phase: 98-chauffeur-vehicle-closing-charges
plan: 02
subsystem: database
tags: [supabase, migration, gnet, ledger, security-definer, postgres, closing-charges]

requires:
  - phase: 97-reliable-status-delivery
    provides: live migrations 111 and 112 (gnet_status_pushes ledger, gnet_push_plan / claim / record, gnet_close_trip)
provides:
  - gnet_close_versions (one row per CLOSE sent, deny-all RLS)
  - gnet_close_lines_total (internal SQL recompute of every charge line and the total)
  - gnet_close_trip_lines (first close with lines, version 1)
  - gnet_close_correct (corrected CLOSE inside 30 days, version n+1, legacy snapshot)
  - gnet_push_claim and gnet_push_manual_resend re-created with the CLOSE-correction carve-out
affects: [98-04, 98-05, 98-08, 98-12, 98-17]

actuals:
  tokens: 17000
  tasks: 3
  commits: 2
plan_head_before: 776e92a99c2fa1f7dc8c3090304b071a78c435aa
plan_head_after: ebc5f3573e233dd6bff06a997d515f657c0fd908

tech-stack:
  added: []
  patterns:
    - "Re-created ledger functions are pinned by a derivation test: the 114 body must equal the 112/111 body after a fixed list of anchored text swaps"
    - "A correction after the exchange is closed is its own ledger row (kind update, code CLOSE) inserted by its own RPC, never through gnet_push_plan"
    - "Internal definer helper revoked from service_role too (lesson from 98-01)"

key-files:
  created:
    - supabase/migrations/114_gnet_close_lines_correction.sql
    - tests/migration-114.test.ts
    - .planning/phases/98-chauffeur-vehicle-closing-charges/98-02-smoke-114.sql
  modified:
    - tests/migration-111.test.ts
    - tests/migration-112.test.ts

key-decisions:
  - "gnet_close_lines_total validates the lines before gnet_close_correct writes anything, so a refused correction never leaves a legacy snapshot behind"
  - "A correction supersedes only unsent correction rows (pending, failed, exhausted, refused); a row being sent is left to finish, the newer version goes out behind it"
  - "The 30-day window is closed_at + 30 days inclusive (now() > closed_at + 30 days is window_over); manual re-send applies the same bound"
  - "gnet_close_lines_total catches data_exception and answers NULL, so malformed JSON numbers refuse as bad_lines instead of raising"

requirements-completed: [STAT-06]

coverage:
  - id: D1
    description: "Migration 114 text contract: versions table, SQL recompute, first close with lines, correction with 30-day window, claim and manual re-send carve-out"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/migration-114.test.ts (42 cases)"
        status: pass
      - kind: unit
        ref: "tests/migration-111.test.ts and tests/migration-112.test.ts (the Phase 97 ledger contracts stay green)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Behaviour of the recompute, the close, the correction, the window edges and the carve-out on the live database"
    requirement: STAT-06
    verification: []
    human_judgment: true
    rationale: "The text tests pin the SQL only; the rolled-back smoke 98-02-smoke-114.sql has not been run yet (needs the Supabase MCP and the live apply, plan 98-17)"

duration: 12min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 02: Close lines and corrected CLOSE migration Summary

**Migration 114: CLOSE with charge lines recomputed in SQL (the browser never supplies an amount), every close kept as a version, a 30-day corrected CLOSE as its own update/CLOSE ledger row, and a narrow carve-out in the claim and the manual re-send so that exactly that one kind of message passes an exchange closed by CLOSE.**

## Performance

- **Duration:** about 12 min
- **Completed:** 2026-12-19
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files created:** 3, modified: 2

## Accomplishments

- `gnet_close_versions`: version >= 1, base and total in (0, 100000], `lines` a jsonb array, `UNIQUE (booking_id, version)` (`gnet_close_versions_booking_version_key`), FK to bookings (cascade) and to the ledger row (SET NULL), four deny-all policies, anon and authenticated revoked.
- `gnet_close_lines_total(numeric, jsonb)`: recomputes `charged_minutes = greatest(0, minutes - free_minutes)`, `blocks = ceil(charged / 15.0)`, `amount_eur = round(blocks * rate_eur, 2)` in numeric; refuses unknown kinds, a pickup with a position, a stop without a position or outside 1..20, duplicate positions, a second pickup, minutes outside 0..480, a stop with free minutes, pickup free minutes over 240, any stored value that differs from the recomputation, a negative rate, more than 21 lines, and a total outside (0, 100000]. Returns `round(base, 2) + sum(amount)` or NULL. Callable by nobody (revoked from service_role too).
- `gnet_close_trip_lines(uuid, numeric, jsonb, text)`: the gates of `gnet_close_trip` in order (not_gnet, exchange_closed, bad_lines, not_completed, already_closing), plans CLOSE through `gnet_push_plan` with extras `{version: 1, total_eur}`, stores version 1 linked to that ledger row, sets `closed_total_eur`, never assigns `agreed_amount_eur`.
- `gnet_close_correct(uuid, numeric, jsonb, text)`: refused unless `exchange_closed_code = 'CLOSE'` (not_closed) and `now() <= exchange_closed_at + 30 days` (window_over); supersedes unsent correction rows, writes a `legacy` version-1 snapshot for a trip closed by the Phase 97 flow, inserts version n+1 and one `update`/`CLOSE`/`pending` ledger row with extras `{version, total_eur}`, moves `closed_total_eur`, enqueues the `gnet.push` watchdog with the same key builder as `gnet_push_plan`. It never calls `gnet_push_plan`.
- `gnet_push_claim` (112 body plus carve-out): on an exchange closed with CLOSE only open `update`/`CLOSE` rows are handed out; with none it answers `exchange_closed`; any other closed exchange still answers `exchange_closed`.
- `gnet_push_manual_resend` (111 body plus carve-out): on an exchange closed with CLOSE inside 30 days only `update`/`CLOSE` rows are reset and counted; any other closed exchange, or a CLOSE-closed one past 30 days, answers `closed`.
- `gnet_push_record` and `gnet_push_plan` are untouched: 112 closes the exchange only for kind `status`, so a delivered correction never moves `exchange_closed_at` or `exchange_closed_code`. `gnet_close_trip(uuid, numeric)` stays for a mixed deploy window.
- `98-02-smoke-114.sql`: rolled-back smoke ending in `SMOKE_OK_114`, one token per rule (block boundary 15/16 minutes, pickup at exactly its free minutes, numeric precision, bad_lines, not_closed, deliver, correct_v2, carve_out, resend_carve_out, supersede_unsent, stays_closed, window_over, window_exact, window_edge, resend_closed, narrow, legacy, grants_locked).

## Task Commits

1. **Tasks 1 and 2: versions, recompute, first close, correction, claim and manual re-send carve-out** - `90107478` (security)
2. **Task 3: rolled-back live smoke** - `ebc5f357` (test)

## Tracer gate

After Task 1 the tracer verify (`npx vitest run tests/migration-114.test.ts tests/migration-111.test.ts tests/migration-112.test.ts`) was re-run end to end (auto path, no human check in the tracer verify): green after the deviation below, expansion continued.

## Deviations from Plan

**1. [Rule 3 - Blocking] The "latest definition" pins in the 111 and 112 tests had to follow the re-created claim**
- **Found during:** Task 1
- **Issue:** `tests/migration-111.test.ts` ("the latest definition of each core function is 111's or its 112 replacement") and `tests/migration-112.test.ts` ("is the latest definition of the three core functions") assert that `latestFunctionBody('gnet_push_claim')` equals the 112 body. Re-creating the claim in 114 (which the plan requires) makes that assertion false by construction, so the plan's own acceptance criterion "all three test files pass" could not hold. Migration files 111/112 were not touched.
- **Fix:** For `gnet_push_claim` only, both tests now compare against the 114 body (with a comment pointing at `tests/migration-114.test.ts`, which pins the 114 claim as the 112 body plus four anchored swaps). The other two functions stay pinned to 112.
- **Files modified:** `tests/migration-111.test.ts`, `tests/migration-112.test.ts`
- **Commit:** `90107478`

**2. [Rule 2 - Security] gnet_close_lines_total also revoked from service_role**
- **Found during:** Task 1 (orchestrator note from plan 98-01)
- **Issue:** The plan says "REVOKE only" for the internal helper, but Supabase default privileges grant service_role EXECUTE on every new public function.
- **Fix:** Added `REVOKE EXECUTE ... FROM service_role` for the helper; the two definer callers run as the owner. Test and smoke pin it.
- **Files modified:** `supabase/migrations/114_gnet_close_lines_correction.sql`, `tests/migration-114.test.ts`
- **Commit:** `90107478`

**3. [Process] Tasks 1 and 2 landed in one commit**
- Task 2 only adds `gnet_push_manual_resend` to the file Task 1 creates, and the 111/112 test pins had to change in the same commit. They were written together and committed together, so there is no separate Task 2 commit. The migration was written before the test file was run red (the test file was authored first in content, run once after).

**Total deviations:** 2 auto-fixed (1 blocking test pin, 1 grant hardening), 1 process note. **Impact:** none on the plan's contracts; the migration files 111 and 112 are unchanged.

## Issues Encountered

None.

## PENDING for the orchestrator (ORCHESTRATOR_MCP_REQUIRED)

- Live apply of `supabase/migrations/114_gnet_close_lines_correction.sql` and the rolled-back run of `98-02-smoke-114.sql` (plan 98-17, after 113). Expected result: an error whose message starts with `SMOKE_OK_114`. The smoke could not be run here (no Supabase MCP), so its steps are written but unexecuted.
- Pre-check before applying: `SELECT to_regclass('public.gnet_close_versions');` should be NULL, and `SELECT proname FROM pg_proc WHERE proname IN ('gnet_close_trip_lines','gnet_close_correct','gnet_close_lines_total');` should be empty.
- Downstream plans (98-04, 98-05, 98-08, 98-12) must know: the gnet.push engine and its TypeScript ledger double must treat `exchange_closed` from the claim as before, but a CLOSE-closed exchange can now hand out an `update`/`CLOSE` row, and a delivered correction must not be treated as ending the exchange again (`closed: false` in the record answer).

## Known Stubs

None.

## Threat Flags

None. T-98-04 (lines and total that disagree), T-98-05 (a message other than a CLOSE correction leaving a closed exchange, or a correction after 30 days) and T-98-06 (re-created functions regaining PUBLIC EXECUTE) are the ones registered in the plan's threat model and are mitigated as planned; no new endpoint or trust boundary was introduced.

## Self-Check: PASSED

- supabase/migrations/114_gnet_close_lines_correction.sql, tests/migration-114.test.ts and 98-02-smoke-114.sql exist.
- Commits 90107478 and ebc5f357 exist on docs/97-context.
- `npx vitest run tests/migration-114.test.ts tests/migration-111.test.ts tests/migration-112.test.ts`: 147 passed. `npx eslint --quiet` on the three test files: clean. `tsc --noEmit` filtered on migration-111/112/114: no errors.
- Acceptance greps: `agreed_amount_eur =` outside comments 0; `CREATE OR REPLACE FUNCTION public.gnet_push_record(` outside comments 0; `git diff` shows no change to migrations 111 and 112; smoke file contains SMOKE_OK_114, SMOKE_FAIL_114, carve_out, supersede_unsent, stays_closed, window_edge, narrow, legacy and ends with `END $$;`.
