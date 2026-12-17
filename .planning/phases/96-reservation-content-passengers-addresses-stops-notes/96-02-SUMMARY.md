---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 02
subsystem: api
tags: [gnet, farm-in, validation, mapper, security, zod]

requires:
  - phase: 96-01
    provides: "content JSON contract accepted by gnet_write_content (passengers, parts, stops, notes, booked_minutes)"
provides:
  - "lib/gnet-farmin-schema.ts: Farm In zod schemas moved out of the route, passenger and flightInfo widened, stripUnsafeText"
  - "lib/gnet-reservation-content.ts: pure buildReservationContent(payload), leadPassengerColumns, clampText, noteScopeOf, bookedMinutesOf, CONTENT_LIMITS, NOTE_SCOPES"
  - "tests/helpers/gnet-reservation-payload.ts: shared fixture reservationPayload() / payloadWith()"
affects: [96-03, 96-07, 96-09, gnet-farmin-route, backfill]

actuals:
  tokens: 22000
  tasks: 3
  commits: 3
plan_head_before: 29cb8684a070e76e4bf9ceb179113533c113693e
plan_head_after: 8a5cc3646a03fc4c76008aa8d67a6958941678fb

tech-stack:
  added: []
  patterns:
    - "Mapper treats the parsed payload as unknown records (works on parsed data and on objects passed directly)"
    - "Code-point clamp (Array.from) in one clampText that also strips NUL and lone surrogates"

key-files:
  created:
    - lib/gnet-farmin-schema.ts
    - lib/gnet-reservation-content.ts
    - tests/helpers/gnet-reservation-payload.ts
    - tests/gnet-reservation-content.test.ts
  modified:
    - app/api/gnet/farmin/route.ts

key-decisions:
  - "Output keys are always all five (passengers, parts, stops, notes, booked_minutes) so a re-send replaces every kind (replace semantics of 96-01)"
  - "Notes are emitted in the order trip, pickup, dropoff, stop 1..n, driver, affiliate, other, name_sign"
  - "passengerCount rule stays in the route (unchanged, 1..99, trunc); the mapper never touches it"
  - "Dispatcher comments join the office-only other note but add no context label (context lists only notes[] contexts)"
  - "booked_minutes uses Number() and the route's own runType test (toUpperCase, no trim) so label minutes and priced hours agree"

patterns-established:
  - "Schema lives in lib/, route re-exports GnetPayloadSchema and GnetPayload so old importers keep working"

requirements-completed: [RECV-04, RECV-05, RECV-06, RECV-07, NOTE-01]

coverage:
  - id: D1
    description: "Every passenger kept with names and de-duplicated phones in order; zero passengers gives placeholders; slices at 50 / 10"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/gnet-reservation-content.test.ts#passengers (RECV-04)"
        status: pass
    human_judgment: false
  - id: D2
    description: "NUL, lone surrogates and oversize text cannot reach the database; phone up to 200 no longer fails the payload"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/gnet-reservation-content.test.ts#text safety (T-96-05) and #schema widening"
        status: pass
    human_judgment: false
  - id: D3
    description: "Notes land in trip/pickup/dropoff/stop/driver/affiliate/other/name_sign with D-09/D-10 defaults; account and vehicle type never in a body"
    requirement: "NOTE-01"
    verification:
      - kind: unit
        ref: "tests/gnet-reservation-content.test.ts#notes (NOTE-01, D-09, D-10)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Address parts, ordered stops with null-safe coordinates, exact booked minutes"
    requirement: "RECV-05"
    verification:
      - kind: unit
        ref: "tests/gnet-reservation-content.test.ts#address parts, #stops, #booked minutes"
        status: pass
    human_judgment: false
  - id: D5
    description: "Assumptions: DRIVER context name, passenger comments mapping, stop array order equals stopNumber order, hourly minutes"
    verification: []
    human_judgment: true
    rationale: "Plan assumptions (RECV-07 minutes, RESEARCH A3/A5) confirmed only on a real robot payload after deploy"

duration: 15min
completed: 2026-12-17
status: complete
---

# Phase 96 Plan 02: Reservation content mapper Summary

**A pure `buildReservationContent(payload)` turns one Farm In payload into the 96-01 content object (passengers, parts, ordered stops, scoped notes, exact booked minutes), clamped by code points to the migration 106 limits, with the schema moved to `lib/` and widened so partner passenger data is kept instead of stripped or refused.**

## Accomplishments

- `lib/gnet-farmin-schema.ts`: schemas moved from the route unchanged (Task 1), then widened (Task 2): passenger `.passthrough()` with `middleName`, `phones[]` (max 10), `commentsForDriver/Dispatcher`; `phoneNumber` up to 200; `flightInfo` passthrough (50); free text up to 10000; notes context up to 200. Single-line and email checks kept. `stripUnsafeText` removes NUL and lone surrogates deeply, keeps emoji pairs.
- `lib/gnet-reservation-content.ts`: `clampText`, `CONTENT_LIMITS`, `GNET_CLIENT_PLACEHOLDERS`, `leadPassengerColumns`, `noteScopeOf`, `bookedMinutesOf`, `NOTE_SCOPES`, `buildReservationContent`.
- Route now imports and re-exports the schema; behaviour unchanged (tests/gnet-farmin.test.ts and tests/status-writers-gate.test.ts green).
- 36+ new tests in `tests/gnet-reservation-content.test.ts` (fixture-driven).

## Task Commits

1. **Task 1 (tracer): passengers + schema moved** - `049ca7b4` (security)
2. **Task 2: schema widened, notes by scope** - `1ff04540` (security)
3. **Task 3: parts, stops, booked minutes** - `8a5cc364` (security)

## Verification

- `npx vitest run tests/gnet-reservation-content.test.ts tests/gnet-farmin.test.ts tests/status-writers-gate.test.ts`: 185 passed.
- `npx tsc --noEmit`: 25 errors (baseline, all in tests/), none in the touched files. ESLint on the five files: clean.
- No `@/app/` or `@/lib/supabase` import in the two new lib files; no hard-coded prices.

## Deviations from Plan

None to a requirement. Judgment calls:

1. **[Judgment] Process:** the generic agent-branch namespace check was not applied (orchestrator pinned `docs/96-context`).
2. **[Judgment] Empty `other` context for dispatcher-only notes is `null`**, not a label; the plan lists contexts "as sent" and a dispatcher comment has none.
3. **[Judgment] `passengerCount` truth** ("keeps today's rule") is satisfied by leaving the route's parsing untouched; no new helper was exported (not in the artifact list).

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model: T-96-05 (stripUnsafeText, clampText, hostile-payload test), T-96-06 (single-line regex and email check kept, tested), T-96-07 (mapper never reads account or preferredVehicleType, tested).

## For the orchestrator / later plans

- Plan 96-07 must call `stripUnsafeText` on the raw body before `GnetPayloadSchema.safeParse` and send `buildReservationContent(parsed)` under `p_booking.content`; `leadPassengerColumns` supplies the `client_*` values.
- Open assumptions to confirm on a real robot payload: DRIVER context name, `commentsForDriver/Dispatcher` mapping (A5), stop array order equals `stopNumber` order (A3), hourly `totalTripDuration` in minutes (RECV-07).

## Self-Check: PASSED

- lib/gnet-farmin-schema.ts, lib/gnet-reservation-content.ts, tests/helpers/gnet-reservation-payload.ts, tests/gnet-reservation-content.test.ts: present.
- Commits 049ca7b4, 1ff04540, 8a5cc364 present on `docs/96-context`.
