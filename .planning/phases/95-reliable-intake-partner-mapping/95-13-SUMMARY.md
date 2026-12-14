---
phase: 95-reliable-intake-partner-mapping
plan: 13
subsystem: gnet-integration
tags: [gnet, webhook, quote, update, cancel, security, latency]
requires:
  - phase: 95-12
    provides: "lib/gnet-intake.ts (lookupReplay, runIntake), lib/gnet-vehicle-types.ts, the NEW path of the route"
  - phase: 95-08
    provides: "lib/gnet-geo.ts (bounded Google client), the gnet.price job and its u<epoch> re-price key"
  - phase: 95-01
    provides: "gnet_find_booking (migration 105, applied live)"
provides:
  - "Farm In QUOTE answers inside a time budget of max(400 ms, 2200 ms minus time spent) or refuses with 'Price not available right now'"
  - "Farm In UPDATE never calls Google or the pricing config; an un-priced booking is re-priced by the gnet.price job"
  - "lib/gnet-intake.ts: findBookingForCancel, a wrapper over rpc gnet_find_booking (waits on the intake advisory lock)"
  - "scripts/gnet-farmin-latency-check.sh: owner-run post-deploy latency check"
affects: []
actuals:
  tokens: 8040
  tasks: 3
  commits: 5
plan_head_before: 8a24bff04bae74b657105440fd5e50ba8c72e951
plan_head_after: d432d8d08ed21453c209763ad3fbf78872506e91
tech-stack:
  added: []
  patterns:
    - "time budget derived from the request start, passed to the shared Google client as AbortSignal.timeout(ms)"
    - "background re-price: enqueue gnet.price:{id}:u{epoch} then dispatchAfterResponse with the same key, only when enqueue succeeded"
    - "owner scripts take secrets with read -rs and give them to curl as a config on stdin"
key-files:
  created:
    - scripts/gnet-farmin-latency-check.sh
    - tests/gnet-farmin-latency-script.test.ts
  modified:
    - app/api/gnet/farmin/route.ts
    - lib/gnet-intake.ts
    - lib/gnet-push.ts
    - tests/gnet-farmin.test.ts
  deleted:
    - lib/gnet-vehicle-map.ts
    - tests/gnet-vehicle-map.test.ts
key-decisions:
  - "QUOTE loads the pricing config first, then calls Google with whatever remains of the 2.2 s window (never less than 0.4 s); a non-positive or non-finite price is refused too, so no empty, zero or guessed price is ever answered"
  - "UPDATE writes the snapshot even when the booking has an agreed price, but only an un-agreed booking gets price_calc_state 'pending' and a job; the job is dispatched only when its enqueue returned true, so a failed enqueue never leaves the row marked pending without a job"
  - "The latency probe is a POST with vehicle type ZZZ_UNMAPPED_PROBE: the route refuses it after read-only lookups and before any write, so the owner can run it against production without creating a booking"
requirements-completed: [RECV-01, MAP-01]
status: complete
coverage:
  - id: D1
    description: "QUOTE waits for Google only within its budget; timeout, error status or missing distance answer 200 success:false 'Price not available right now'; the airport fee applies for AIRPORT in any casing; no database write"
    requirement: RECV-02
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin quote budget (RECV-02, D-17)"
        status: pass
    human_judgment: false
  - id: D2
    description: "UPDATE makes no Google or pricing call, writes no amount or distance, refreshes raw_payload and the vehicle/timezone snapshot, and re-prices an un-agreed booking in the background; an agreed price keeps both price and amounts"
    requirement: RECV-02
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin update (RECV-02, D-15)"
        status: pass
    human_judgment: false
  - id: D3
    description: "CANCEL finds its booking through gnet_find_booking, which waits on the NEW's advisory lock, so a CANCEL racing a committing NEW no longer answers 'No matching reservation'; a failing lookup is 'Internal error (cancel)'"
    requirement: RECV-01
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin cancel through the intake lock (RECV-01, Pitfall 7)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The constant vehicle map is gone: nothing in app/, lib/, components/, tests/ or scripts/ imports it; its 12 rows stay as the fixture of tests/gnet-vehicle-types.test.ts"
    requirement: MAP-01
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#vehicle: the route no longer imports the constant map"
        status: pass
    human_judgment: false
  - id: D5
    description: "Latency script: hidden prompts, credentials only on curl's stdin config, unmapped-type probe, fails at 3 s or more; also exercised against a local mock server (pass, wrong credentials, http refusal)"
    requirement: RECV-02
    verification:
      - kind: unit
        ref: "tests/gnet-farmin-latency-script.test.ts"
        status: pass
    human_judgment: false
  - id: D6
    description: "Real answer time of the first requests after the production deploy, and the GNet robot grades FI-1, FI-2, FI-3, FI-6, FI-26, FI-27, FI-30"
    requirement: RECV-02
    verification: []
    human_judgment: true
    rationale: "Needs the deployed webhook and the GNet robot; the script is unit-tested only and was NOT run against any live host"
