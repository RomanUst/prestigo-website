---
phase: 96-reservation-content-passengers-addresses-stops-notes
verified: 2026-12-17T17:40:00Z
status: gaps_found
score: 7/8 must-haves verified
covered_files:
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-01-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-01-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-02-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-02-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-03-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-03-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-04-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-04-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-05-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-05-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-06-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-06-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-07-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-07-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-08-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-08-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-09-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-09-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-10-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-10-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-11-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-11-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-12-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-12-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-13-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-13-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-14-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-14-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-15-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-15-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-16-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-16-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-17-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-17-SUMMARY.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-18-PLAN.md
  - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-18-SUMMARY.md
  - app/(internal)/driver/response/page.tsx
  - app/(internal)/driver/trip/[token]/TripDetails.tsx
  - app/(internal)/driver/trip/[token]/TripScreen.tsx
  - app/(internal)/driver/trip/[token]/TripScreenForToken.tsx
  - app/api/admin/bookings/[id]/assign/route.ts
  - app/api/admin/bookings/[id]/notes/route.ts
  - app/api/admin/bookings/dispatch/route.ts
  - app/api/admin/bookings/route.ts
  - app/api/cron/reminder-24h/route.ts
  - app/api/cron/reminder-2h/route.ts
  - app/api/gnet/farmin/route.ts
  - components/admin/BookingChangeHistory.tsx
  - components/admin/BookingDetailPanel.tsx
  - components/admin/BookingsTable.tsx
  - components/admin/TripRouteSection.tsx
  - components/admin/bookingTypes.ts
  - components/admin/dispatch/BoardCard.tsx
  - components/admin/gnet/GnetBookingBits.tsx
  - lib/booking-stops.ts
  - lib/driver-accept-email.ts
  - lib/driver-cabinet/format.ts
  - lib/email.ts
  - lib/gnet-farmin-schema.ts
  - lib/gnet-geo.ts
  - lib/gnet-price-deliver.ts
  - lib/gnet-reservation-content.ts
  - lib/google-calendar.ts
  - lib/reservation-content.ts
  - lib/reservation-display.ts
  - scripts/backfill-gnet-content.ts
  - supabase/migrations/109_gnet_reservation_content_writers.sql
covered_digest: "v2:sha256:8171ba4f4926f36dee32b7a37fd2966da0dd956b40bbb12ecaf7a6c48f67d151"
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "The office's per-note 'show to driver' decision (D-08) and the rule that nothing unrecognised reaches the driver by default (D-10) hold across a partner UPDATE"
    status: failed
    reason: "gnet_write_content upserts notes by (booking, scope, stop position) and on conflict replaces body and context but never touches visible_to_driver (migration 109 line 198; the header and smoke token switch_kept pin it as intended). The decision therefore follows the slot, not the text. (1) The merged 'other' note: office switches it ON after reading it; a later UPDATE adds a note with another unknown context; it lands in the same row, stays ON and reaches the driver unreviewed. (2) Stop shift: office hides 'Stop 2 note'; partner removes stop 1; the old stop-2 text moves into slot stop/1 which is ON; the hidden text is shown to the driver. (3) A note left out of one UPDATE is deleted and, when sent again, is re-inserted with the default ON for visible scopes. Migration 109 is already live, so the fix is a follow-up migration 110. This is review finding CR-01."
    artifacts:
      - path: "supabase/migrations/109_gnet_reservation_content_writers.sql"
        issue: "ON CONFLICT ... DO UPDATE SET body, context only (line 198): visible_to_driver survives a change of text; no re-default when the body differs; deleted-then-resent notes come back ON"
      - path: "lib/gnet-reservation-content.ts"
        issue: "Merges every unrecognised-context note and every commentsForDispatcher into the single 'other' row (lines 279-318), so unrelated later text inherits an earlier ON decision"
    missing:
      - "Migration 110 re-creating gnet_write_content so the visibility decision follows the text: keep visible_to_driver only when the incoming body equals the stored body, else fall back to the safe default (false for 'other' and affiliate); also treat a body the office hid on this booking as hidden when it re-appears in another slot or after a delete"
      - "Smoke tokens and tests for the three paths (changed text in 'other', stop shift, remove-and-resend)"
      - "Optionally one row per unrecognised note so the office can switch them separately"
