---
phase: 98-chauffeur-vehicle-closing-charges
plan: 05
subsystem: api
tags: [gnet, push-engine, ledger, fleet, closing-charges, vitest]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: migration 114 (gnet_close_versions, gnet_close_correct, claim carve-out) from 98-02; lib/fleet.ts, lib/fleet-vehicle.ts, lib/gnet-close-lines.ts from 98-04
provides:
  - lib/gnet-push.ts loadPushDetails built only from the driver card and the fleet vehicle of the current assignment
  - GnetSendContext.closeVersions, GnetCloseVersionWire, CLOSE and corrected CLOSE built from a stored version
  - GNET_PUSH_ASSIGNED_GAP_MS (5000) observe gap after a delivered status ASSIGNED
  - tests/helpers/gnet-ledger-double.ts following migrations 111, 112 and 114 (correctClose, planCloseLines, manualResend, claim carve-out)
affects: [98-06, 98-07, 98-08, 98-09, 98-10, 98-12, 98-13, 98-16, 98-17]

actuals:
  tokens: 12100
  tasks: 3
  commits: 4
plan_head_before: 05fd335ad475bd95a3546c47b2fbdc25a830c4fd
plan_head_after: d63770f08ac64c6e002cb3350b92594b0b3c5546

tech-stack:
  added: []
  patterns:
    - "One message builder (buildGnetPushRequest) and one details loader (loadPushDetails); every code, update row, CLOSE and correction goes through them"
    - "A charge that disagrees with itself fails closed: the builder throws, the attempt is recorded failed and retried, nothing wrong reaches the partner"
    - "The in-memory ledger double mirrors exactly the SQL rules it names, with the window on the injectable clock"

key-files:
  created: []
  modified:
    - lib/gnet-push.ts
    - tests/helpers/gnet-ledger-double.ts
    - tests/gnet-push.test.ts
    - tests/gnet-push-engine.test.ts

key-decisions:
  - "A CLOSE row that names a version (extras.version) that is not stored throws 'close version not found'; a stored version whose lines do not add up to its total throws 'close version does not add up'. Both fail the attempt (retried by the watchdog) instead of falling back to another total"
  - "With no stored version at all a CLOSE keeps the Phase 97 path (closedTotalEur, no fees override, the client adds the single all-inclusive line)"
  - "loadCurrentAssignment runs only when the driver row exists, so a driver_id without a driver row still goes out with neither chauffeur nor vehicle"
  - "The observe gap is set only after a DELIVERED status ASSIGNED; an update row repeating ASSIGNED and a failed ASSIGNED (the drain stops) never trigger it"
  - "The ledger double gained manualResend and planCloseLines in addition to the plan's correctClose, so the 114 manual re-send carve-out and the first-close-with-lines path are mirrored and tested (both are SQL functions of migration 114, nothing wider)"

requirements-completed: [STAT-04, STAT-05, STAT-06, STAT-07]

coverage:
  - id: D1
    description: "Chauffeur from the driver card (id, name split, trimmed phone, no email), vehicle only from the fleet record of the current assignment, no vehicle block without one, read errors fail the attempt, removed constants"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/gnet-push.test.ts (ASSIGNED with chauffeur and fleet vehicle, key set, one-word name, null phone, no vehicle, no driver, assignment read error and throw, source grep)"
        status: pass
      - kind: command
        ref: "! grep -nE 'MODEL_BY_CLASS|FLEET_COLOUR|PLATE_RE|vehicle_info' lib/gnet-push.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "CLOSE and corrected CLOSE from stored versions; fees add up to totalAmount in cents; legacy path; fail closed"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/gnet-push-engine.test.ts (buildGnetPushRequest CLOSE cases) and tests/gnet-push.test.ts (CLOSE through the default loader)"
        status: pass
    human_judgment: false
  - id: D3
    description: "ASSIGNED observe gap of 5000 ms once, normal gap after any other code"
    requirement: STAT-04
    verification:
      - kind: unit
        ref: "tests/gnet-push-engine.test.ts (the observe gap after ASSIGNED, D-06 sleep sequence)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Vehicle change ordering and adjacency (update row behind earlier rows, covered_by_open reads the newest vehicle, nothing extra before ASSIGNED)"
    requirement: STAT-07
    verification:
      - kind: unit
        ref: "tests/gnet-push-engine.test.ts (vehicle change after ASSIGNED: ordering and adjacency)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Ledger double follows migration 114: claim carve-out, correctClose with 30-day window and supersede, delivered correction keeps the exchange stamp, CANCEL-closed exchange never hands out a correction"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/gnet-push-engine.test.ts (corrected CLOSE over the ledger double, 13 cases)"
        status: pass
    human_judgment: false

