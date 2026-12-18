---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 11
subsystem: ui
tags: [driver, trip-sheet, cabinet, access-control, security]
status: complete

requires:
  - phase: 96-03
    provides: "lib/reservation-display.ts (placeholder texts, phoneHintText, passengerCountLabel, leadPassengerLabel)"
  - phase: 96-08
    provides: "loadDriverReservationContent (1-hour phone gate, fail-closed view)"
provides:
  - "TripScreenForToken: no client phone column; passenger data only through loadDriverReservationContent, after the view-state branches"
  - "TripScreen: PassengerList (replaces PassengerRow), trip.reservation prop (replaces passengerPhone), server-computed lead label with +N on the card"
affects: [96-12, 96-13, 96-17, driver-screens]

actuals:
  tokens: 30000
  tasks: 2
  commits: 1
commits: 1
plan_head_before: 404f1802838abd0a466fc26251e4564e48d31887
plan_head_after: aeeb29a62109f8a52e0432483a978f84930b4bcc

key-files:
  modified:
    - app/(internal)/driver/trip/[token]/TripScreenForToken.tsx
    - app/(internal)/driver/trip/[token]/TripScreen.tsx
    - tests/driver-trip-screen.test.tsx
    - tests/driver-trip.test.ts
    - tests/driver-cabinet-ride-detail.test.tsx
    - tests/admin-booking-tour-display.test.tsx

key-decisions:
  - "TripScreenProps.trip keeps passengerName as the server-computed card label (lead + ' +N', or the booking name through clientNameDisplay on a loader failure); the full view travels as trip.reservation"
  - "On a loader failure the block shows the booking's lead name, the role=status line and nothing else (no count, no hint, no number)"
  - "Per-passenger 'Phone not given' and the bottom 'No phone number was given' line can both show when nobody has a number inside the window"
  - "special_requests / clientNotes left untouched here; the driver notes rows belong to plan 96-17"

requirements-completed: [RECV-04]

duration: 25min
completed: 2026-12-17
---

# Phase 96 Plan 11: Driver trip sheet passengers and phone gate Summary

**The trip sheet and the cabinet ride page now show every passenger, the exact name sign and the count, and hold a phone number (with its own SMS and call button) only from pickup - 1 h; before that the markup and the page props contain no number at all.**

## Accomplishments

- `TripScreenForToken` dropped `client_phone` from `TRIP_SELECT` and the row type. After the ended/completed branches it calls `loadDriverReservationContent({ bookingId, nowMs })` and passes the result as `trip.reservation`. The card label is computed there: `leadPassengerLabel` when the load worked, else `clientNameDisplay` of the booking name.
- `TripScreen`: `PassengerList` (`driver-passengers`) with a `Passengers` caption plus count, a bordered name-sign box (`driver-name-sign`, `pre-wrap`, `overflowWrap: anywhere`, never truncated), one block per passenger, one row per number (number then SMS then call, `iconButtonStyle` 48px, `data-driver-focus`, aria-labels `Message/Call {name}, {number}` or `{number}` only). `phones` is read only when the key exists. Exactly one line below the list: load-failed (`role="status"`), no-phone, or `driver-phone-hint`. No new timer; the existing 30 s refresh unlocks the numbers.
- Tests: fake-clock pair over the real loader (pickup - 61 min: no digit in the props or markup, no `tel:`/`sms:`, hint shown; - 59 min: both numbers and links), site booking through one synthetic passenger, null pickup, loader failure, ended/completed/reassigned/declined/invalid links never query the content tables, select-string has no phone column, cabinet ride passes `reservation` and the lead label, name sign, partial/empty states, hostile text, 320px wrap style assertions.

## Task Commits

1. **Tasks 1 and 2 (tracer + completion, one commit)** - `aeeb29a6` (security)

## Verification

- `npx vitest run` on driver-trip-screen, driver-trip, driver-cabinet-ride-detail, driver-reservation-gate, admin-no-hardcoded-colors, driver-trip-cash, admin-booking-tour-display, driver-cabinet-isolation, driver-cabinet-security, driver-trip-step, driver-trip-progress, reservation-content, driver-no-show: 13 files, 514 tests, all pass.
- `npx tsc --noEmit`: 25 errors, the baseline, all in `tests/`; none added.
- `npx eslint --quiet` on both source files and three test files: clean. No euro amounts, no hex colours, no secrets. Verify skill: PASS (browser check skipped: needs a live token and database, which this executor does not have).

## Deviations from Plan

**1. [Rule 3 - Blocking] `tests/admin-booking-tour-display.test.tsx` updated (not in files_modified)**
- Its `TripScreenProps` fixture used `passengerPhone`, which no longer exists. Replaced by `reservation: { ok: false }`; nothing else changed.

**2. [Judgment] Both tasks in one commit**
- PassengerList, the name sign, hints and the fail-closed state are one component in one file; splitting the diff by task was not meaningful, so one `security(96-11)` commit holds both.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-96-32, T-96-33, T-96-34 mitigated and pinned by tests).

## For the orchestrator

- `TripScreenForToken` still selects `special_requests` and passes it as `clientNotes` (the old `Notes from the client` row). For a GNet booking that text can carry office-only lines; plan 96-17 replaces it with the loader's driver-visible notes. Until 96-17 lands, that row is the remaining raw-client-text exit on this screen.
- No migration or live-database step in this plan.

## Self-Check: PASSED

- Commit aeeb29a6 present on `docs/96-context`; all modified files present; summary written.
