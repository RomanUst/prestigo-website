---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 04
subsystem: api
tags: [gnet, pricing, google-routes, outbox, stops]
status: complete

requires:
  - phase: 95-gnet-intake
    provides: "gnet.price outbox job, lib/gnet-geo.ts Routes client, raw_payload.locations"
provides:
  - "googleRoutesDistanceKm(origin, destination, { signal, intermediates }) with ordered stops"
  - "GnetPriceContext.stops and a stop-aware gnet.price handler"
affects: [96-07, 96-14]

actuals:
  tokens: 9000
  tasks: 2
  commits: 1
commits: 1
plan_head_before: ae7fbbe6a07cb3cb24c69fc4b4ecde9c7a5c3bfa
plan_head_after: cd6853ebe10c2e46f086d2b8ebb6695599e08b15

tech-stack:
  added: []
  patterns:
    - "intermediates key is spread into the Routes body only when the list is non-empty, so a trip without stops sends the unchanged request"
    - "A stop with no usable waypoint gives up with no_waypoint before any Google call (never price a route that skips a stop)"

key-files:
  created: []
  modified:
    - lib/gnet-geo.ts
    - lib/gnet-price-deliver.ts
    - tests/gnet-geo.test.ts
    - tests/gnet-price-deliver.test.ts

key-decisions:
  - "Stop resolution runs only for non-hourly trips; hourly pricing is untouched"
  - "A non-object entry in raw_payload.locations.stops is loaded as {} so it fails resolveWaypoint and gives up with no_waypoint, instead of being silently dropped"
  - "computeOutboundLegTotal call is untouched: no waiting fee at intake (D-13)"
  - "The handler always passes an intermediates array (empty when no stops); gnet-geo omits the key when empty"

requirements-completed: [RECV-06]

coverage:
  - id: D1
    description: "Routes request carries stops as intermediates in the order sent; no key when empty"
    requirement: "RECV-06"
    verification:
      - kind: unit
        ref: "tests/gnet-geo.test.ts#googleRoutesDistanceKm - intermediates (Phase 96, RECV-06)"
        status: pass
    human_judgment: false
  - id: D2
    description: "gnet.price job routes through payload stops in order, gives up on an unresolvable stop, ignores stops for hourly, carries 20 stops in one request, adds no waiting fee, logs no location data"
    requirement: "RECV-06"
    verification:
      - kind: unit
        ref: "tests/gnet-price-deliver.test.ts#deliverGnetPrice - stops (Phase 96, RECV-06, D-12, D-13)"
        status: pass
    human_judgment: false
  - id: D3
    description: "With one stop the stored distance equals the total routed distance through the stop (RESEARCH A2: Route.distanceMeters covers all legs)"
    requirement: "RECV-06"
    verification:
      - kind: backstop
        ref: "96-14-LIVE-APPLY.md (owner-run Google Routes call or first live test reservation with a stop)"
        status: pending
    human_judgment: true
---

# Phase 96 Plan 04: Price Partner Trips Along Their Stops Summary

**The gnet.price job sends the partner's stops to Google Routes as ordered intermediates, so distance and starting price follow the route through every stop; an unresolvable stop gives up instead of pricing a shortcut.**

## What was built

- `lib/gnet-geo.ts`: `googleRoutesDistanceKm` options widened to `{ signal?, intermediates?: Waypoint[] }`. The `intermediates` key (mapped through `toRoutesWaypoint`, order kept) is added to the body only when the list is non-empty. Field mask, abort race and null-on-failure contract are unchanged.
- `lib/gnet-price-deliver.ts`: `GnetPriceContext.stops: GnetLocationLike[]`, filled by the store from `raw_payload.locations.stops` (a missing or non-array value gives `[]`). For a non-hourly trip every stop is resolved with `resolveWaypoint`; any null gives `giveUp(..., 'no_waypoint')` before a Google call. `computeOutboundLegTotal` arguments are unchanged (no waiting fee, D-13). Distance rounding unchanged.
- Tests: 5 new cases in `tests/gnet-geo.test.ts` (ordered intermediates, swapped order, no key when absent/empty/`[]`, field mask kept, no location in logs) and 8 in `tests/gnet-price-deliver.test.ts` (ordered two-stop price, swapped order, empty list for no stops, `no_waypoint` for an empty stop, hourly ignores stops, 20 stops in one request, same price as without stops, no location in logs).

## Verification

- `npx vitest run tests/gnet-geo.test.ts tests/gnet-price-deliver.test.ts tests/outbox.test.ts`: 3 files, 110 tests pass.
- `npx tsc --noEmit`: 25 errors, all pre-existing in `tests/` (baseline), none in the touched files.
- `npx eslint --quiet` on the four files: clean.

## Deviations from Plan

### Auto-fixed Issues

**1. [Process] Both tasks landed in one commit**
- **Found during:** Task 2
- **Issue:** The Task 2 behavior (give up on an unresolvable stop, hourly skip) edits the same handler block and test files as the Task 1 tracer, and per-hunk staging is not available here. Splitting would have meant committing a knowingly incomplete handler.
- **Fix:** One commit `cd6853eb` covers both tasks; every behavior of both tasks is tested.
- **Files modified:** the four plan files

**2. [Rule 3 - Blocking] Test helper default**
- `context()` in `tests/gnet-price-deliver.test.ts` now defaults `stops: []`, because the new field is required on `GnetPriceContext` (the plan's acceptance criterion names `stops: GnetLocationLike[]`, not optional).

Otherwise the plan was executed as written.

## Known Stubs

None.

## Threat Flags

None. No new endpoints or storage; the existing log rule (key, outcome, code only) is kept and tested for stops.

## Deferred / orchestrator notes

- RESEARCH A2 (one-stop distance equals the total through the stop) is a backstop: confirm with one owner-run Routes call or the first live test reservation with a stop, and record it in `96-14-LIVE-APPLY.md`.
- Plan 96-07 (QUOTE path) can pass `{ intermediates }` to `googleRoutesDistanceKm` directly.

## Self-Check: PASSED

- lib/gnet-geo.ts, lib/gnet-price-deliver.ts, tests/gnet-geo.test.ts, tests/gnet-price-deliver.test.ts present and modified
- commit cd6853eb exists on docs/96-context