duration: 9min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 05: Push engine sends real records Summary

**The push engine now sends the chauffeur from the driver card and the vehicle from the fleet record of the current assignment, builds CLOSE and corrected CLOSE from stored versions whose fees add up to the cent, gives ASSIGNED its own 5-second moment before the next code, and the in-memory ledger double follows the migration 114 claim carve-out and 30-day correction window.**

## Performance

- **Duration:** about 9 min
- **Completed:** 2026-12-19
- **Tasks:** 3 (1 tracer, 2 auto) plus one extra test commit for the STAT-07 truth
- **Files modified:** 4 (no files created)

## Accomplishments

- `loadPushDetails` (lib/gnet-push.ts): `MODEL_BY_CLASS`, `FLEET_COLOUR`, `PLATE_RE` and every read of `drivers.vehicle_info` are gone. The drivers read selects `id, name, phone` only. Chauffeur = `{chauffeurId, firstName, lastName?, phoneNumber?}` (phone trimmed, left out when empty, no email or picture). The vehicle is `{vehicleType?, ...fleetVehicleToGnet(current.vehicle)}` from `loadCurrentAssignment`; with a driver but no fleet vehicle (or no assignment row) there is no vehicle key at all, not even `vehicleType`. A read error throws (`assignment read failed`), so the attempt is recorded failed and the watchdog retries (WR-06 kept).
- `loadSendContext` also reads `gnet_close_versions` (version, base_eur, lines, total_eur, ascending) and maps the stored snake_case json back to `CloseLine` in integer cents (`GnetCloseVersionWire`, `GnetSendContext.closeVersions`, optional).
- `buildGnetPushRequest` for code `CLOSE` (status or update kind): picks the version in `row.extras.version` (numeric strings accepted), else the latest; `totalAmount = centsToWire(totalCents)` and `details.fees = closeVersionToFees(...)`; checks `base + sum(lines) === totalCents` before returning. With no stored version it keeps the Phase 97 path. Chauffeur and vehicle stay on the CLOSE body.
- `GNET_PUSH_ASSIGNED_GAP_MS = 5000` (defined in lib/gnet-push.ts, `gnet-push-state.ts` untouched): after a delivered status ASSIGNED followed by another row in the same drain the engine sleeps 5000 ms instead of `GNET_PUSH_SEND_GAP_MS`.
- `tests/helpers/gnet-ledger-double.ts`: header names migration 114; `GnetBookingState.closeVersions`; the claim hands out only open `update`/`CLOSE` rows on a CLOSE-closed exchange (any other closed exchange, and a CLOSE-closed one with no such row, answer `exchange_closed`); `correctClose` (not_closed, `window_over` strictly after closed_at + 30 days on the injectable clock, bad_lines, legacy `createdBy: 'legacy'` version-1 snapshot, supersede of pending/failed/exhausted/refused corrections, version n+1, never calls `plan`); `planCloseLines` (first close with lines, version 1); `manualResend` (114 carve-out and window). A delivered correction answers `closed: false` and leaves `exchangeClosedAt`/`exchangeClosedCode` untouched; no existing double rule was changed.

## Task Commits

1. **Task 1 (tracer): ASSIGNED with the driver card chauffeur and the fleet vehicle** - `a0a39a5b` (feat)
2. **Task 2: CLOSE and corrected CLOSE from stored versions, ASSIGNED observe gap** - `4d958eb8` (feat)
3. **Task 3: ledger double follows migration 114** - `01d049f1` (test)
4. **STAT-07 ordering and adjacency over the double** - `d63770f0` (test)

## Tracer gate

After Task 1 the tracer verify (`npx vitest run tests/gnet-push.test.ts` plus the grep gate) was re-run end to end (automated only, no human check): 28 tests green, grep prints nothing. Logged "Tracer verified end-to-end, expanding" and continued. RED was observed first (8 failing cases), then GREEN.

## Verification

