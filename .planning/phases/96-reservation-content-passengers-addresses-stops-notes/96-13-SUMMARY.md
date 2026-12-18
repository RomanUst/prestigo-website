---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 13
subsystem: calendar
tags: [calendar, office, gnet, reservation-content]
status: complete

requires:
  - phase: 96-03
    provides: "lib/reservation-display.ts (placeholder texts, formatBookedDuration, noteCaption, passengerDisplayName)"
  - phase: 96-08
    provides: "loadReservationContentSafe (office view of one booking, null on a failed read)"
provides:
  - "CalendarBooking.reservation and CalendarBooking.booked_minutes; booked_minutes added to the sync's booking select"
  - "Office calendar event of a GNet booking lists every passenger with every phone, name sign, duration and each note on its own labelled line, in UI-SPEC order, affiliate and unrecognised notes in full"
  - "GNet client, phone, email and event summary read 'Name not given' / 'Phone not given' / 'Email not given' instead of GNet Partner / unknown / noreply@gnet.local"
affects: [96-17, office-calendar]

actuals:
  tokens: 4000
  tasks: 2
  commits: 2
commits: 2
plan_head_before: 3ab17dd99ccde67d551f98f8bc783fca523954bf
plan_head_after: 72d7a4a7c04531922ba9a857e654903282021dda

key-files:
  modified:
    - lib/google-calendar.ts
    - tests/google-calendar-sync.test.ts

key-decisions:
  - "The combined 'Client notes:' line is dropped only when the reservation content has something to show (a passenger, a name sign or a note); an empty read keeps the line, so an old GNet booking without rows loses no text"
  - "The calendar has its own note order (trip, pickup, drop-off, stops by position, driver, affiliate, other), separate from sortNotesForDisplay's admin order; any scope outside the known list is written in the 'Other ({context or no context}) note:' form so unrecognised notes appear in full"
  - "Duration reads booked_minutes, falling back to hours x 60; no line when neither exists"
  - "Placeholder substitution applies to GNet bookings only; a site booking keeps its Client, Phone, Email lines and summary exactly"

requirements-completed: [RECV-04, NOTE-01]

coverage:
  - id: D1
    description: "GNet office calendar event lists all passengers with all phones and each partner note on its own labelled line, no combined Client notes"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/google-calendar-sync.test.ts#lists every passenger with every phone and each note on its own labelled line, without the combined Client notes"
        status: pass
    human_judgment: false
  - id: D2
    description: "Labelled lines follow the UI-SPEC order including name sign, duration, other-note context and each line only with content"
    requirement: "NOTE-01"
    verification:
      - kind: unit
        ref: "tests/google-calendar-sync.test.ts#writes the labelled block in the UI-SPEC order"
        status: pass
    human_judgment: false
  - id: D3
    description: "A failed or null content read never blocks the sync; the event keeps the existing fields; site bookings never read the content and keep Client notes"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/google-calendar-sync.test.ts#a null content still writes the event with the existing fields and the sync succeeds"
        status: pass
    human_judgment: false
  - id: D4
    description: "GNet placeholders read honestly in client, phone, email and summary; partner text stays plain text"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/google-calendar-sync.test.ts#shows GNet storage placeholders as honest not given text in the summary and the lines"
        status: pass
    human_judgment: false
---

# Phase 96 Plan 13: Office calendar reservation lines Summary

**The office Google Calendar event of a GNet booking now carries the full reservation on labelled plain-text lines (every passenger with every phone, name sign, duration, each note including the affiliate note), read through `loadReservationContentSafe`, with honest "not given" placeholders in place of GNet storage dummies.**

## Performance

- **Tasks:** 2 (1 tracer, 1 auto), both TDD (RED observed before GREEN)
- **Files modified:** 2 (`lib/google-calendar.ts`, `tests/google-calendar-sync.test.ts`)
- **Commits:** `dcef2cc0` (Task 1 tracer), `72d7a4a7` (Task 2)

## Accomplishments

- Tracer: sync selects `booked_minutes`, calls `loadReservationContentSafe(bookingId)` only for `booking_source === 'gnet'`, passes `reservation` to `buildCalendarEvent`, which writes `Passengers ({N}):` with `- {name}, {phones}` lines and one line per note, and drops the combined `Client notes:` text. Null content (failed read) writes the event with the existing fields.
- Order and formats: Passengers, Name sign, Duration, Trip, Pickup, Drop-off, Stop n, Driver, Affiliate, Other. N is the larger of the booking passenger count and the rows. A passenger without name or phones reads `- Name not given, Phone not given`. Other notes read `Other ({context or no context}) note: ...`.
- GNet client name, phone, email and the summary client label go through `clientNameDisplay` / `clientPhoneDisplay` / `clientEmailDisplay`. Site bookings are untouched.
- Partner text is written verbatim as plain text (test with `<b>` and `<script>`).

## Task Commits

1. Task 1 (tracer): `dcef2cc0` feat(96-13): office calendar lists GNet passengers and notes on labelled lines
2. Task 2: `72d7a4a7` feat(96-13): calendar order, name sign, duration, other-note context, honest placeholders

## Verification

- `npx vitest run tests/google-calendar-sync.test.ts tests/booking-status-parity.test.ts`: 67 passed (google-calendar-sync: 50 passed, 14 new).
- `npx tsc --noEmit`: no error in `lib/google-calendar.ts`; total 25 errors, all in `tests/`, same as baseline.
- `npx eslint --quiet lib/google-calendar.ts tests/google-calendar-sync.test.ts`: clean.
- No hard-coded prices added. The project `verify` skill was not invoked as a separate step; its components (tsc, lint, related tests, price grep) were run directly as listed above.
- Acceptance: `loadReservationContentSafe(` and `Passengers (` present in `lib/google-calendar.ts`; null-content and site-booking cases and the full line order and `Other (DISPATCH, no context) note:` assertions are in the test file.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Empty reservation content would have erased Client notes**
- **Found during:** Task 2 (design of the "with reservation content" condition)
- **Issue:** Treating any non-null `reservation` as "has content" would drop `Client notes:` for an old GNet booking with no passenger or note rows (the loader returns an empty object, not null), losing its only note text.
- **Fix:** The labelled block replaces `Client notes:` only when the content has a passenger, a name sign or a note (`hasReservationContent`). Covered by a test.
- **Files modified:** `lib/google-calendar.ts`, `tests/google-calendar-sync.test.ts`
- **Commit:** `72d7a4a7`

**Total deviations:** 1 auto-fixed (1 bug). **Impact:** none on scope; stays within D-07.

## Notes for the orchestrator

- `booked_minutes` is now in the sync's `bookings` select. It exists after migration 109 (96-06 live apply); the code must deploy after that migration, which is already the order for the phase.
- Interpretation: the plan's behavior text "context 'DISPATCH, no context'" is covered literally (a context of that exact text is written as given) and the missing-context fallback reads `Other (no context) note:`.
- Stub scan: none. Threat flags: none (T-96-38 accepted, T-96-39 mitigated by `loadReservationContentSafe` returning null plus a defensive try/catch in the sync).

## Self-Check: PASSED

- `lib/google-calendar.ts` and `tests/google-calendar-sync.test.ts` exist; commits `dcef2cc0` and `72d7a4a7` found in `git log`.
