---
phase: 98-chauffeur-vehicle-closing-charges
plan: 08
subsystem: api
tags: [gnet, close, waiting, api, security, money, admin]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: migration 113 (pickup free-minute settings), 114 (gnet_close_trip_lines, gnet_close_correct, gnet_close_versions), 115 (booking_stop_marks) and lib/gnet-close-lines.ts; all three migrations are written, live apply is plan 98-17
provides:
  - lib/gnet-close-data.ts (loadCloseContext, versionChip, the strict close body schema and the server-side line builder)
  - GET and rewritten POST of /api/admin/bookings/[id]/gnet-close (base and minutes, no amount from the browser)
  - POST /api/admin/bookings/[id]/gnet-close-correct (corrected CLOSE inside 30 days)
  - GnetPushSummary.correctableUntil and correctionOpen, widened canResend
  - pickup_free_wait_city_min and pickup_free_wait_airport_min in the settings route
affects: [98-12, 98-15, 98-17]

actuals:
  tokens: 21000
  tasks: 3
  commits: 3
plan_head_before: ccd6f2e2495f96f57effefe6f5333caf322419cc
plan_head_after: 321cb2b48053cad94894c01ff6c11b823672dc92

tech-stack:
  added: []
  patterns:
    - "The browser sends only {base_eur, minutes}; the server rebuilds the lines from the stored rate of the booked class and the stored free minutes, and the SQL recomputes the total again (two independent computations of the same rule)"
    - "Driver positions leave the server only through the admin-guarded GET close context, answered with Cache-Control no-store, and no log line carries an address or a coordinate"
    - "One shared body schema and line builder (lib/gnet-close-data.ts) for both close routes, because a Next route module may export only handlers"

key-files:
  created:
    - lib/gnet-close-data.ts
    - app/api/admin/bookings/[id]/gnet-close-correct/route.ts
    - tests/gnet-close-data.test.ts
    - tests/admin-gnet-close-correct.test.ts
  modified:
    - app/api/admin/bookings/[id]/gnet-close/route.ts
    - lib/gnet-booking-info.ts
    - lib/gnet-push-state.ts
    - app/api/admin/settings/route.ts
    - tests/admin-gnet-close.test.ts
    - tests/gnet-booking-info.test.ts
    - tests/admin-settings.test.ts
    - tests/gnet-push-state.test.ts
    - tests/gnet-push-status-block.test.tsx
    - tests/gnet-push-dialogs.test.tsx
    - tests/gnet-push-marker.test.tsx

key-decisions:
  - "Schema failures of the close body answer 422 with the code of the broken field (bad_base for base_eur, bad_minutes for a minutes value, invalid_payload for anything else, including an extra amount, fee or total key)"
  - "The pickup waiting window start is pickupInstantMs (pickup_utc, else Prague wall time); the end is the first booking_status_log row with event status_change and to_status on_board; a boarding before the scheduled time waits 0 minutes"
  - "A legacy close (Phase 97, one total, no version row) shows as Version 1 from closed_total_eur with created_by legacy; in_force when CLOSE closed the exchange, else not_delivered"
  - "The 30-day constant lives in lib/gnet-push-state.ts (client-safe) and is shared by the loader and the summary; the window is inclusive, like the database"
  - "The settings pair refuses a bad airport/city order with 422 pickup_airport_below_city (message 'Airport free minutes must be at least the city free minutes.'), a business rule after the 400 schema step"

requirements-completed: [STAT-06]

coverage:
  - id: D1
    description: "Close context loader: rate of the booked class, pickup wait from the scheduled time to the first on_board, free minutes from the pickup pair, stop marks with positions, versions with chips, legacy Version 1, correction window"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/gnet-close-data.test.ts (50 cases)"
        status: pass
    human_judgment: false
  - id: D2
    description: "First close and corrected close routes: strict body, server-built lines, refusal codes, audit rows, drain after the response, admin guard order"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/admin-gnet-close.test.ts (POST and GET), tests/admin-gnet-close-correct.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Push summary correctableUntil, correctionOpen and canResend for a failed CLOSE correction inside the window"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/gnet-booking-info.test.ts (summarizeGnetPush: the correction window)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Settings pair pickup_free_wait_city_min / pickup_free_wait_airport_min: read, patch, bounds 0..240, airport >= city against the stored value"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/admin-settings.test.ts (Phase 98 describe)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The routes against the live database: the lines built here accepted by gnet_close_lines_total, the real booking_status_log and stop-mark reads, the pricing_globals columns"
    requirement: STAT-06
    verification: []
    human_judgment: true
    rationale: "Every test uses a stand-in service client; migrations 113-115 are not live yet (plan 98-17), so no call reached a real database"

