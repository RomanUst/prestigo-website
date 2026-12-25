---
phase: 98-chauffeur-vehicle-closing-charges
plan: 14
subsystem: email
tags: [email, reminders, calendar, fleet, cron]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: lib/fleet.ts (pickCurrentAssignment, vehicleLabel) from 98-04; driver-removed email from 98-06; migration 113 (fleet_vehicles FK, released_at)
provides:
  - Client 24 h and 2 h reminders that show the fleet vehicle of the accepted current assignment and reach assigned bookings
  - Office calendar event with a "Car:" line from the fleet vehicle
  - Cancel path and every server reader in these files without drivers.vehicle_info
affects: [98-15, 98-16, 98-17]

actuals:
  tokens: 10200
  tasks: 3
  commits: 3
plan_head_before: b15cefebceb47aed16d42994102babb12a566f7c
plan_head_after: d9665a48fedd312c91374cb081ed40486478f87c

tech-stack:
  added: []
  patterns:
    - "Client-facing driver and car come only from pickCurrentAssignment over the embedded assignments plus bookings.driver_id, and only when that assignment is accepted"
    - "The driver reminder is built from the reminder data with vehicle_label stripped, so no vehicle can reach a driver email even by accident"

key-files:
  created: []
  modified:
    - lib/email.ts
    - app/api/cron/reminder-24h/route.ts
    - app/api/cron/reminder-2h/route.ts
    - lib/google-calendar.ts
    - lib/payments/cancel.ts
    - tests/cron-reminder-24h.test.ts
    - tests/cron-reminder-2h.test.ts
    - tests/google-calendar-sync.test.ts
    - tests/payments-cancel-notices.test.ts
    - tests/driver-accept-email.test.ts

key-decisions:
  - "The calendar Car line follows the current assignment in any status (pending or accepted): the office calendar is office-only (96 D-07), the client-facing reminders wait for acceptance"
  - "Reminder routes keep their own small firstOf() helper for the PostgREST object-or-array embed instead of extending getAcceptedDriver (R11)"

requirements-completed: []

coverage:
  - id: D1
    description: "24 h reminder: confirmed + assigned, accepted current assignment only, Vehicle row with escaped fleet label, none without a vehicle"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/cron-reminder-24h.test.ts (23 cases incl. R11 replaced driver, pending assignment, <b> escape, S13 row present and absent)"
        status: pass
    human_judgment: false
  - id: D2
    description: "2 h reminder: assigned no longer skipped, other statuses skipped with not_confirmed_or_assigned, same vehicle rules"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/cron-reminder-2h.test.ts (23 cases)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Driver emails carry no vehicle: driver reminder (24 h and 2 h) and the driver cancel email"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/cron-reminder-24h.test.ts, tests/cron-reminder-2h.test.ts, tests/driver-accept-email.test.ts, tests/payments-cancel-notices.test.ts (select string and mail html asserted)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Calendar event description has the Car line right after Vehicle, omitted without a vehicle"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/google-calendar-sync.test.ts (select columns, Car line order, pending assignment, array embed, no-Car cases, escape)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Embedded select (driver_assignments with fleet_vehicles, bookings.driver_id) is accepted by the live PostgREST"
    requirement: STAT-05
    verification: []
    human_judgment: true
    rationale: "Unit tests mock the client; no Supabase MCP here. The fleet_vehicles embed relies on migration 113 / the driver_assignments.vehicle_id FK being live (plan 98-17 applies it); one live reminder dry run after deploy confirms the select"

duration: 12min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 14: Reminders, calendar and cancel read the fleet vehicle Summary

**The last server readers of the old free-text vehicle now read the fleet record: client reminders (24 h and 2 h, now also for assigned bookings) print the accepted driver's real car with an escaped Make Model, Colour, PLATE row, the office calendar event gets a "Car:" line, and the cancel path and driver emails carry no vehicle at all.**

## Performance

- **Duration:** about 12 min
- **Completed:** 2026-12-19
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files modified:** 10 (5 source, 5 test)

## Accomplishments

