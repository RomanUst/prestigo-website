---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 05
subsystem: email
tags: [email, driver, privacy, security]
status: complete

requires:
  - phase: 94-driver-cabinet
    provides: "cabinet offer email and offer-notify pass-through"
provides:
  - "Five driver emails (assignment, accepted, 24 h and 2 h reminders, cabinet offer) with date, time, route, fee and reference only"
  - "DRIVER_APP_LINE / driverAppLineHtml() in lib/email.ts: the one closing line under the details"
affects: [96-06, 96-08, driver-cabinet]

actuals:
  tokens: 21200
  tasks: 3
  commits: 3
commits: 3
plan_head_before: 36159fbcd8eec3e39e576fa15ab43c0878d4e78f
plan_head_after: 5f361485a98d39dc85b79c30c7edc810631e836a

tech-stack:
  added: []
  patterns:
    - "Types no longer carry client fields (DriverAssignmentEmailData, DriverTripDetails, DriverAcceptedEmailData, DriverCabinetOfferEmailData, ReminderEmailBooking), so a re-add fails to compile"
    - "Tests pass the removed fields through an `as object` spread to prove a stale caller still renders nothing"

key-files:
  created: []
  modified:
    - lib/email.ts
    - lib/driver-accept-email.ts
    - app/api/admin/bookings/[id]/assign/route.ts
    - app/api/cron/reminder-24h/route.ts
    - app/api/cron/reminder-2h/route.ts
    - tests/driver-accept-email.test.ts
    - tests/driver-cabinet-assign-email.test.ts
    - tests/cron-reminder-24h.test.ts
    - tests/cron-reminder-2h.test.ts
    - tests/fixtures/driver-assignment-email-golden.json
    - tests/email-trip-route.test.ts
    - tests/email-reply-to.test.ts

key-decisions:
  - "The Vehicle row stays in the accepted and offer emails: the plan removes only passenger, phone, counts, flight and notes"
  - "ReminderEmailBooking drops client_first_name, client_last_name and client_phone: the client reminder builder reads none of them"
  - "The golden fixture keeps two cases (full, bare); the notes cases (noFeeNotes, feeNotes) are gone because notes no longer exist on the type"
  - "The driver reminder does not gain stop or landing rows: it never had them, the plan only keeps what exists"

requirements-completed: [RECV-04, NOTE-02]

coverage:
  - id: D1
    description: "Assignment, accepted, 24 h/2 h reminder and cabinet offer emails carry no client name, phone, notes, passenger/luggage count or flight; subjects carry reference, date and time only"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/driver-accept-email.test.ts#96-05 assignment email carries date, route and fee only (golden HTML)"
        status: pass
      - kind: unit
        ref: "tests/driver-accept-email.test.ts#96-05 driver reminder emails carry no client data"
        status: pass
      - kind: unit
        ref: "tests/driver-cabinet-assign-email.test.ts#carries no passenger name or row"
        status: pass
    human_judgment: false
  - id: D2
    description: "The closing line 'Passenger details are in the app. Phone numbers appear one hour before pickup.' appears once in each of the five emails"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/driver-accept-email.test.ts#keeps the reference, date, time, pickup, drop-off and fee and adds the app line once"
        status: pass
    human_judgment: false
  - id: D3
    description: "The accept-email loader, assign route and both crons no longer select or pass client data to driver emails"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/driver-accept-email.test.ts#never selects a client contact or note column"
        status: pass
      - kind: unit
        ref: "tests/cron-reminder-24h.test.ts#the bookings query no longer selects the client name or phone"
        status: pass
      - kind: unit
        ref: "tests/cron-reminder-2h.test.ts#the bookings query no longer selects the client name or phone"
        status: pass
    human_judgment: false
  - id: D4
    description: "Client reminder emails are byte-identical to before (24 h and 2 h SHA-256 captured before the change)"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/driver-accept-email.test.ts#the client %s reminder is byte-identical to before this change"
        status: pass
    human_judgment: false
  - id: D5
    description: "Hostile values in kept fields (address) render as escaped text"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/driver-accept-email.test.ts#a hostile address still renders as escaped text"
        status: pass
    human_judgment: false

duration: 20min
completed: 2026-12-17
---

