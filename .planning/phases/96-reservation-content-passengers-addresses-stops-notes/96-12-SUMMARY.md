---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 12
subsystem: ui
tags: [driver, accept-page, cabinet, access-control, security]
status: complete

requires:
  - phase: 96-03
    provides: "lib/reservation-display.ts (placeholder texts, phoneHintText, noteCaption)"
  - phase: 96-08
    provides: "loadDriverReservationContent (1-hour phone gate, note filter, fail-closed view)"
provides:
  - "Legacy accept page (driver/response) reads passengers, phones and notes only through loadDriverReservationContent"
  - "Accept page ends the phone window with the trip: missing or terminal booking returns InvalidTokenView before the loader runs"
  - "firstNameOf returns 'Name not given' for blank, GNet and Partner values"
affects: [96-13, 96-17, driver-screens]

actuals:
  tokens: 14000
  tasks: 2
  commits: 2
commits: 2
plan_head_before: a74c9595407d07c269be26c3bdb848a488c153c5
plan_head_after: 4f894e9ee7645a9e4cf531e58ba17b1466beacc3

key-files:
  modified:
    - app/(internal)/driver/response/page.tsx
    - lib/driver-cabinet/format.ts
    - tests/driver-cabinet-format.test.ts
  created:
    - tests/driver-response-page.test.tsx

key-decisions:
  - "Pre-window and no-number lines mirror the trip sheet: no number at all -> NO_PHONE_TEXT; numbers stored but locked -> one hint row; window open with numbers -> one Phone row per number, 'Phone not given' for a passenger without one"
  - "On a loader failure the grid keeps Date, Time, From, To and Price and shows one Passenger row with LOAD_FAILED_TEXT; no Phone or note row"
  - "Note value cells use pre-wrap and overflowWrap anywhere; the page's own labelStyle/valueStyle are reused, no new colour"

requirements-completed: [RECV-04, NOTE-02]

duration: 15min
completed: 2026-12-17
---

# Phase 96 Plan 12: Driver accept page and cabinet name placeholders Summary

**The legacy accept page no longer selects client name, phone or special_requests; passengers, phones (only from pickup - 1 h until the trip ends) and driver-visible notes come from the gated loader, and the cabinet lists say "Name not given" instead of GNet / Partner.**

## Accomplishments

- `app/(internal)/driver/response/page.tsx`: booking select is now `pickup_date, pickup_time, origin_address, destination_address, amount_czk, status`. Right after the fetch, a missing booking or one in `TERMINAL_STATUSES` (completed, cancelled, no_show) returns `InvalidTokenView`, before `loadDriverReservationContent({ bookingId, nowMs })` is called (clock read in a named `currentTimeMs` helper). Rows: one `Passenger` per passenger (name or `Name not given`), `Phone` rows per number only when the passenger object carries `phones`, else the unlock hint or the no-phone line; one row per driver-visible note captioned by `noteCaption(scope, stopPosition, 'driver')`; the `Price` row and the accept/decline island are untouched.
- `lib/driver-cabinet/format.ts`: `firstNameOf` returns `NAME_NOT_GIVEN` for a non-string, blank, `GNet` or `Partner`; trim and 60-character cut unchanged. No select added under `lib/driver-cabinet`.
- Tests: new `tests/driver-response-page.test.tsx` (select string has no contact column and has `status`; page source never names a contact column; ended-trip cases for completed, cancelled and no_show with zero loader calls; missing booking; two passengers with numbers; hint before the window; no-phone line; partial `Phone not given`; site booking through one synthetic passenger; fake-clock boundary over the real loader at pickup - 61 and - 59 min; captioned notes and no `Notes` row; affiliate, switched-off, unknown-scope and GNet special_requests never render; markup in a note body stays text; `{ ok: false }` and a real-loader database failure render no number or note). `tests/driver-cabinet-format.test.ts` gained the GNet/Partner/blank cases.

## Task Commits

1. **Task 1 (tracer): accept page through the gated loader** - `2437d6e6` (security)
2. **Task 2: firstNameOf placeholders** - `4f894e9e` (security)

## Verification

- `npx vitest run` on tests/driver-cabinet-*.test.*, driver-response-page, driver-reservation-gate, driver-trip-screen: 24 files, 672 tests, all pass. Plan's own commands (driver-response-page + driver-reservation-gate; driver-cabinet-format + offers + offers-ui + security) pass.
- `npx tsc --noEmit`: 25 errors, the baseline, all in `tests/`; none added.
- `npx eslint --quiet` on the page, `format.ts` and both new/changed tests: clean. No euro amounts, no hex colours, no secrets.
- Tracer gate: verified end to end by the fake-clock test over the real loader (no digit in the markup at pickup - 61 min, both numbers at pickup - 59 min) before the second task.
- Browser check skipped: the page needs a live token and database, which this executor does not have.

## Deviations from Plan

None - plan executed as written. One judgment: the closed-window Phone row is skipped when no passenger has a number; the single no-phone line covers it (matches the trip sheet).

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-96-35, T-96-36, T-96-37, T-96-53 mitigated and pinned by tests).

## For the orchestrator

- No migration or live-database step in this plan.
- A booking row that is missing or terminal now shows the "link expired" view on the accept page (previously a missing booking rendered a card without a grid). Intended by D-05.

## Self-Check: PASSED

- Commits 2437d6e6 and 4f894e9e present on `docs/96-context`; all four files present; summary written.
