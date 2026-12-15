---
phase: 95-reliable-intake-partner-mapping
plan: 12
subsystem: gnet-integration
tags: [gnet, webhook, farm-in, idempotency, security, vehicle-mapping, timezone]
requires:
  - phase: 95-01
    provides: "gnet_intake_new RPC, gnet_partners, gnet_vehicle_types (migrations 104, 105)"
  - phase: 95-03
    provides: "resolvePickupTimezone and isPickupInPast (lib/gnet-pickup-timezone.ts)"
  - phase: 95-08
    provides: "gnetPriceKey and the gnet.price outbox job that prices a booking after the reply"
provides:
  - "lib/gnet-intake.ts: lookupReplay, runIntake (one gnet_intake_new call, never throws), intakeSuccess, IntakeInput"
  - "lib/gnet-vehicle-types.ts: lookupGnetVehicleType, reads gnet_vehicle_types on every request (no cache)"
  - "lib/email.ts: sendGnetNewPartnerAlert (plain text, fixed subject, never throws)"
  - "Farm In NEW path: auth, zod, replay + vehicle lookups in parallel, past check at the pickup's own clock, one RPC, reply without Google"
affects: [95-13]
actuals:
  tokens: 22665
  tasks: 3
  commits: 6
plan_head_before: cbea55e8ffb3c559142e94a344bac17e681c6b47
plan_head_after: 3c0b07490b6415307bf90b3487716d14434ce542
tech-stack:
  added: []
  patterns:
    - "replay-first: the stored booking is looked up before mapping and time checks, the RPC re-checks under its advisory lock"
    - "all answers HTTP 200 success:false for business failures; only size (413) and auth (401) are non-2xx"
    - "work after the reply: dispatchAfterResponse for the price job, after() with a lazy import for the operator email"
key-files:
  created:
    - lib/gnet-intake.ts
    - lib/gnet-vehicle-types.ts
    - tests/gnet-vehicle-types.test.ts
    - tests/gnet-new-partner-email.test.ts
    - tests/gnet-pickup-tz-confinement.test.ts
  modified:
    - app/api/gnet/farmin/route.ts
    - lib/email.ts
    - tests/gnet-farmin.test.ts
key-decisions:
  - "The price job is scheduled with dispatchAfterResponse(gnetPriceKey(bookingId)) called directly: it already wraps after() itself, and nesting it inside another after() would only add a layer"
  - "UPDATE computes Google distance and price only when a stored booking exists; an UPDATE for an unknown transaction goes to the intake with no Google call at all"
  - "gnet_res_no falls back to the transaction id when requesterResNo is empty, not only when it is absent (an empty string would collide for every second reservation)"
  - "passengerCount is a whole number between 1 and 99 before it reaches the RPC (the column cast to integer fails on a fraction)"
  - "The operator email is sent only when the account number is non-empty, so the service record never triggers it"
requirements-completed: [RECV-01, RECV-02, RECV-03, MAP-01, MAP-02]
status: complete
coverage:
  - id: D1
    description: "A NEW is answered through one gnet_intake_new call; a repeated NEW (replay lookup or RPC duplicate) returns the original reservation number with no write and no job; the route never removes or inserts a booking itself"
    requirement: RECV-01
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin NEW intake: replay (RECV-01)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A NEW makes no fetch and no pricing call and cannot be slowed or refused by Google; the price job is scheduled after the reply and only for a created booking"
    requirement: RECV-02
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin NEW intake: no Google (RECV-02, D-15)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Pickup 'in the past' is judged on the wall clock at the pickup location (Prague when the zone is unknown); date and time are stored as sent; the zone goes to the RPC for the record only and appears in no admin, driver or email file"
    requirement: RECV-03
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin pickup in the location's own zone (RECV-03)"
        status: pass
      - kind: unit
        ref: "tests/gnet-pickup-tz-confinement.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "The vehicle type comes from the admin-managed gnet_vehicle_types table on every request; an unmapped type is refused 'Vehicle type {TYPE} is not offered'; the requested type, class and exact flag go to the RPC as the booking snapshot"
    requirement: MAP-01
    verification:
      - kind: unit
        ref: "tests/gnet-vehicle-types.test.ts"
        status: pass
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin vehicle type from the admin table (MAP-01)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Every NEW variant (known, unknown, blank account) reaches the RPC with one trimmed account value and is answered success; a newly created partner emails the office exactly once from after() through a lazy import"
    requirement: MAP-02
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin partner accounts (MAP-02, D-01..D-05)"
        status: pass
      - kind: unit
        ref: "tests/gnet-new-partner-email.test.ts"
        status: pass
    human_judgment: false
  - id: D6
    description: "Robot confirmation of the whole Farm In flow after deploy (FI-2, FI-3, FI-26, FI-27, FI-30) and the cold-start latency of a NEW"
    requirement: RECV-01
    verification: []
    human_judgment: true
    rationale: "Needs the deployed webhook, the GNet robot and live migrations; unit tests use mocks (planned owner-run post-deploy check)"