# Phase 96 Plan 05: Driver emails without client data Summary

Every email to a driver (assignment, accepted, 24 h and 2 h reminders, cabinet offer) now carries only the reference, date and time, route (pickup, drop-off, stops, landing), vehicle where it was shown, and the fee, plus one line pointing to the app. No client name, phone, notes, passenger or luggage count or flight, for every booking source.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 (tracer) | Assignment email (and shared accepted-email rows): date, route, fee, app line | 5fc12f37 |
| 2 | Accepted email loader, 24 h / 2 h driver reminders, both crons | ae392773 |
| 3 | Cabinet offer email drops the first name | 5f361485 |

## What changed

- `lib/email.ts`: client fields removed from `DriverAssignmentEmailData`, `DriverTripDetails`, `DriverAcceptedEmailData`, `DriverCabinetOfferEmailData` and `ReminderEmailBooking`; `driverTripDetailsRows` lost the Passenger, Passenger Phone, Passengers, Luggage, Flight and Notes rows; `buildDriverReminderHtml` lost its PASSENGER section; `driverAppLineHtml()` adds the closing line (muted style already used by the templates) under the details of all five emails. Every remaining dynamic value still goes through `escapeHtml`.
- `lib/driver-accept-email.ts`: the join selects and passes no client column.
- `app/api/admin/bookings/[id]/assign/route.ts`: both email call sites drop the removed fields; the booking select no longer reads `client_first_name`, `client_last_name`, `client_phone`, `special_requests`.
- Both cron routes no longer select or pass `client_first_name`, `client_last_name`, `client_phone`.
- Golden fixture regenerated: diff against the old one is only the two removed rows, one removed blank line and the added line.

## Verification

- `npx vitest run` on driver-cabinet-assign-email, driver-cabinet-offers, driver-accept-email, cron-reminder-24h, cron-reminder-2h, email-trip-route, email-reply-to, admin-assignment, driver-offer, admin-bookings-status-gates: 10 files, 249 tests, all pass.
- `npx tsc --noEmit`: 25 errors, all pre-existing in `tests/` (baseline unchanged); none in the touched lib/app files.
- `npx eslint --quiet` on all touched source and test files: clean.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Two test fixtures outside the plan's file list needed the new types**
- **Found during:** Task 1 and Task 2
- **Issue:** `tests/email-trip-route.test.ts` pins SHA-256 hashes of the assignment and accepted driver emails and builds `DriverAssignmentEmailData`/`DriverAcceptedEmailData` literals; `tests/email-reply-to.test.ts` builds the same literals. Removing the fields broke the hash test and added a tsc error (26 vs baseline 25).
- **Fix:** removed the dropped fields from the literals and re-captured the `assign` and `accepted` hashes (the `status` and `client` hashes are untouched). Same assertion semantics.
- **Files modified:** tests/email-trip-route.test.ts, tests/email-reply-to.test.ts
- **Commit:** 5fc12f37, ae392773

**2. [Rule 3 - Blocking] The accepted-email tests had to change in Task 1**
- **Found during:** Task 1
- **Issue:** the accepted email shares `driverTripDetailsRows` with the assignment email, so removing the rows in Task 1 changed the accepted email at once. Its tests (which asserted the passenger rows) had to move to the new behaviour in the Task 1 commit to keep every commit green; Task 2 then removed the fields from the accepted type and loader.
- **Commit:** 5fc12f37

No other deviations. The plan's `tdd="true"` RED step was not committed separately: tests and code were changed together per task and each task commit is green.

## Known Stubs

None.

## Threat Flags

None. This plan only removes data from an outbound channel (T-96-12, T-96-13, T-96-14 mitigated: fields removed from types and builders, absence asserted with hostile values, `escapeHtml` kept).

## Notes for the orchestrator

- Pre-existing failures in tests/email-policy-block.test.ts, BookingsTable.test.tsx and webhooks-stripe-payments.test.ts were not touched and not run.
- No migration, no live database access, no email sent.
- The driver reminder never showed stops or landing rows and still does not (out of scope for this plan).

## Self-Check: PASSED

- Files modified all exist; commits 5fc12f37, ae392773, 5f361485 present in `git log`.
