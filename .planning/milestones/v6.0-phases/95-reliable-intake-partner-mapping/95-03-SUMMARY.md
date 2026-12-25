---
phase: 95-reliable-intake-partner-mapping
plan: 03
subsystem: gnet
tags: [gnet, timezone, pure-lib, tz-lookup, intl]
status: complete

requires:
  - phase: 95-reliable-intake-partner-mapping
    provides: "95-14 pinned @photostructure/tz-lookup@11.8.0 and installed airport-timezone (generator input only)"
provides:
  - "resolvePickupTimezone: coordinates -> airport IATA -> single-zone country -> Europe/Prague, offline, never throws"
  - "wallClockNow / isPickupInPast: pickup-location wall clock for the past check"
  - "isAirportLocation (case-insensitive) and parseCoordinates (range/NaN/(0,0) guard)"
  - "generated lib/data/airport-timezones.ts and its generator script"
affects: [95-12 farmin intake switch-over from pragueNow]

actuals:
  tokens: 19500
  tasks: 2
  commits: 4
plan_head_before: 92fb2ae238f92a094e47895aa2417d96d7fe4c18
plan_head_after: 8e3935eaf457312179b7430d78c71ca67c664f9c

tech-stack:
  added: []
  patterns:
    - "Offline generated data table committed as data-only TS; generator is a hand-run script, dataset package never a runtime dependency"
    - "Pure resolver with try/catch around every tier and a default fallback"

key-files:
  created:
    - lib/gnet-location.ts
    - lib/gnet-pickup-timezone.ts
    - lib/data/airport-timezones.ts
    - scripts/gen-airport-timezones.mjs
    - tests/gnet-pickup-timezone.test.ts
  modified: []

key-decisions:
  - "A country counts as single-zone when all its zone.tab zones share one UTC-offset history (weekly samples 2026-2028); first listed zone is kept. Needed so DE (Berlin + Busingen) resolves to Europe/Berlin."
  - "tz-lookup answers starting with Etc/ are rejected so (0,0)-like open-sea results never become the pickup zone."

patterns-established:
  - "TDD per tier: RED test commit then GREEN implementation commit"

requirements-completed: [RECV-03]

coverage:
  - id: D1
    description: "Coordinates resolve to the pickup zone via tz-lookup; bad coordinates (NaN, out of range, (0,0)) fall through without throwing"
    requirement: RECV-03
    verification:
      - kind: unit
        ref: "tests/gnet-pickup-timezone.test.ts#resolvePickupTimezone - coordinates tier"
        status: pass
    human_judgment: false
  - id: D2
    description: "Past check uses the wall clock at the pickup location (London pickup ahead while Prague clock is later)"
    requirement: RECV-03
    verification:
      - kind: unit
        ref: "tests/gnet-pickup-timezone.test.ts#isPickupInPast"
        status: pass
    human_judgment: false
  - id: D3
    description: "Airport code and ISO country tiers from the generated offline table; unknown code, multi-zone country and country names fall back to Prague"
    requirement: RECV-03
    verification:
      - kind: unit
        ref: "tests/gnet-pickup-timezone.test.ts#resolvePickupTimezone - airport tier"
        status: pass
      - kind: unit
        ref: "tests/gnet-pickup-timezone.test.ts#resolvePickupTimezone - country tier"
        status: pass
    human_judgment: false
---

# Phase 95 Plan 03: Pickup Timezone Resolver Summary

Offline, synchronous resolver that turns a GNet pickup location into an IANA timezone (coordinates via `@photostructure/tz-lookup`, then a generated IATA airport table, then single-zone ISO countries, then Europe/Prague) plus the location's wall clock for the "pickup in the past" check.

## What was built

- `lib/gnet-location.ts`: `isAirportLocation` (trim + lower-case compare, so GNet's `AIRPORT` and lower-case fixtures agree) and `parseCoordinates` (null on NaN, |lat|>90, |lng|>180 or exactly (0,0)).
- `lib/gnet-pickup-timezone.ts`: `resolvePickupTimezone`, `wallClockNow` (Intl `en-CA`, `hourCycle: 'h23'`, invalid zone falls back to Prague), `isPickupInPast` (string compare of `YYYY-MM-DDTHH:MM`), `DEFAULT_PICKUP_TZ`. Airport map is built lazily from `AIRPORT_TZ_GROUPS` and cached at module level.
- `scripts/gen-airport-timezones.mjs` plus the generated `lib/data/airport-timezones.ts` (11683 airport codes in 391 zones, 224 single-zone countries). Generator filters to 3-letter codes and Intl-valid zones and drops codes mapped to two zones.
- `tests/gnet-pickup-timezone.test.ts`: 44 table-driven tests covering every tier, every fallback, the London/Prague past-check pair, the spring-forward day, and validity of every generated zone.

## Verification

- `npx vitest run tests/gnet-pickup-timezone.test.ts`: 44 passed.
- `npx tsc --noEmit`: 25 errors, identical to the worktree baseline, all in `tests/`; none in `lib/` or `scripts/`.
- `npx eslint --quiet` on the new lib and test files: clean.
- `package.json` pins `@photostructure/tz-lookup` 11.8.0; `airport-timezone` appears in neither `package.json` nor `package-lock.json` and in no runtime import.

## Commits

- e81e9c16 test(95-03): failing tests for pickup timezone resolver and past check
- 8a692fa4 security(95-03): offline pickup timezone resolver and wall-clock past check
- 66c7ff71 test(95-03): failing tests for airport and country timezone tiers
- 8e3935ea security(95-03): airport-code and country timezone tiers from a generated offline table

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Single-zone country rule excluded Germany**
- **Found during:** Task 2 (generator run)
- **Issue:** The plan says to keep ISO codes that appear on exactly one zone.tab line. Current tzdata lists DE twice (Europe/Berlin and Europe/Busingen), so DE was dropped and the required `{ country: 'DE' } -> Europe/Berlin` behaviour could not hold.
- **Fix:** A country is kept when every one of its zones has an identical UTC-offset history (weekly Intl `longOffset` samples over 2026-2028); the first listed zone is used. Genuinely multi-zone countries (US and similar) stay excluded.
- **Files modified:** scripts/gen-airport-timezones.mjs, lib/data/airport-timezones.ts
- **Commit:** 8e3935ea

**Total deviations:** 1 auto-fixed (1 bug). **Impact:** none on the contract; the table is slightly larger (224 countries) and more correct.

## Known Stubs

None.

## Threat Flags

None. T-95-10 (tz-lookup throw on bad coordinates) is mitigated by the `parseCoordinates` guard plus try/catch; T-95-11 (third-party dataset) by generator filtering and the all-zones-valid test.

## Self-Check: PASSED

- All five files exist on disk; the four commits above are present in `git log`.
- Task acceptance criteria re-run: vitest green (London/Prague pair, LHR, DE, US, 'Czech Republic'); package.json contains the tz-lookup pin and no `airport-timezone`; generated file starts with the GENERATED header and exports `AIRPORT_TZ_GROUPS` and `COUNTRY_TZ`.