---

# Phase 95 Plan 12: NEW intake through one RPC Summary

**The Farm In NEW path now answers from one replay-first, transactional `gnet_intake_new` call with no Google in the reply, a table-driven vehicle map, a past check at the pickup's own clock and a once-only email for a new partner account.**

## Performance

- **Tasks:** 3 (1 tracer, 2 auto), all TDD with a separate failing-test commit each
- **Files:** 8 (5 created, 3 modified), 1304 insertions, 328 deletions
- **Commits:** 6 task commits (3 `test`, 3 `security`)

## Accomplishments

- **Replay-first, exactly-once (RECV-01).** `lookupReplay` runs before the vehicle and time checks, so a replay that arrives after the pickup minute or after a mapping was removed still returns the original reservation number. The whole insert, upsert and three hand-written cleanup deletes are gone: the route no longer writes to `bookings` or `gnet_bookings` at all. The 200/201 character transaction id boundary is covered.
- **No Google in the answer (RECV-02).** A NEW makes no `fetch` and no `getPricingConfig` call (tested with a rejecting and a never-resolving fetch). The price job is scheduled with `dispatchAfterResponse(gnetPriceKey(bookingId))` only for a created booking. Google distance and pricing moved into a `priceTrip` helper used by QUOTE and by UPDATE of a stored booking.
- **Table-driven mapping (MAP-01).** `lookupGnetVehicleType` upper-cases and trims, gates on `GNET_TYPE_RE`, reads the table on every call, and starts together with the replay lookup. The row's class and exact flag are the booking snapshot passed to the RPC; the constant map module is no longer imported by the route (it is retired in 95-13).
- **Location-zone past check (RECV-03).** `resolvePickupTimezone` and `isPickupInPast` replace `pragueNow`; New York coordinates ahead in New York but behind in Prague are accepted. The zone and its source go only to the RPC; a confinement test proves `pickup_tz` appears in no file under `components/`, `app/(internal)/`, `app/api/admin/` or `lib/email.ts`.
- **Partner records (MAP-02).** The route always passes one trimmed account value (empty for the service record). When the RPC reports `partner_created`, `after()` lazily imports `lib/email` and sends `sendGnetNewPartnerAlert`; replays, duplicates and known partners send nothing. The email is plain text, fixed subject, every partner value flattened to one line, and never throws.
- **Input hardening (T-95-37, T-95-39).** zod caps and one-line rule on `accountNumber` (100), `accountName` and `callerName` (200), and a cap of 200 on `requesterId` and `requesterResNo`. The zod failure log lists issue paths only; intake and lookup logs carry error codes only.

## Task Commits

1. Task 1 RED: `9b0cbd0e` test(95-12) failing tests for replay-first NEW intake without Google
2. Task 1 GREEN (tracer): `6df38d3e` security(95-12) NEW intake is replay-first, one gnet_intake_new call, answered without Google
3. Task 2 RED: `d7d21ee8` test(95-12) failing tests for the vehicle type lookup
4. Task 2 GREEN: `b0568838` security(95-12) vehicle types from the admin-managed table
5. Task 3 RED: `eae42ee9` test(95-12) failing tests for the location-zone past check, new-partner email and confinement
6. Task 3 GREEN: `3c0b0749` security(95-12) past check at the pickup's own clock, zone snapshot and once-only new-partner email

Tracer gate (auto human-verify mode `end-of-phase`, automated-only verify): the Task 1 verify (route tests and the negative grep) was re-run and passed, so expansion continued. Tracer verified end to end.

## Verification