deferred: []
human_verification:
  - test: "Send one GNet test reservation (robot or manual payload) with three passengers (two phones on one), one intermediate stop, an airport pickup with airline and flight, an hourly run of 2 h 30 min, and every note context (DRIVER, AFFILIATE, an unknown context, none, stop/pickup/drop-off/trip special instructions, name sign). Open it in the admin booking view and compare with the stored booking_passengers, booking_location_parts, booking_stops and booking_notes rows"
    expected: "All passengers with every phone, the count and name sign show in admin; address parts open under Origin, Destination and each stop; airport line shows; stops are in the order sent; '2 h 30 min' shows with 'Priced as 3 h'; each note sits in its own captioned field; the affiliate note and unknown-context notes are office only with switches OFF"
    why_human: "Needs the deployed app and a real GNet payload; assumptions A1, A3, A5 of 96-VALIDATION.md are about the real robot shape (notably which context carries the driver note)"
  - test: "Compare the stored distance and starting price of a one-stop trip with the same route on Google Maps"
    expected: "Distance includes the detour through the stop, in the order sent"
    why_human: "Needs live Google Routes (assumption A2); the code path (intermediates in gnet-geo.ts and the gnet.price job) is covered by tests only"
  - test: "As the assigned driver on a real phone, open the cabinet ride and the trip sheet for a GNet booking before and after pickup minus 60 minutes"
    expected: "Before the window: names, name sign, count, notes, stops, airport lines, booked duration, a hint with the unlock time, no phone number and no call/SMS action. From pickup minus 60 min: every number with its own tel: and sms: action. A reservation with no number shows 'contact the office'. Affiliate and switched-off notes never appear"
    why_human: "D-05 on a real device; the server-side gate and the 30 s refresh are covered by tests but not by a device"
  - test: "Run post-deploy steps P1 to P5 of 96-14-LIVE-APPLY.md right after the production deploy and flip POST_DEPLOY and CLEAR_LEGACY to done"
    expected: "legacy_text_after=0 and content_missing_after_deploy=0 for open GNet bookings"
    why_human: "Orchestrator action that depends on the production deploy; today production has no open GNet booking (BACKFILL_ROWS=0)"
  - test: "Decide the open review warnings WR-01 (phone window ignores the stored pickup time zone), WR-02 (no loader-side end or time cap of the phone window), WR-03 (accept page does not check that the assigned driver is still the booking driver), WR-07 (erasure cannot find passengers 2..n) and WR-08 (partner text goes unescaped into the Google Calendar description) - fix with migration 110 / a gap-closure plan or record as deferred"
    expected: "Each has an explicit disposition in 96-REVIEW-DISPOSITION.md (all 20 findings are still 'open')"
    why_human: "Owner decision on privacy scope and timing; none of them breaks a roadmap success criterion on its own"
---

# Phase 96: Reservation Content - Passengers, Addresses, Stops & Notes Verification Report

**Phase Goal:** Dispatch and the driver see everything the partner sent - every passenger, structured addresses, ordered stops, the booked duration of an hourly trip and each note in its own field.
**Verified:** 2026-12-17T17:40:00Z
**Status:** gaps_found
**Re-verification:** No - initial verification

The codebase delivers the five roadmap success criteria and the locked privacy decisions D-05 and D-06 on the paths exercised by tests. One locked-decision defect remains that breaks D-08/D-10 on the UPDATE path (CR-01 of the code review), and it is already in production SQL (migration 109, applied 2026-12-17), so it needs a follow-up migration 110. The goal is therefore not fully achieved until that is closed.

## Goal Achievement

### Observable Truths