duration: 21min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 08: Close API with waiting lines and corrections Summary

**The office closes a partner trip by sending only a base price and minutes; the server rebuilds every waiting line from the rate of the booked class, the scheduled-pickup waiting and the driver's stop marks, the SQL recomputes the total again, and a corrected CLOSE can be sent any number of times for 30 days with every version listed.**

## Performance

- **Duration:** about 21 min (07:06 to 07:28 UTC)
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files created:** 4, modified: 11

## Accomplishments

- `lib/gnet-close-data.ts` `loadCloseContext(svc, bookingId)`: returns the shared vocabulary (`bookedClass`, `classLabel`, `rateEur`, `baseEur`, `pickup`, `stops`, `versions`, `inForceVersion`, `correctableUntil`, `exchangeClosedCode`). The rate is `getPricingConfig().waitingRate[bookings.vehicle_class]`, so an upgraded vehicle never changes it (D-25); a class with no positive rate gives `rateEur: null`. Pickup waiting runs from `pickupInstantMs` to the first `on_board` status change, the driver's `on_location` is never read (D-18, D-24). Free minutes come from `pickup_free_wait_airport_min` for an airport meet (a pickup location part with `airport_iata`, else `isAirportPickup`) and `pickup_free_wait_city_min` otherwise, defaults 15 and 60 when unreadable, never the no-show pair (D-27). Stop minutes are `floor((left - arrived) / 60 s)` or null.
- `versionChip` and the versions list: one row per CLOSE version with base, lines, total and a chip. Newest delivered is `in_force`, older delivered `replaced`, `superseded` is `replaced_before_sending`, everything else `not_delivered`; a legacy close shows one Version 1 from `closed_total_eur` (D-22).
- Close route: `POST` takes a strict `{base_eur, minutes}` (no amount, fee or total key; minutes 0..480 integers, positions 1..20, at most 21 entries), rebuilds the lines with `buildCloseLines` and calls `gnet_close_trip_lines`; refusals `unknown_stop`, `bad_minutes`, `bad_base`, `waiting_rate_missing`, `total_too_high`, `duplicate_line`, `not_gnet` and every RPC reason answer 422. The audit row keeps `gnet_close_total_eur` (old = agreed price, new = total). `GET` answers the context (positions included) behind the admin guard with `Cache-Control: no-store`.
- `gnet-close-correct` route: same body and builder, early `not_closed` / `window_over` before the RPC (a correction at exactly the window instant passes), `gnet_close_correct`, audit field `gnet_close_correct` with `v{version} {total}` and the previous total as old value, drain in `after()`, answer `{ok, version, closed_total_eur, correctable_until, push}`.
- `summarizeGnetPush` (optional `nowMs`): `correctableUntil` = `exchange_closed_at` + 30 days when the exchange was closed by CLOSE, `correctionOpen` while now is not past it, and `canResend` is also true when every open row is an `update`/`CLOSE` correction inside the window.
- Settings route: `pickup_free_wait_city_min` and `pickup_free_wait_airport_min` (integers 0..240, airport >= city checked against the stored value when sent alone) are read, validated and updated.
- `agreed_amount_eur` is never written by either route and `closed_total_eur` only by the RPCs.

## Task Commits

1. **Task 1 (tracer): loader, strict body, POST and GET of the close route** - `d16b7eef` (security)
2. **Task 2: corrected close route and the correction window in the push summary** - `244bdbb5` (security)
3. **Task 3: free-minute pair in the settings route** - `321cb2b4` (security)

## Tracer gate

The tracer `<verify>` (`npx vitest run tests/gnet-close-data.test.ts tests/admin-gnet-close.test.ts`, automated only) was green (93 tests) after the commit. Logged: "Tracer verified end-to-end - expanding".

## Deviations from Plan

**1. [Rule 3 - Blocking] `GnetPushSummary` literals in four existing tests**
- **Found during:** Task 2
- **Issue:** the two new required fields made the `GnetPushSummary` fixtures in `tests/gnet-push-dialogs.test.tsx`, `tests/gnet-push-marker.test.tsx`, `tests/gnet-push-state.test.ts` and `tests/gnet-push-status-block.test.tsx` fail type checking (tsc, not vitest).
- **Fix:** added `correctableUntil: null, correctionOpen: false` next to `canResend: false` in each fixture.
- **Commit:** `244bdbb5`