- `npx vitest run tests/gnet-farmin.test.ts tests/gnet-vehicle-types.test.ts tests/gnet-new-partner-email.test.ts tests/gnet-pickup-tz-confinement.test.ts tests/gnet-pickup-timezone.test.ts tests/email.test.ts`: green.
- All `tests/gnet-*.test.ts` plus `email.test.ts`, `email-reply-to.test.ts`, `email-log.test.ts`, `status-writers-gate.test.ts`, `dashboard-app-isolation-guard.test.ts`, `business-number-guard.test.ts`, `admin-gnet-vehicle-types.test.ts`, `outbox.test.ts`, `booking-status-service.test.ts`: 24 files, 611 tests passed.
- `npx tsc --noEmit`: 25 errors, all in `tests/` (the worktree baseline); none in `app/api/gnet/`, `lib/gnet-*` or `lib/email.ts`.
- `npx eslint --quiet` on the route, `lib/gnet-intake.ts`, `lib/gnet-vehicle-types.ts`, `lib/email.ts` and the four test files: clean.
- Negative grep for `.delete(` and a direct `bookings` insert in the route: empty.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Passenger count made a safe integer**
- **Found during:** Task 1
- **Issue:** `passengerCount` could be a fraction, a negative number or a huge number (zod accepts any number), and `gnet_intake_new` casts it with `::integer`, which would raise and turn a valid reservation into an intake error.
- **Fix:** whole number between 1 and 99 before the RPC.
- **Files modified:** `app/api/gnet/farmin/route.ts`
- **Commit:** `6df38d3e`

**2. [Rule 1 - Bug] Empty `requesterResNo` no longer becomes the reservation number**
- **Found during:** Task 1
- **Issue:** `requesterResNo ?? transactionId` keeps an empty string, and `gnet_res_no` is UNIQUE, so a second reservation with an empty value would be answered "already in use".
- **Fix:** `requesterResNo || transactionId`.
- **Files modified:** `app/api/gnet/farmin/route.ts`
- **Commit:** `6df38d3e`

**3. [Plan interpretation] Price job scheduled by a direct `dispatchAfterResponse` call**
- The plan allowed either `after(() => dispatchAfterResponse(...))` or the direct call; `dispatchAfterResponse` already wraps `after()` and never throws, so the direct call is used. The test asserts the spy is called once with `gnet.price:<bookingId>`.

**4. [Plan interpretation] UPDATE prices only when a stored booking exists**
- The plan moves Google into the UPDATE branch; the lookup of the stored booking now comes first so an UPDATE for an unknown transaction (taken as a NEW) never reaches Google. Behaviour for an existing booking is unchanged.

**5. [Test change] "QUOTE does not write to DB" now allows the vehicle map read**
- QUOTE reads `gnet_vehicle_types`, so the old "no `from()` call" assertion became "every `from()` call is to `gnet_vehicle_types`". The "past pickup, nothing is stored" test now asserts the RPC is not called (the replay lookup runs first by design).

**Total deviations:** 2 auto-fixed (1 missing critical, 1 bug), 3 interpretations/test adjustments. **Impact:** none on scope; all within the files the plan lists.

## Known Stubs

None.

## Threat Flags

None. The new email path (route to operator) and the account fields are covered by T-95-37 and T-95-38 in the plan's threat model.

## Issues Encountered

None blocking. Pre-existing failures named in the plan (BookingsTable, booking-status-migration, email-policy-block, webhooks-stripe-payments) were not touched.

## Open Items

- **RECV-03 assumption (carried forward from the plan):** a pickup outside Prague with only a free-text city falls back to Europe/Prague. Settle by reading `raw_payload->'locations'->'pickup'` of the existing gnettest bookings (orchestrator, read-only SQL) before the robot re-run.
- **Requirements not marked complete here:** plan 95-13 (QUOTE, UPDATE, CANCEL) still follows and also declares RECV-01, RECV-02 and MAP-01; `lib/gnet-vehicle-map.ts` is retired there.
- **Post-deploy:** the owner-run latency check (3 sequential timed NEW calls right after a deploy) from RESEARCH Pitfall 9.

## Self-Check: PASSED

- Files exist: `lib/gnet-intake.ts`, `lib/gnet-vehicle-types.ts`, `tests/gnet-vehicle-types.test.ts`, `tests/gnet-new-partner-email.test.ts`, `tests/gnet-pickup-tz-confinement.test.ts`, `lib/email.ts` (contains `sendGnetNewPartnerAlert`), `app/api/gnet/farmin/route.ts` (contains `runIntake(`, `lookupReplay(`, `lookupGnetVehicleType(`, `isPickupInPast(`, `import('@/lib/email')`, no `pragueNow`).
- Commits exist: `9b0cbd0e`, `6df38d3e`, `d7d21ee8`, `b0568838`, `eae42ee9`, `3c0b0749`.