| #   | Truth | Status | Evidence |
| --- | ----- | ------ | -------- |
| 1 | SC1: every passenger (first name, last name, each phone), the count and the name sign are shown in the admin booking view and to the assigned driver in the cabinet and on the trip sheet (RECV-04) | VERIFIED | `lib/gnet-reservation-content.ts` `passengersOf`/`phonesOf` keep up to 50 passengers and 10 phones each (middleName and `phones[]` accepted by `lib/gnet-farmin-schema.ts`); `gnet_write_content` writes `booking_passengers` (migration 109 L78-93); farmin route builds content at L355 and passes it to the intake RPC and to `applyUpdate` (L418). Readers: `loadOfficeReservationContent` -> admin list/dispatch routes -> `GnetBookingBits`/`BookingDetailPanel`; `loadDriverReservationContent` -> `TripScreenForToken` (used by the trip sheet and `driver/(cabinet)/rides/[assignmentId]/page.tsx`) -> `TripScreen` (name sign at L968-1005, tel:/sms: at L1080-1083). Tests pass: reservation-content, driver-trip-screen, gnet-notes-block, booking-detail-panel (913 tests over the 23 phase files) |
| 2 | SC2: pickup, drop-off and each stop show address parts (line, city, state, postcode, country); an airport leg shows airport code, airline, flight number (RECV-05) | VERIFIED | `partsOf` in the mapper; `booking_location_parts` and the new `booking_stops` columns written by the writer (L96-153); admin disclosure under Origin/Destination/stop in `TripRouteSection`/`GnetBookingBits`; driver airport line via `airportLine` in the loader. tests/gnet-address-parts.test.tsx, trip-route-section.test.tsx, gnet-reservation-content.test.ts green |
| 3 | SC3: intermediate stops shown in the order sent to dispatch and the driver, and counted in stored distance and starting price (RECV-06) | VERIFIED (real-route check is human) | Stops stored by position 1..20, no waiting fee (L124-153). Price: `lib/gnet-geo.ts` passes `intermediates` to Google Routes, `lib/gnet-price-deliver.ts` L249-264 builds them from `raw_payload.locations.stops` in order and gives up (never guesses) when a stop cannot be placed; QUOTE path in farmin route L118-127. tests/gnet-geo, gnet-price-deliver, gnet-farmin green. Compared with Google Maps: pending (human item 2) |
| 4 | SC4: an hourly reservation shows its booked duration to dispatch and to the driver (RECV-07) | VERIFIED | `bookedMinutesOf` (HOURLY only, truncated, capped 10080) -> `bookings.booked_minutes` (migration 109 L49-50, writer L203-211); admin `BookingDetailPanel` L139-142 shows "2 h 30 min" with a "Priced as N h" helper; driver `TripScreenForToken` L103-105 shows stored minutes, falling back to hours*60; calendar too |
| 5 | SC5: trip, pickup, drop-off and each stop note appear each in its own field; driver note visible to the driver in the cabinet and on the trip sheet; affiliate note only to the office (NOTE-01, NOTE-02) | VERIFIED (default flow) | `notesOf` maps each source to its own scope (trip, pickup, dropoff, stop 1..n, driver, affiliate, other, name_sign); DB CHECK `booking_notes_affiliate_hidden_check` forces affiliate hidden; driver loader filters `visible_to_driver = true` and `scope <> 'affiliate'` in the query and again in code and returns a three-key literal; admin PATCH `/api/admin/bookings/[id]/notes` toggles per note with audit and no switch on affiliate/name sign. tests/admin-booking-notes, gnet-notes-block, driver-reservation-gate green. Does NOT hold across a partner UPDATE - see truth 8 |
| 6 | D-05: passenger phones are visible to the driver only from pickup minus 1 h, enforced server side, for all bookings | VERIFIED | `loadDriverReservationContent` computes the pickup instant itself and omits the `phones` key before the window; null pickup stays closed; any read error returns `{ok:false}`. Grep: no driver surface (`app/(internal)/driver`, `lib/driver-cabinet`, `app/api/driver`) selects `client_phone`, `special_requests`, `raw_payload`, passengers or notes outside the loader. tests/driver-reservation-gate.test.ts green. Weaknesses recorded as WR-01/02/03 (time zone, end of window, replaced driver on accept page), none a leak on the paths the phase targets |
| 7 | D-06 / D-07: all five driver emails carry only date, time, route, vehicle, fee and reference; the office calendar keeps full data on labelled lines | VERIFIED | `lib/driver-accept-email.ts` and the driver email blocks in `lib/email.ts` carry no client columns; both reminder crons no longer select them; calendar description in `lib/google-calendar.ts` lists all passengers, name sign, duration and each note on labelled lines. tests/driver-accept-email, driver-cabinet-assign-email, cron-reminder-24h/2h, google-calendar-sync green. Calendar HTML escaping is WR-08 |
| 8 | D-08 / D-10: the office's per-note decision survives a partner UPDATE without exposing unreviewed or hidden text; unrecognised notes never reach the driver by default | FAILED | `supabase/migrations/109_gnet_reservation_content_writers.sql` L195-198: `ON CONFLICT (...) DO UPDATE SET body = EXCLUDED.body, context = EXCLUDED.context` leaves `visible_to_driver` as the office set it, keyed by slot. Smoke token `switch_kept` (96-01-smoke-109.sql L113-129) deliberately asserts that a changed body keeps the flag. Consequently an ON decision on the merged `other` row, or on a stop slot that a stop removal shifts, applies to different text. Confirmed by reading the SQL and the mapper (`other` merges all unknown-context notes, L279-318); not reproduced against the live database (not touched) |