- `npx vitest run tests/gnet-push.test.ts tests/gnet-push-engine.test.ts tests/gnet-push-deliver.test.ts tests/gnet-push-alert.test.ts`: 210 passed.
- All 29 `tests/*gnet*.test.ts` files plus the three files that import the double: 960 passed.
- `tsc --noEmit` filtered on `lib/gnet-push.ts`, `tests/gnet-push*`, `tests/helpers/gnet-*`: no errors. `eslint --quiet` on the four touched files: clean.
- Acceptance greps: `closeVersions`, `closeVersionToFees(`, `GNET_PUSH_ASSIGNED_GAP_MS = 5000` present in lib/gnet-push.ts; `correctClose` and the migration 114 header present in the double; no removed constant remains.

## Deviations from Plan

**1. [Rule 1 - Existing test follows a mandated behaviour change] D-06 sleep sequence**
- **Found during:** Task 2
- **Issue:** `tests/gnet-push-engine.test.ts` "D-06" asserted `sleep.mock.calls` equal to `[[1000],[1000],[1000]]` for ASSIGNED, EN_ROUTE, ON_LOCATION, PASSENGER_ON_BOARD. The plan's observe gap makes the pause after ASSIGNED 5000 ms.
- **Fix:** the assertion is now `[[GNET_PUSH_ASSIGNED_GAP_MS], [GNET_PUSH_SEND_GAP_MS], [GNET_PUSH_SEND_GAP_MS]]` and the title says so.
- **Files modified:** `tests/gnet-push-engine.test.ts`
- **Commit:** `4d958eb8`

**2. [Rule 2 - Missing critical functionality] Fail-closed CLOSE builder**
- **Found during:** Task 2 (threat T-98-13)
- **Issue:** the plan pins "sum(fees) === totalAmount" in a test only; a stored version that does not add up, or a named version that is missing, would still be sent.
- **Fix:** `buildGnetPushRequest` throws `close version does not add up` / `close version not found`; the drain records the attempt failed and retries. Tests cover both.
- **Files modified:** `lib/gnet-push.ts`, `tests/gnet-push-engine.test.ts`
- **Commit:** `4d958eb8`

**3. [Scope note - within the plan's stated mirror] Double gained `manualResend` and `planCloseLines`**
- The orchestrator asked the double to mirror the manual-resend carve-out; the double had no resend function, so `manualResend` was added (111 body plus 114 carve-out). `planCloseLines` (gnet_close_trip_lines) was added so the correction tests start from a real version 1 instead of only the legacy snapshot. Both are exact mirrors of SQL in migration 114.
- **Commit:** `01d049f1`

**4. [Process] An extra test commit**
- The STAT-07 must_have (ordering and adjacency) had no listed behaviour case; four cases over the double were added in a separate `test(98-05)` commit (`d63770f0`). They pass against the unchanged double.

**Total deviations:** 2 auto-added/adjusted (1 existing assertion, 1 fail-closed guard), 2 notes. **Impact:** none on the plan's contracts.

## Issues Encountered

- The first attempt to rewrite the `wire()` helper in `tests/gnet-push.test.ts` with an anchored string slice duplicated earlier file content (the end anchor matched an earlier describe). The damage was caught by the diff stat; the file was restored with `git checkout -- tests/gnet-push.test.ts` (that single, own, uncommitted file) and redone with a bounded search. Nothing was committed from the bad state.

## PENDING for the orchestrator

- Nothing needs the live database. The engine reads `gnet_close_versions`, `driver_assignments` and `fleet_vehicles`, which exist only after migrations 113 and 114 are applied (plan 98-17). Until then a booking read by the new engine would throw on the missing relation and the attempt would be recorded failed and retried, so 98-17 must apply 113 and 114 before this code is deployed.
- Wave-1 baseline failures in files this plan does not touch (webhooks-stripe-payments, booking-status-migration, email-policy-block, quote-builder, BookingsTable) were not re-run; this plan ran only its targeted files.

## Known Stubs

None.

## Threat Flags

None. T-98-12 (partner data): the chauffeur key set is pinned by a test (`chauffeurId, firstName, lastName, phoneNumber`) and the old free-text plate never reaches the body. T-98-13 (CLOSE fees disagree with the total): fees are built from the stored version in integer cents, checked in the builder, and the sum is asserted in tests.

## Self-Check: PASSED

- lib/gnet-push.ts, tests/helpers/gnet-ledger-double.ts, tests/gnet-push.test.ts, tests/gnet-push-engine.test.ts: present and modified.
- Commits `a0a39a5b`, `4d958eb8`, `01d049f1`, `d63770f0` exist on `docs/97-context` (`git rev-list --count` from the ledger base: 4).
- The four plan test files pass (210), the 29 gnet test files pass (960), the filtered tsc gate and the grep gate are clean.
