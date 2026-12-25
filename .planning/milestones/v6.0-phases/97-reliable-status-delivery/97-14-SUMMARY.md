---
phase: 97-reliable-status-delivery
plan: 14
subsystem: database
tags: [gnet, supabase, migration, security, gap-closure]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: migration 112 part 1 (97-13): plan, claim and record rules for a row being sent
provides:
  - gnet_push_claim returns lease_until in its row object and refuses a NULL or non-positive lease (WR-03, IN-05)
  - gnet_push_record(uuid, text, text, integer, integer, timestamptz) fenced by p_lease_until, result key stale; the five-argument overload is dropped
  - engine passes the claim token through as the untouched string and fails closed on a claim without one
  - GNET_STATUS_PUSH_MAX_MS (102000 ms), GNET_PUSH_LEASE_SECONDS 150, Upstash timeouts (3 s)
  - fence, lease, overload and grant steps in 97-13-smoke-112.sql
affects: [97-15]

requirements-completed: []

plan_head_before: 6d59bfaa30752ed5e72606ab3648ab8a248f7908
plan_head_after: 1ea9ef9f09beb2f5b7d104fa2c82b6b82faa4b03

actuals:
  tokens: 45000
  tasks: 3
  commits: 5

key-files:
  created: []
  modified:
    - supabase/migrations/112_gnet_push_review_fixes.sql
    - lib/gnet-push.ts
    - lib/gnet-token.ts
    - lib/gnet-client.ts
    - lib/gnet-push-state.ts
    - tests/helpers/gnet-ledger-double.ts
    - tests/migration-112.test.ts
    - tests/gnet-push-engine.test.ts
    - tests/gnet-push.test.ts
    - tests/gnet-token.test.ts
    - tests/gnet-push-state.test.ts
    - tests/gnet-client.test.ts
    - .planning/phases/97-reliable-status-delivery/97-13-smoke-112.sql

key-decisions:
  - "The fence token is the lease_until string exactly as Postgres wrote it (microseconds kept); the engine never parses it into a Date, and a direct ledger.record without a token sends no p_lease_until key so the database default NULL applies"
  - "The engine is fail-closed: a claimed row without a non-empty string lease_until is neither sent nor recorded; the drain logs '[gnet-push] claim without lease_until' and stops with reason 'error' (error 'claim_without_lease'); the NULL-token path of gnet_push_record exists only for direct SQL such as the 111 smoke"
  - "A stale record is logged ('[gnet-push] stale record ignored') and the drain claims again; no alert and no result is taken from a send whose claim was replaced"
  - "GNET_PUSH_LEASE_SECONDS is 150 over a computed worst case of 102000 ms (3 POSTs, 3 token fetches with Upstash writes, 1 cache read) plus a 30 s margin pinned by a test"
  - "The 111 file is untouched (hash ef8c793b6508b2c8c99d4dd6e3dca87f23c1f217); 112 is still unapplied, so the 5-arg DROP and the 6-arg CREATE sit in 112 itself"

duration: 30min
completed: 2026-12-18
---

# Phase 97 Plan 14: Lease fence for gnet_push_record (WR-03) Summary

A record now has to present the lease the claim handed out: a sender whose lease ran out and whose row was claimed again can no longer overwrite the new claimer's result, and the lease (150 s) is longer than the now-bounded worst-case send.

## Tasks

1. **Task 1 (tracer), the fence** - RED `dbf85989` (7 engine cases: late record of an expired lease is ignored, token checks, IN-05 lease validation, claim without lease_until is never sent), GREEN `da968aec`: migration 112 claim (`v_lease`, `'lease_until', v_lease`, RAISE on NULL/non-positive lease), record (`DROP FUNCTION IF EXISTS` of the 5-arg form, `p_lease_until timestamptz DEFAULT NULL`, early return with `stale` true when not sending, token mismatch, or token NULL with an expired lease, `stale` false on every other return, REVOKE/GRANT on the 6-arg signature only); `lib/gnet-push.ts` (`GnetLedgerRow.lease_until`, record `leaseUntil` and `stale`, fail-closed drain, stale log line); ledger double; three updated 97-13 text cases in `tests/migration-112.test.ts` plus new cases.
2. **Task 2, lease and timeouts** - RED `731dccc6`, GREEN `cf4667ce`: `AbortSignal.timeout(GNET_UPSTASH_TIMEOUT_MS)` on `upstashGet` and `upstashSet`, exported `GNET_TOKEN_TIMEOUT_MS` and `GNET_UPSTASH_TIMEOUT_MS`, `GNET_STATUS_PUSH_MAX_MS` in `lib/gnet-client.ts`, `GNET_PUSH_LEASE_SECONDS = 150` with a test that pins `lease * 1000 >= worst case + 30000`, pairing note on `GNET_PUSH_WATCHDOG_SECONDS`.
3. **Task 3, RPC seam and smoke** - `1ea9ef9f`: `tests/gnet-push.test.ts` pins `p_lease_until` with the exact microsecond string `2026-12-18T12:00:45.123456+00:00` (direct record and through a drain), and the smoke gets a fifth booking SMOKE-112-E with the tokens claim_returns_lease, stale_record_ignored, fenced_record_applied, unfenced_in_lease, unfenced_after_lease_ignored, bad_lease_refused, old_overload_dropped, grants_locked before `SMOKE_OK_112`.