**Score:** 7/8 truths verified (0 present, behavior-unverified)

### Deferred Items

None. No later milestone phase covers this defect: Phase 99 reworks partner UPDATE but would write through this same writer.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `supabase/migrations/109_gnet_reservation_content_writers.sql` | writer, columns, intake call, erasure | VERIFIED (with gap 8) | Applied live (96-06-LIVE-APPLY.md, md5 of the three function bodies equals the file, SMOKE_OK_109 with 18 tokens, grants service_role only, cleanup counts 0) |
| `lib/gnet-reservation-content.ts` | pure payload to content mapper | VERIFIED | 348 lines, used by farmin route and backfill |
| `lib/gnet-farmin-schema.ts` | widened schema, unsafe-text stripping | VERIFIED | IN-01 (`__proto__`) is fragile, not exploitable |
| `lib/reservation-content.ts` | driver (gated) and office loaders | VERIFIED | Used by trip sheet, accept page, admin list, dispatch, calendar |
| `lib/reservation-display.ts` | window, placeholders, seat limit, duration, captions | VERIFIED | WR-05 on seat-limit chip uses the stated count only |
| `app/api/admin/bookings/[id]/notes/route.ts` | per-note switch with audit | VERIFIED | WR-10: audit failure still answers 200 |
| `components/admin/gnet/GnetBookingBits.tsx` and detail/board/table components | admin display | VERIFIED | WR-04: switch state stale after close/reopen |
| `scripts/backfill-gnet-content.ts` | D-11 re-parse | VERIFIED | Run live: 0 open GNet bookings, nothing to backfill |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| farmin route NEW | `gnet_intake_new` content key | `buildReservationContent` -> p_booking.content | WIRED | contract test tests/gnet-content-contract.test.ts pins TS and SQL limits |
| farmin route UPDATE | `gnet_write_content` | rpc at route L418, 503 on failure | WIRED (WR-06: not one transaction with the flat update) |
| driver surfaces | `loadDriverReservationContent` | `TripScreenForToken`, accept page | WIRED |
| admin list and dispatch | `attachReservationContent` | routes L330 / L104 | WIRED |
| price job | stops | `raw_payload.locations.stops` -> intermediates | WIRED |
| office calendar | `loadReservationContentSafe` | google-calendar L368-373 | WIRED |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
| -------- | ------------- | ------ | ------------------ | ------ |
| Admin passengers block | `booking.reservation` | `attachReservationContent` reading `booking_passengers`/`booking_notes`/`booking_location_parts` | Yes (rows written by the writer; read failure degrades silently, IN-06) | FLOWING |
| Driver trip sheet | `reservation` | `loadDriverReservationContent` | Yes | FLOWING |
| Driver duration | `bookedMinutes` | `bookings.booked_minutes` | Yes | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Phase 96 test files (23 files: mapper, display rules, gate, migration contract, notes route, admin UI, driver UI, accept page, emails, calendar, price, geo, farmin, backfill, crons) | `npx vitest run <23 files>` | 23 files, 913 tests passed | PASS |
| Type check and full suite | Facts from the orchestrator (not re-run) | tsc: 25 errors, all in tests/, equal to baseline; vitest: 12 failures, all in the pre-phase baseline | PASS |

### Probe Execution

