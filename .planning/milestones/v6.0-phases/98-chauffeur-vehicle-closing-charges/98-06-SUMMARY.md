---
phase: 98-chauffeur-vehicle-closing-charges
plan: 06
subsystem: api
tags: [fleet, admin, api, security, zod, push, email]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: migration 113 (fleet_vehicle_trips, fleet_deactivate_vehicle, drivers.default_vehicle_id, plate and class hardening) written, live apply is plan 98-17
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: lib/fleet.ts (class list, plate and text cleaning, FLEET_VEHICLE_COLUMNS) from plan 98-04
provides:
  - GET and POST /api/admin/fleet (list with defaultFor and futureTripCount, add a vehicle)
  - PATCH /api/admin/fleet/[id] (edit, default drivers, switch on, confirmed switch-off)
  - GET /api/admin/fleet/[id]/trips (switch-off preview)
  - lib/fleet-admin-schemas.ts, lib/fleet-release-notify.ts, sendDriverTripRemovedEmail
affects: [98-07, 98-17]

actuals:
  tokens: 21000
  tasks: 3
  commits: 3
plan_head_before: e263f134b0d4d6a8de97fb46b20c7077da84bc93
plan_head_after: f24f9cf6e8b82fce1c2300184bc1198aed97f242

tech-stack:
  added: []
  patterns:
    - "Route order: body cap, admin guard 401/403, uuid 400, JSON 400, zod 422 with details, 404, business refusal 422"
    - "Destructive step needs confirm: true and runs as one database function; notices run in after() and never change the answer"
    - "Chainable thenable proxy as the Supabase mock in route tests (one queued result per from(table) call)"

key-files:
  created:
    - lib/fleet-admin-schemas.ts
    - lib/fleet-release-notify.ts
    - app/api/admin/fleet/route.ts
    - app/api/admin/fleet/[id]/route.ts
    - app/api/admin/fleet/[id]/trips/route.ts
    - tests/admin-fleet.test.ts
    - tests/admin-fleet-deactivate.test.ts
  modified:
    - lib/email.ts

key-decisions:
  - "A switch-off is a request of its own: the patch schema refuses active:false combined with another edit, so the release is the only thing that request does"
  - "futureTripCount is two reads: bookings with a live assignment on a listed vehicle, then every live assignment of those bookings, so a booking later moved to another vehicle is not counted on the old one"
  - "Default drivers cannot be set on a switched-off vehicle (422 vehicle_inactive) unless the same request switches it on"

patterns-established:
  - "notifyReleasedDrivers(released, operatorId?) swallows every error per step, so one failed push or email never stops the others"

requirements-completed: []

coverage:
  - id: D1
    description: "Fleet list and add-vehicle routes behind the admin guard with strict validation and plate normalisation"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/admin-fleet.test.ts (POST 401/403/413/400/422/201/409/500, driver link, GET ordering and counts)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Edit, class lock, default driver replacement, switch on and the switch-off preview"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/admin-fleet.test.ts (PATCH and trips cases)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Confirmed switch-off releases trips through one RPC and notifies the removed drivers; nothing goes to GNet"
    requirement: STAT-07
    verification:
      - kind: unit
        ref: "tests/admin-fleet-deactivate.test.ts (RPC call, confirm_required, 409, after() ordering, push, deduped email, audit rows, email content, source scan for gnet-push)"
        status: pass
      - kind: grep
        ref: "! grep -rn 'lib/gnet-push' app/api/admin/fleet lib/fleet-release-notify.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "The two RPCs behave as the routes assume on the live database"
    requirement: STAT-07
    verification: []
    human_judgment: true
    rationale: "No Supabase MCP here; migration 113 is applied live and smoke-tested by the orchestrator in plan 98-17"

duration: 12min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 06: Fleet admin API Summary

**The Fleet section's guarded admin API: list, add, edit, link default drivers, switch on, preview and confirm a switch-off through one database call, and tell each removed driver by push and plain email, with nothing sent to GNet.**

## Performance

- **Duration:** about 12 min
- **Completed:** 2026-12-19
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files created:** 7, modified: 1

## Accomplishments

