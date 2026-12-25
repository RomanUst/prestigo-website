---
phase: 98-chauffeur-vehicle-closing-charges
plan: 04
subsystem: api
tags: [gnet, fleet, pure, money, integer-cents, vitest]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: migrations 113 (fleet vehicle class, plate format, released assignments) and 114 (gnet_close_lines_total recompute); written, live apply is plan 98-17
provides:
  - lib/fleet.ts (D-07 class rule, picker order, plate and text normalisation, labels, fleetVehicleToGnet, pickCurrentAssignment)
  - lib/fleet-vehicle.ts (loadCurrentAssignment, loadCurrentVehicles, attachTripVehicles)
  - lib/gnet-close-lines.ts (integer-cent close maths, DB json, wire fees, minute helpers)
  - GnetVehicle.year and GnetVehicle.vehicleId
affects: [98-05, 98-06, 98-07, 98-08, 98-09, 98-10, 98-11, 98-12, 98-13, 98-14, 98-15, 98-16]

actuals:
  tokens: 14400
  tasks: 3
  commits: 3
plan_head_before: cc9a565d125335791b12db3712dc18510ba945a8
plan_head_after: ecb76f8cb491c7ee17ed935de685bc30a3d084b1

tech-stack:
  added: []
  patterns:
    - "One pure module per rule (class rule, close maths) imported by picker, routes, push engine and dialog so they cannot disagree"
    - "Money in integer cents end to end; wire strings are (cents / 100).toFixed(2) of an integer, never a sum of formatted strings"
    - "Server loaders take the service client as a structural { from } type; display enrichment never throws, the push-engine reader throws a fixed message"

key-files:
  created:
    - lib/fleet.ts
    - lib/fleet-vehicle.ts
    - lib/gnet-close-lines.ts
    - tests/fleet-rule.test.ts
    - tests/fleet-wire.test.ts
    - tests/fleet-vehicle.test.ts
    - tests/gnet-close-lines.test.ts
  modified:
    - lib/gnet-client.ts
    - tests/gnet-client.test.ts

key-decisions:
  - "Wire waiting descriptions name the CHARGED minutes (after free minutes), the minutes the amount pays for: 'Waiting at pickup (25 min)'"
  - "normalizePlate collapses and trims ASCII whitespace only, so a non-ASCII space fails the pattern in TypeScript exactly as it would fail the database CHECK"
  - "buildCloseLines gains one extra error code, bad_line, for positions and free minutes outside the SQL limits and for more than 21 lines"

requirements-completed: [STAT-05, STAT-06]

coverage:
  - id: D1
    description: "Class rule (upgrade only), ordering, plate and text normalisation, labels, GNet vehicle block and current-assignment picker"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/fleet-rule.test.ts (nine class pairs, ordering, encoding, labels, pickCurrentAssignment)"
        status: pass
      - kind: unit
        ref: "tests/fleet-wire.test.ts (exact wire keys, no colour constant, sanitised text)"
        status: pass
      - kind: unit
        ref: "tests/gnet-client.test.ts (year and vehicleId reach the body)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Server loaders of the current assignment and vehicle"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/fleet-vehicle.test.ts (12 cases, chainable mock client)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Close maths in integer cents: blocks, boundaries, caps, wire fees add up to the total"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/gnet-close-lines.test.ts (21 cases incl. a 500-input seeded property test and a restatement of the migration 114 recompute rule)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The TypeScript lines are accepted by gnet_close_lines_total on the live database"
    requirement: STAT-06
    verification: []
    human_judgment: true
    rationale: "Agreement is pinned by reading the SQL and restating its rule in a test; no Supabase MCP here, so the live call happens in plan 98-17 (close route plans 98-08/98-12 exercise it)"

duration: 14min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 04: Pure fleet rules and close maths Summary

**The shared pure core of Phase 98: the upgrade-only class rule with picker order, plate and label formats, the exact GNet vehicle block built from one fleet row, the "current assignment" picker with a server loader, and integer-cent close maths whose lines match the migration 114 recompute and whose wire fees always add up to the total.**

## Performance

- **Duration:** about 14 min
- **Completed:** 2026-12-19
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files created:** 7, modified: 2

## Accomplishments