SKIPPED: no `scripts/*/tests/probe-*.sh` declared by the phase plans. Live evidence instead: SMOKE_OK_109 in 96-06-LIVE-APPLY.md (read, not re-run: no database access in this verification).

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ----------- | ----------- | ------ | -------- |
| RECV-04 | 96-01, 02, 03, 07, 08, 10, 11, 12, 13, 15 | Every passenger, count, name sign stored and visible to dispatch | SATISFIED | Truth 1. Open: WR-07 (erasure cannot find passengers 2..n), IN-09 (emails stored, never shown) |
| RECV-05 | 96-01, 02, 07, 08, 10, 11, 18 | Address parts and airport leg data in own fields | SATISFIED | Truth 2 |
| RECV-06 | 96-01, 04, 07, 08, 17, 18 | Stops stored in order, shown, counted in distance and price | SATISFIED | Truth 3; WR-09 landmark-only stop is refused (fails closed) |
| RECV-07 | 96-01, 02, 03, 10, 11 | Hourly booked duration shown | SATISFIED | Truth 4 |
| NOTE-01 | 96-01, 02, 07, 16 | Each partner note in its own field | SATISFIED | Truth 5 |
| NOTE-02 | 96-01, 03, 08, 11, 12, 16, 17 | Driver note visible to the driver, affiliate to the office only | SATISFIED for the default flow; the office-decision defect is truth 8 (CR-01) | Truths 5 and 8 |

All six IDs are marked Complete in REQUIREMENTS.md (L16-24, L120-125) and each is claimed by at least one plan. No orphaned requirement ID maps to Phase 96.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| `supabase/migrations/109_gnet_reservation_content_writers.sql` | 198 | Visibility flag bound to slot, not to text | Blocker | Gap, truth 8 (CR-01) |
| `lib/google-calendar.ts` | 192-213, 254-262 | Partner text unescaped into an HTML-rendering description; test pins the unsafe pass-through | Warning | WR-08, against the carried-forward "plain text only" rule on an office-only surface |
| `lib/reservation-content.ts` / `lib/reservation-display.ts` | 139-144 / 20-30 | Phone window uses the Prague wall clock, ignores `gnet_bookings.pickup_tz`; no upper bound | Warning | WR-01, WR-02 |
| `app/(internal)/driver/response/page.tsx` | 90-110, 161-176 | Replaced driver still reads passengers/notes/phones with an old token | Warning | WR-03 |
| `supabase/migrations/109...` erasure part | 422-426, 527-533 | Erasure cannot find passengers 2..n | Warning | WR-07 |
| `app/api/gnet/farmin/route.ts` | 382-449 | UPDATE content written in a separate transaction after the flat columns | Warning | WR-06 |
| Debt markers (TBD/FIXME/XXX) | - | Not checked file by file beyond the review's lint pass (ESLint clean per review); no marker was observed in the files read | Info | - |

The other review findings (WR-04, WR-05, WR-09, WR-10, IN-01 to IN-09) are recorded, none breaks a success criterion or a locked decision; WR-04/05/10 are worth folding into the gap-closure plan. All 20 findings still read `open` in 96-REVIEW-DISPOSITION.md.

### Human Verification Required

See the `human_verification` list in the frontmatter (five items: real robot payload comparison, Google route comparison, real-device phone window, post-deploy P1-P5, and the owner decision on the open review warnings). These do not change the status: gaps_found takes precedence.

### Gaps Summary

One gap blocks the goal: the note-visibility decision follows the note slot rather than the note text (CR-01 / truth 8), which lets a later partner UPDATE put unreviewed or office-hidden text in front of the driver and so contradicts locked decisions D-08 and D-10. Migration 109 is live, so closing it needs a new migration 110 that re-creates `gnet_write_content` (keep the flag only when the body is unchanged, otherwise reset to the safe default; treat text the office hid as hidden wherever it re-appears), plus smoke tokens and tests for the three paths. Fold WR-07 (erasure lookup) and WR-06 (single-transaction UPDATE) into the same migration, as the review recommends, and apply WR-03/WR-08/WR-04/WR-05/WR-10 in the same gap-closure plan if the owner wants the privacy rules fully met on every surface.

Recommended: `/gsd-plan-phase 96 --gaps`.

---

_Verified: 2026-12-17T17:40:00Z_
_Verifier: Claude (gsd-verifier)_