- `lib/email.ts`: `DriverInfo` is `{ name, email }`; `ReminderEmailBooking.driver_vehicle_info` is replaced by `vehicle_label`; the client "YOUR DRIVER" Vehicle row prints `escapeHtml(vehicle_label)` and is omitted without it, the Name row stays. `getAcceptedDriver` keeps its signature (the calendar still uses it for the unchanged driver line). The driver reminder template was not touched and prints no vehicle.
- `app/api/cron/reminder-24h/route.ts`: `.in('status', ['confirmed', 'assigned'])`; select embeds `driver_assignments!left(id, status, driver_id, created_at, released_at, drivers!inner(name, email), fleet_vehicles(make, model, color, plate))` plus `driver_id`; the driver and vehicle come from `pickCurrentAssignment(...)` and are used only when `status === 'accepted'`. Dedup via `logEmail`, time window, flag check and the quote-lead purge are untouched.
- `app/api/cron/reminder-2h/route.ts`: same select and rules; the skip is now `!['confirmed', 'assigned'].includes(status)` with reason `not_confirmed_or_assigned`.
- Both routes hand the driver reminder a copy of the reminder data with `vehicle_label` removed, so the 96 D-06 prohibition is enforced structurally and tested (the driver html must not match `Vehicle`, `E-Class` or the plate).
- `lib/google-calendar.ts`: `CalendarBooking.car_label`; `syncBookingToCalendar` computes it from the current assignment's fleet vehicle (any status) and the event description gets `Car: {label}` right after `Vehicle: {class}`; the select reads the embedded fleet assignment and `driver_id`, no free-text column. The existing accepted / awaiting acceptance driver line is unchanged. A vehicle change re-syncs through the 113 trigger (no code needed here).
- `lib/payments/cancel.ts`: the driver lookup selects `status, trip_token, drivers!inner(name, email)`; the cancel email is unchanged and prints no vehicle.
- `grep -rn vehicle_info lib/email.ts lib/google-calendar.ts lib/payments/cancel.ts app/api/cron` prints nothing.

## Task Commits

1. **Task 1 (tracer): 24 h client reminder shows the fleet vehicle and reaches assigned bookings** - `d2b057ba` (feat)
2. **Task 2: 2 h reminder follows the same rules** - `dd2b5b69` (feat)
3. **Task 3: calendar Car line and cancel path without the free-text column** - `d9665a48` (feat)

## Tracer gate

After Task 1 the tracer verify (`npx vitest run tests/cron-reminder-24h.test.ts`, automated only) was green (23 tests, plus `tests/driver-accept-email.test.ts` 44 more); expansion continued.

## Verification

- `npx vitest run tests/cron-reminder-24h.test.ts tests/cron-reminder-2h.test.ts tests/google-calendar-sync.test.ts tests/payments-cancel-notices.test.ts tests/payments-cancel.test.ts tests/driver-accept-email.test.ts` green (the five plan files: 247 tests; driver-accept-email also green).
- `npx eslint --quiet` on all changed files: clean. A `tsc --noEmit` run filtered to the changed files shows no errors.

## Deviations from Plan

**1. [Rule 3 - Blocking] Updated `tests/driver-accept-email.test.ts` (not in the plan's file list)**
- **Found during:** Task 1
- **Issue:** its `REMINDER_BOOKING` fixture typed the removed `driver_vehicle_info` field, which would be a new TypeScript error and no longer renders the Vehicle row.
- **Fix:** fixture now uses `vehicle_label: 'E-Class 1AB'` (same text, so the byte-identity SHA of the client reminder is unchanged and still passes) and the driver reminder test additionally asserts that label is not printed.
- **Files modified:** `tests/driver-accept-email.test.ts`
- **Commit:** `d2b057ba`

**2. [Process] Test names in the plan versus the layout of the client html**
- The client reminder already has a "Vehicle" row for the booked class in the details table, so the S13 test asserts the driver-section row by the fleet label text and by the count of Vehicle rows (one more with a label) rather than by the bare word.

No other deviations; the 98-06 function `sendDriverTripRemovedEmail` was not touched.

## Known Stubs

None.

## Threat surface

T-98-38 (HTML injection through vehicle fields): `escapeHtml` on the label, tested with `<b>` and `<i>` in colour and model. T-98-39 (car shown before acceptance or of a replaced driver): only an accepted current assignment feeds the client mail, tested for pending and for a released older assignment. No new endpoints or trust boundaries.

## PENDING for the orchestrator

- No migration in this plan. The reminders and the calendar select `fleet_vehicles(...)` embedded in `driver_assignments`; it needs migration 113 (and the `driver_assignments.vehicle_id` FK) live, which plan 98-17 applies. Until then a live run of these selects would fail, so deploy order is: 113 first, then this code. `ORCHESTRATOR_MCP_REQUIRED` only for that deploy-day check (one 24 h cron dry run or a manual reminder).

## Self-Check: PASSED

- Files modified exist and are committed; commits `d2b057ba`, `dd2b5b69`, `d9665a48` present in `git log`.
- `plan_head_before` / `plan_head_after` measured from the ledger: 3 commits.