- `lib/fleet.ts` (pure, no server imports): `ALLOWED_VEHICLE_CLASSES` (business takes business, first_class, business_van; the other two only their own class); `isVehicleAllowedForBooking` is false for a NULL or unknown class on either side; `isUpgrade`; `orderVehiclesForBooking` returns `{ sameClass, upgrades }` (booked class first, then first_class, then business_van, inactive dropped, empty groups omitted, `localeCompare('en')` on make, model, plate, stable on equal keys); `normalizePlate`, `isValidPlate`, `PLATE_PATTERN` (same pattern as the migration 113 CHECK); `cleanVehicleText`; `vehicleLabel` (`Make Model, Colour, PLATE`) and `vehicleShortLabel` (`Model · PLATE`) that skip a missing part with its separator; `pickCurrentAssignment` (newest live row of the booking's driver, tie rule created_at instant, raw string, id; declined and released skipped).
- `fleetVehicleToGnet` sends only `vehicleId`, `make`, `model`, `plateNo` and, when the row has them, `vColor` and `year` (string). No colour constant exists in the file (a test reads the source to pin that), no vin, mileage or chauffeur field. Typed text is cleaned and bounded to 60 characters on the wire.
- `lib/gnet-client.ts`: `GnetVehicle` gained `year?: string` and `vehicleId?: string`; `buildStatusBody` is unchanged and passes the block through (one new test proves it).
- `lib/fleet-vehicle.ts`: `loadCurrentAssignment(svc, bookingId)` reads `bookings.driver_id`, then `driver_assignments` with `fleet_vehicles(<FLEET_VEHICLE_COLUMNS>)` embedded, returns `{assignmentId, driverId, assignmentStatus, vehicle}` or null, and throws `assignment read failed` (no personal data) on a read error. `loadCurrentVehicles` runs one `.in('booking_id', ids)` query for rows with a driver (none: no query), returns an empty map and logs `[fleet-vehicle] read failed` on error. `attachTripVehicles` adds `trip_vehicle` and never throws.
- `lib/gnet-close-lines.ts`: `buildCloseLines` in integer cents (`rateCents = Math.round(rate * 100)`; stop charged = minutes, no free minutes; pickup charged = max(0, minutes - freeMinutes); `blocks = extraWaitingBlocks(charged)`; `amountCents = blocks * rateCents`; total = base + sum). `closeLinesToDbJson` emits the exact field names and values `gnet_close_lines_total` recomputes and compares (kind, position, minutes, free_minutes, charged_minutes, blocks, rate_eur, amount_eur), keeping zero lines. `closeVersionToFees` returns the base line (`CHARGE`/`base`, `Transfer, all inclusive` when nothing is charged, else `Transfer`) plus one `EXTRA_SERVICE`/`waiting` fee per line with a positive amount; zero lines are never sent. `GNET_WAITING_FEE_TYPE` and `GNET_WAITING_FEE_CODE` are the only two places to change if GNet support answers differently. `formatCloseAmount`, `minutesBetween`, `pickupWaitedMinutes` and `centsToWire` complete the module.

## Task Commits

1. **Task 1 (tracer): class rule, labels, GNet vehicle block** - `d2fa8658` (feat)
2. **Task 2: server loader of the current assignment and vehicle** - `ac3e5599` (feat)
3. **Task 3: close maths in integer cents and wire fees** - `ecb76f8c` (feat)

## Tracer gate

After Task 1 the tracer verify (`npx vitest run tests/fleet-rule.test.ts tests/fleet-wire.test.ts tests/gnet-client.test.ts`, automated only) was green (61 tests); expansion continued. Final run of all five test files: 94 passed.

## Agreement with migrations 113 and 114

- Plate: `PLATE_PATTERN` equals the CHECK `^[A-Z0-9][A-Z0-9 -]{0,15}$`. The SQL unique index normalises with `upper(regexp_replace(btrim(plate), '\s+', ' ', 'g'))`; `normalizePlate` produces the same value for ASCII input.
- Class: 113 makes `vehicle_class` NOT NULL; `isVehicleAllowedForBooking` additionally refuses NULL and unknown values so a bad row can never pass.
- Lines: 114 recomputes `charged = greatest(0, minutes - free)`, `blocks = ceil(charged / 15.0)`, `amount = round(blocks * rate_eur, 2)` and compares every stored number. Because `rate_eur` is stored as `rateCents / 100` and amounts are `blocks * rateCents`, the two sides cannot differ. SQL limits are mirrored (minutes 0..480, pickup free 0..240, stop position 1..20 unique, one pickup, at most 21 lines, base and total in (0, 100000]).

## Deviations from Plan

**1. [Rule 2 - Missing critical functionality] Extra error code `bad_line` and extra export `centsToWire`**
- **Found during:** Task 3
- **Issue:** the plan lists five `buildCloseLines` errors, but migration 114 also refuses a stop position outside 1..20, pickup free minutes over 240 and more than 21 lines. Mapping those to `bad_minutes` or `duplicate_line` would mislabel them, and letting them through would have the database refuse a close the UI had accepted. Callers also need the wire total string `(cents / 100).toFixed(2)` the fees are checked against.
- **Fix:** added `bad_line` to the error union (used only for those cases) and exported `centsToWire`. The five listed codes behave as specified.
- **Files modified:** `lib/gnet-close-lines.ts`, `tests/gnet-close-lines.test.ts`
- **Commit:** `ecb76f8c`

**2. [Process] Wire description minutes**
- The plan template reads `Waiting at pickup ({m} min)`; for the pickup `m` is the charged minutes (after the free minutes), for a stop it equals the typed minutes. Recorded as a decision above; a one-line change in `closeVersionToFees` if the owner wants the waited minutes instead.

**Total deviations:** 1 auto-added (extra error code and export), 1 interpretation note. **Impact:** none on the plan's contracts.

## Issues Encountered

None.

## PENDING for the orchestrator

- Nothing needs the live database for this plan. The live check that the lines built here are accepted by `gnet_close_lines_total` happens with migration 114 live (plan 98-17); the close routes (98-08, 98-12) are the first callers.

## Known Stubs

None.

## Threat Flags

None. T-98-10 (control characters and oversized vehicle text) is mitigated by `cleanVehicleText`, `normalizePlate` and `PLATE_PATTERN`; T-98-11 (float drift) by integer cents and the seeded property test.

## Self-Check: PASSED

- lib/fleet.ts, lib/fleet-vehicle.ts, lib/gnet-close-lines.ts, tests/fleet-rule.test.ts, tests/fleet-wire.test.ts, tests/fleet-vehicle.test.ts, tests/gnet-close-lines.test.ts: present.
- Commits `d2fa8658`, `ac3e5599`, `ecb76f8c` exist on `docs/97-context`.
- `grep -c "'Black'" lib/fleet.ts` = 0; no `@/lib/supabase` import in lib/fleet.ts; no `parseFloat` or formatted-string adding in lib/gnet-close-lines.ts.
- Filtered tsc over the touched files reports no errors; eslint clean on all touched files.