- `GET /api/admin/fleet` returns every vehicle (active first, then make, model, plate) with `defaultFor [{id, name}]` and `futureTripCount`. `POST` takes a strict body, normalises the plate, stores `year` as null when missing, answers `409 duplicate_plate` on a unique violation (also after normalisation, through the migration 113 index), links `default_driver_ids` and answers 201.
- `PATCH /api/admin/fleet/[id]` edits fields, returns 422 `class_locked` when the class changes while `fleet_vehicle_trips` lists any trip or started row, replaces the set of default drivers (others cleared, listed set), switches on at once, and for `{active:false}` answers 422 `confirm_required` without `confirm: true`.
- Confirmed switch-off calls `fleet_deactivate_vehicle(p_vehicle_id, p_actor_id)` once and answers `{ok, released, started: [references], clearedDefaults}`; `already_off` answers released 0, an RPC error answers 409 `switch_off_failed` (the transaction rolled back), a `refused` answer is 404.
- `GET /api/admin/fleet/[id]/trips` maps the RPC jsonb to `{trips: [{bookingId, reference, pickupDate, pickupTime, driverName, source, result}], started: [reference], defaultDrivers: [name]}`; an RPC error answers 500 `DB read failed`.
- `lib/fleet-release-notify.ts`: in `after()`, one `fleet_release` audit row per released booking, a `Trip removed` push (`{reference} was taken off your list by the office.`, tag `trip-removed-{bookingId}`, url `/driver/rides`) and `sendDriverTripRemovedEmail` gated by `logEmail` type `fleet_release:{assignmentId}`. Every step is wrapped; the notifier never throws.
- `sendDriverTripRemovedEmail` in `lib/email.ts`: subject `Trip {reference} removed from your list`, body `Booking {reference} on {date} at {time} has been given to another driver. You do not need to do anything.`; reference, date and time only, reference escaped, no vehicle or passenger field. The paragraph uses `overflow-wrap: anywhere` so it wraps (S14).

## Task Commits

1. **Task 1 (tracer): list and add vehicle** - `f72570bc` (security)
2. **Task 2: edit, default drivers, switch on, class lock, preview** - `d527433b` (security)
3. **Task 3: confirmed switch-off and removed-driver notices** - `f24f9cf6` (security)

## Tracer gate

After Task 1 the automated verify (`npx vitest run tests/admin-fleet.test.ts`) was green (15 tests); expansion continued. Final: 47 tests in the two files pass, the gnet-push grep gate prints nothing, eslint and filtered tsc are clean on all touched files.

## Deviations from Plan

**1. [Rule 2 - Missing critical functionality] `vehicle_inactive` refusal for default drivers**
- **Found during:** Task 2
- **Issue:** the plan lets `default_driver_ids` replace the set on any vehicle. On a switched-off vehicle that would re-create defaults that `fleet_deactivate_vehicle` just cleared, so drivers would point at a car that cannot carry trips.
- **Fix:** a non-empty `default_driver_ids` on an inactive vehicle answers 422 `vehicle_inactive` unless the same request sets `active: true`. An empty list is always allowed (it only clears).
- **Files modified:** `app/api/admin/fleet/[id]/route.ts`, `tests/admin-fleet.test.ts`
- **Commit:** `d527433b`

**2. [Rule 2 - Missing critical functionality] Switch-off is a request of its own**
- **Issue:** `{active:false, confirm:true, color:...}` would mix a destructive release with an edit and leave a half-applied result if the edit failed.
- **Fix:** the patch schema refuses `active:false` together with any other edit key (422).
- **Files modified:** `lib/fleet-admin-schemas.ts`
- **Commit:** `f72570bc`

**3. [Interpretation] POST answer when the driver link fails**
- The vehicle already exists at that point, so the route answers 201 with `warning: 'default_drivers_failed'` instead of a 500 that would hide a created vehicle. Plan behaviour for the success path is unchanged.

**4. [Interpretation] `notifyReleasedDrivers(released, operatorId?)`**
- The plan names a one-argument signature; an optional second argument carries the admin id so the audit rows have `operator_id`. Calls with one argument behave as specified.

**5. [Interpretation] Email layout**
- The plan says "light layout"; `sendDriverCancelledEmail`, which the plan says to mirror, uses the navy and champagne email shell, so the new email uses the same shell for consistency with the other driver emails.

**Total deviations:** 2 auto-added, 3 interpretation notes. **Impact:** none on the plan's contracts.

## Issues Encountered

None.

## PENDING for the orchestrator

- Live behaviour of `fleet_vehicle_trips` and `fleet_deactivate_vehicle` against the real database (and a real push and email to a test driver) is checked when migration 113 is applied and smoke-tested in plan 98-17. No `ORCHESTRATOR_MCP_REQUIRED` step is blocking this plan.
- REQUIREMENTS.md was not touched (STAT-05, STAT-07 are shared and ticked at phase close).

## Known Stubs

None.

## Threat Flags

None. T-98-14 (guard first in every handler, tests per route), T-98-15 (switch-off needs `confirm: true`; Origin check stays in middleware), T-98-16 (`cleanVehicleText`, plate pattern, `escapeHtml` in the email) and T-98-17 (email carries reference, date and time only, test asserts no vehicle or passenger text) are mitigated.

## Self-Check: PASSED

- lib/fleet-admin-schemas.ts, lib/fleet-release-notify.ts, app/api/admin/fleet/route.ts, app/api/admin/fleet/[id]/route.ts, app/api/admin/fleet/[id]/trips/route.ts, tests/admin-fleet.test.ts, tests/admin-fleet-deactivate.test.ts: present.
- Commits `f72570bc`, `d527433b`, `f24f9cf6` exist on `docs/97-context`.
- `grep -c vehicle_info` on the route and schema files prints 0; no `gnet-push` import in any fleet route or the notifier.