**2. [Process] Settings schema failures stay 400, not 422**
- The plan's behavior block says values -1, 241 or 2.5 give 422, while its action says to mirror the no-show pair, which (and the project rule "schema is the 400, business rules across fields are 422") answers 400 `Invalid payload` for a schema failure. I followed the mirror and the rule: out-of-range or non-integer values are 400, the airport-below-city rule is 422. The tests pin both.

**3. [Process] GET and the shared schema landed in Task 1**
- The route file is rewritten once, so `GET` and the shared `closeBodySchema` / `closeLinesFromBody` (in `lib/gnet-close-data.ts`, because a Next route module can export only handlers) were written and committed with Task 1; Task 2 added the correct route and the summary. The tests for each are in the files the plan names.

**4. [Process] Code written before its tests**
- The loader, the routes and the settings change were written first and the test files authored right after; there was no separate red run. All behavior-block cases are pinned by the tests listed above.

**5. [Rule 2 - Missing correctness guard] Extra 422 code and no-store header**
- The close body refusal carries the code of the broken field (`bad_base`, `bad_minutes`, `invalid_payload`) so the dialog (plan 98-12) can show the right message, and the context answer, which carries driver positions, is `Cache-Control: no-store`.

**Total deviations:** 1 blocking fix, 1 guard added, 3 process notes. **Impact:** none on the plan's contracts.

## Issues Encountered

None.

## PENDING for the orchestrator (ORCHESTRATOR_MCP_REQUIRED)

- Plans 98-01, 98-02 and 98-03 migrations (113, 114, 115) must be live before this code is deployed: the settings GET and the close context select `pickup_free_wait_*`, `gnet_close_versions` and `booking_stop_marks`, which do not exist before. A deploy ahead of the migrations makes the admin settings read answer 500. Plan 98-17 owns the apply order.
- After the apply, one live close of a test partner booking confirms that the lines built here pass `gnet_close_lines_total` (the TypeScript and SQL rounding were pinned by reading, never run together).
- `components/admin/gnet` still posts `{total_eur}` to the close route until plan 98-12 rewrites the dialog; until then the old dialog gets a 422 `invalid_payload` (the route intentionally accepts no total).

## Known Stubs

None.

## Threat Flags

None beyond the plan's register: T-98-22 (strict schema, server-rebuilt lines, SQL recompute), T-98-23 (positions only in the admin GET with no-store, a test pins that failure logs carry neither address nor coordinate), T-98-24 (route pre-check, RPC check under lock, summary hides the action after the window) and T-98-25 (admin guard first, 401/403 tests in all three route test files) are mitigated as planned.

## Self-Check: PASSED

- lib/gnet-close-data.ts, app/api/admin/bookings/[id]/gnet-close-correct/route.ts, tests/gnet-close-data.test.ts and tests/admin-gnet-close-correct.test.ts exist.
- Commits d16b7eef, 244bdbb5 and 321cb2b4 exist on docs/97-context.
- Acceptance greps: close route contains `gnet_close_trip_lines`; `grep -c "agreed_amount_eur:"` on it is 0; its only `total_eur:` is the response key `closed_total_eur`; loader reads `to_status` `on_board` and `pickup_free_wait_city_min`, `noshow_wait` count 0; no console line with lat, lng or address; correct route exports POST and contains `gnet_close_correct` and `window_over`; `GnetPushSummary` contains `correctableUntil` and `correctionOpen`; the settings route names both new keys 9 times each.
- `npx vitest run tests/gnet-close-data.test.ts tests/admin-gnet-close.test.ts tests/admin-gnet-close-correct.test.ts tests/gnet-booking-info.test.ts tests/admin-settings.test.ts tests/gnet-push-state.test.ts`: 6 files, 291 passed; with `tests/gnet-push-status-block.test.tsx`, `tests/gnet-push-dialogs.test.tsx`, `tests/gnet-push-marker.test.tsx`: 241 passed in the eight-file run. `npx eslint --quiet` on every touched file is clean; tsc filtered on gnet, settings and correct files reports nothing, and the plan's filtered check on lib/gnet-close-data, gnet-booking-info and gnet-push-state is empty.