---

# Phase 95 Plan 13: QUOTE budget, background UPDATE, locked CANCEL Summary

**Every Farm In action now answers without an unbounded external wait: QUOTE inside a fixed 2.2 s window or an honest refusal, UPDATE with no Google at all, CANCEL through the intake lock, plus an owner script to time the first requests after a deploy.**

## Performance

- **Tasks:** 3 (1 tracer, 2 auto); Tasks 1 and 2 with a separate failing-test commit each
- **Files:** 8 (2 created, 4 modified, 2 deleted)
- **Commits:** 5 task commits (2 `test`, 3 `security`)

## Accomplishments

- **QUOTE under a budget (D-17, T-95-41).** `t0` is the first statement of POST. QUOTE loads the pricing config, then calls `googleRoutesDistanceKm` from `lib/gnet-geo.ts` with `AbortSignal.timeout(max(400, 2200 - spent))`. A timeout, an error status or a missing distance gives `200 { success:false, message:'Price not available right now' }`; a pricing-config failure keeps `Pricing config unavailable`. The airport fee now uses `isAirportLocation`, so GNet's upper-case `AIRPORT` pays it (the old `=== 'airport'` compare did not). An hourly QUOTE makes no Google call.
- **UPDATE without Google (RECV-02, D-15, T-95-43).** The flat booking fields change as sent, with no `amount_eur`, `amount_czk` or `distance_km`. `gnet_bookings` gets the refreshed `raw_payload` and the snapshot (requested type, mapped class, exact flag, `pickup_tz`, `pickup_tz_source`). Without an agreed price the route enqueues `gnet.price:{id}:u{epoch}`, sets `price_calc_state` `pending` and schedules the dispatch after the reply. With an agreed price nothing is queued and `price_calc_state` is untouched. A cancelled or finished booking is still refused; no stored booking still falls through to the NEW intake.
- **CANCEL through the lock (RECV-01, T-95-42).** `findBookingForCancel` in `lib/gnet-intake.ts` calls `gnet_find_booking`, which takes the same advisory lock as `gnet_intake_new`. The cancel write, the completed/no_show refusal and the reply shape are unchanged (allowlisted system writer, no echo to GNet).
- **Constant map retired (D-06).** `lib/gnet-vehicle-map.ts` and its test are deleted after a repo-wide grep showed only comments left; the comment in `lib/gnet-push.ts` now points at the `gnet_vehicle_types` table.
- **Latency script (T-95-44, T-95-45).** `scripts/gnet-farmin-latency-check.sh` prompts with `read -rs`, hands credentials to curl as a config on stdin, sends one GET and three POSTs with `ZZZ_UNMAPPED_PROBE` (refused before any write, fresh random transaction id each), refuses a non-https remote URL, and exits 1 when any call is 3 s or more or wrong.

## Task Commits

1. Task 1 RED: `b839a486` test(95-13) failing tests for QUOTE under a time budget
2. Task 1 GREEN (tracer): `448d7d19` security(95-13) QUOTE answers inside a time budget or refuses honestly
3. Task 2 RED: `94d34bd9` test(95-13) failing tests for UPDATE without Google and CANCEL through the intake lock
4. Task 2 GREEN: `3c748cc0` security(95-13) UPDATE re-prices in the background, CANCEL looks up through the intake lock
5. Task 3: `d432d8d0` security(95-13) retire the constant vehicle map and add the post-deploy latency check

Tracer gate (`end-of-phase`, automated-only verify): the Task 1 verify was re-run and passed before expansion.

## Verification