## Verification

- `npx vitest run tests/gnet-*.test.ts tests/migration-111.test.ts tests/migration-112.test.ts tests/admin-gnet-*.test.ts tests/outbox*.test.ts tests/lead-sync*.test.ts tests/admin-assignment.test.ts tests/booking-status-service.test.ts`: 39 files, 1238 tests, all pass.
- `npx tsc --noEmit`: 25 errors, all in `tests/`, same as the baseline; none outside `tests/`.
- `npx eslint --quiet` on the changed lib files, the double and the new tests: clean. `tests/gnet-client.test.ts` carries one pre-existing `@ts-expect-error` description error at line 284 (not from this plan, left alone).
- `git hash-object supabase/migrations/111_gnet_status_pushes.sql` = `ef8c793b6508b2c8c99d4dd6e3dca87f23c1f217`.
- The SQL of 112 and the smoke have NOT been run against a database (no Supabase MCP in the executor); they are covered by text tests only. Plan 97-15 applies 112 and runs both smokes.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `tests/gnet-client.test.ts` mocks `@/lib/gnet-token` without the new constants**
- **Found during:** Task 2
- **Issue:** `lib/gnet-client.ts` now imports `GNET_TOKEN_TIMEOUT_MS` and `GNET_UPSTASH_TIMEOUT_MS` at module level for `GNET_STATUS_PUSH_MAX_MS`; the factory mock of that test file did not define them, so the suite failed to load.
- **Fix:** added both constants (same values) to the mock factory. It is the only test that mocks `@/lib/gnet-token`.
- **Files modified:** tests/gnet-client.test.ts
- **Commit:** cf4667ce

**2. [Rule 1 - Consequence of the new result key] two existing assertions listed the exact result object of `record`**
- **Found during:** Task 1
- **Issue:** `tests/gnet-push.test.ts` (RPC wiring) and one WR-01 case in `tests/gnet-push-engine.test.ts` use `toEqual` on the record result, which now always carries `stale`.
- **Fix:** added `stale: false` to both expectations; nothing else in those cases changed.
- **Files modified:** tests/gnet-push.test.ts, tests/gnet-push-engine.test.ts
- **Commit:** da968aec

**3. Header comment of 112**: the file's opening comment said the signatures were kept; it now states the drop and re-create of `gnet_push_record` and lists WR-03 and IN-05 (comment only).

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None. T-97-43 to T-97-46 are mitigated as planned (fence, drop plus REVOKE/GRANT on the six-argument signature, Upstash timeouts and the lease bound, token passed as an untouched string); the live proof of T-97-43/44 is the smoke in plan 97-15.

## Left for the orchestrator (plan 97-15)

ORCHESTRATOR_MCP_REQUIRED: apply `supabase/migrations/112_gnet_push_review_fixes.sql`, then run `97-13-smoke-112.sql` (expects `SMOKE_OK_112` with all tokens, including the eight new ones) and `97-01-smoke-111.sql` (its five-argument record calls resolve to the six-argument function through the DEFAULT while the lease runs; it expects the smoke's own tokens). Check live that exactly one `gnet_push_record` exists (six arguments) and that anon and authenticated cannot execute the three functions.

## Self-Check: PASSED

- `supabase/migrations/112_gnet_push_review_fixes.sql`, `lib/gnet-push.ts`, `lib/gnet-token.ts`, `lib/gnet-client.ts`, `lib/gnet-push-state.ts`, `tests/helpers/gnet-ledger-double.ts`, `97-13-smoke-112.sql`: present.
- Commits `dbf85989`, `da968aec`, `731dccc6`, `cf4667ce`, `1ea9ef9f`: present in `git log`.