- `npx vitest run tests/gnet-farmin.test.ts tests/status-writers-gate.test.ts`: 111 passed.
- All `tests/gnet-*.test.ts` plus `status-writers-gate` and `outbox`: 17 files, 404 passed. `gnet-farmin-latency-script`, `gnet-vehicle-types`, `gnet-push`: 35 passed.
- Full suite: 13 failed, 17786 passed, in 9 files. Known pre-existing: BookingsTable (2), booking-status-migration (load), email-policy-block (3), webhooks-stripe-payments (3), quote-builder (2, timeouts). Also failing in the full run but passing alone (load timeouts): seo-volume-pages, sitemap, tour-sitemap. One real failure not in the known list: `tests/infra-vps-isolation-guard.test.ts` (see Deferred Issues).
- `npx tsc --noEmit`: 25 errors, all in `tests/` (worktree baseline); none in any non-test file.
- `npx eslint --quiet` on every `.ts`/`.tsx` file Phase 95 changed (30 files): clean.
- Negative greps: no `routes.googleapis.com`, `function googleRoutesDistanceKm` or `PRG_LAT` in the route; no import of the deleted map anywhere. `bash -n` on the script passes.
- The script was exercised only against a local mock server on 127.0.0.1 (correct credentials with a quote and a backslash in them: pass; wrong credentials: exit 1; plain http to a remote host: refused). It was not run against rideprestigo.com or GNet.

## Deviations from Plan

### Auto-fixed Issues

None needed.

### Plan interpretations

**1. Interim UPDATE in Task 1.** Removing the route's own Google helpers in Task 1 left the old UPDATE branch without a pricing function, so it used `quoteTrip` (and wrote no `distance_km`) until Task 2 replaced it. No behaviour ships from that interim state.

**2. `maybeSingle()` for the UPDATE lookup.** The stored gnet row is now read with `maybeSingle()` (the transaction id is unique) instead of `single()`.

**3. Existing cancel tests re-pointed.** The three existing cancellation tests now mock `rpc('gnet_find_booking')` instead of a table select, as the plan required.

**4. Enqueue failure on UPDATE.** If `enqueueOutboxEvent` returns false the row is not marked `pending` and nothing is dispatched; the UPDATE still succeeds (a refused UPDATE would make GNet retry).

**5. `/verify` skill not invoked.** Its checks (tsc, eslint, tests, price and secret scans) were run directly as listed above; nothing under `app/` or `components/` contains a hard-coded price.

## Deferred Issues

- **`tests/infra-vps-isolation-guard.test.ts` fails on the real tree:** `lib/gnet-price-deliver.ts: imports lib/lead-sync.ts`. This comes from plan 95-08 (the gnet.price handler), not from this plan, which does not touch either file. It needs an allowlist entry or a restructure; logged in `deferred-items.md`.
- **RECV-03 assumption (carried from 95-12):** a pickup outside Prague with only free text falls back to Europe/Prague; check `raw_payload->'locations'->'pickup'` of the gnettest bookings before the robot re-run.

## Owner-run and post-deploy steps still pending

1. Orchestrator: re-run the idempotent backfill statements at the end of migration 104 once after the deploy, then `select count(*) from gnet_bookings where partner_id is null` must be 0.
2. Owner: `bash scripts/gnet-farmin-latency-check.sh` in the Terminal panel right after the production deploy; all four calls under 3 s.
3. Owner: start the GNet Integration Robot; FI-1, FI-2, FI-3, FI-6, FI-26, FI-27 and FI-30 are expected to pass (FI-8 is graded in Phase 102).

## Requirements

- **Marked complete:** RECV-01 (exactly-once NEW, CANCEL after a lost reply reaches its booking) and MAP-01 (admin-managed map, snapshot on the booking, unmapped type refused, constant map gone): both fully delivered by the phase's code.
- **Left pending:** RECV-02 (its text promises the 3 s answer "including the first request after a deploy", which only the owner-run check and the robot can confirm), RECV-03 and MAP-02 (not declared by this plan; RECV-03 also carries the open assumption above).

## Known Stubs

None.

## Threat Flags

None. QUOTE, UPDATE and CANCEL changes are covered by T-95-41 to T-95-45 in the plan's threat model.

## Self-Check: PASSED

- Files exist: `scripts/gnet-farmin-latency-check.sh` (executable), `tests/gnet-farmin-latency-script.test.ts`, `lib/gnet-intake.ts` (exports `findBookingForCancel`, contains `rpc('gnet_find_booking'`), `app/api/gnet/farmin/route.ts` (contains `Price not available right now`, `AbortSignal.timeout(`, `gnetPriceKey(`).
- Deleted: `lib/gnet-vehicle-map.ts`, `tests/gnet-vehicle-map.test.ts`.
- Commits exist: `b839a486`, `448d7d19`, `94d34bd9`, `3c748cc0`, `d432d8d0`.
