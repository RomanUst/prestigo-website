---
phase: 96-reservation-content-passengers-addresses-stops-notes
reviewed: 2026-12-17T16:25:05Z
depth: standard
files_reviewed: 31
files_reviewed_list:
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
findings:
  critical: 1
  warning: 10
  info: 9
  total: 20
status: issues_found
---

# Phase 96: Code Review Report

**Reviewed:** 2026-12-17T16:25:05Z
**Depth:** standard (call chains followed across files where a privacy rule depends on them)
**Files Reviewed:** 31
**Status:** issues_found

## Summary

Reviewed against diff base `2643914d`. Large legacy files (`lib/email.ts`, `app/api/admin/bookings/route.ts`,
`BookingDetailPanel.tsx`, `BookingsTable.tsx`, `app/api/gnet/farmin/route.ts`) were reviewed on the phase diff plus
surrounding context.

What was checked and holds:

- **Phone gate start, server side.** `loadDriverReservationContent` computes the pickup instant itself and omits the
  `phones` key before pickup minus 60 min; a null pickup stays closed; any read error returns `{ ok: false }`. No
  driver surface (`app/(internal)/driver`, `lib/driver-cabinet`, `app/api/driver`) selects `client_phone`,
  `special_requests`, `raw_payload`, `booking_passengers` or `booking_notes` outside the loader (grep verified). The
  `TripScreen` client props carry `hasPhones` (a boolean) and no number before the window.
- **Note allow-list.** Query filter `visible_to_driver = true` and `scope <> 'affiliate'`, repeated in code, output is
  an explicit three-key literal. The affiliate CHECK exists. The admin PATCH route has the right guard order (size,
  admin 401/403, uuid 400, JSON 400, zod 422), `/api/admin` is in both CSRF lists of `middleware.ts`, the note is read
  scoped by the booking id of the URL (no IDOR), affiliate and name sign are excluded twice.
- **Driver emails.** All five (assignment, accepted, 24 h, 2 h, cabinet offer) carry reference, date, time, route,
  vehicle and fee only; types, loaders and both crons no longer select client columns; subjects carry no client data.
  The driver cancellation email was already clean.
- **Migration 109.** `SECURITY DEFINER` with `search_path = ''`, every object schema qualified, REVOKE from PUBLIC,
  anon, authenticated and GRANT to service_role for all three functions. The notes data-modifying CTE is sound: `gone`
  and the upsert touch disjoint row sets under one snapshot, and `gone` runs although it is not referenced. The
  `ON CONFLICT` expression matches the unique index. Clamps fit the 106 and 089 CHECKs (stop row: wait 0, free 0,
  blocks 0, fee 0, address NULL or 1..500).
- **Backfill generator.** UUID-gated ids, one doubled-quote literal, NUL refused, guards inside every statement.
- **Admin UI.** Partner text is React text everywhere, no `dangerouslySetInnerHTML`, no hard-coded prices, tokens only.
- `npx tsc --noEmit`: 25 errors, all in `tests/`, none in a reviewed file. ESLint on the reviewed files: clean.

One critical defect (note visibility survives a change of the note text) and ten warnings follow. Migration 109 is
live: CR-01 and WR-07 need a follow-up **migration 110**; WR-06 is best fixed there too.

## Critical Issues

### CR-01: The office's "show to driver" decision is bound to the note slot, not to the text, so a partner UPDATE can put unreviewed or hidden text in front of the driver

**File:** `supabase/migrations/109_gnet_reservation_content_writers.sql:158-198`, `lib/gnet-reservation-content.ts:279-296,318`, `lib/reservation-content.ts:107,160-166`

**Issue:** The upsert keeps `visible_to_driver` on conflict and replaces `body` and `context`
(`DO UPDATE SET body = EXCLUDED.body, context = EXCLUDED.context`). The key is `(booking, scope, stop position)`.
Three concrete paths break D-10 ("nothing unrecognised reaches the driver by default") and D-08:

1. **`other` note.** The mapper merges every unrecognised-context note and every passenger `commentsForDispatcher`
   into the single `other` row. The office reads it ("gate code 1234"), switches it ON. A later partner UPDATE adds a
   note with any other unknown context (for example a billing or dispatch line). It lands in the same row, the switch
   stays ON, and the new text is on the driver screen at the next 30 s refresh without anyone having seen it.
2. **Stop shift.** The office switches "Stop 2 note" OFF. The partner removes stop 1, so the former stop 2 becomes
   stop 1. The text is now written to slot `stop/1`, which is ON (existing row or a fresh insert with the default), and
   the note the office hid is shown to the driver.
3. **Remove and re-send.** A note the office switched OFF is left out of one UPDATE (`gone` deletes the row) and sent
   again in the next: it is inserted with the default ON.

The admin does not flag any of this: no audit row is written when a body changes, and an open panel does not re-seed
its notes (see WR-04).

**Fix (migration 110, re-create `gnet_write_content`):** make the decision follow the text.

```sql
-- before the upsert, in the same statement: bodies the office has hidden on this booking
hidden AS (
  SELECT bn.body FROM public.booking_notes bn
   WHERE bn.booking_id = p_booking_id AND bn.visible_to_driver = false AND bn.scope <> 'affiliate'
)
INSERT INTO public.booking_notes AS bn (booking_id, scope, stop_position, body, visible_to_driver, context)
SELECT p_booking_id, v.scope, v.sp::smallint, v.body,
       v.vis AND NOT EXISTS (SELECT 1 FROM hidden h WHERE h.body = v.body),
       v.ctx
  FROM valid v
ON CONFLICT (booking_id, scope, COALESCE(stop_position, 0)) DO UPDATE
   SET body = EXCLUDED.body,
       context = EXCLUDED.context,
       visible_to_driver = CASE
         WHEN bn.body IS NOT DISTINCT FROM EXCLUDED.body THEN bn.visible_to_driver   -- same text: office decision stays
         ELSE EXCLUDED.visible_to_driver                                             -- new text: back to the safe default
       END;
```

`EXCLUDED.visible_to_driver` is already false for `other` and affiliate, so changed unrecognised text goes back to
office-only. Add smoke tokens for the three paths, and consider storing each unrecognised note in its own row instead
of one merged `other` row so the office can switch them separately.

## Warnings

### WR-01: The phone window ignores the pickup time zone the intake stored

**File:** `lib/reservation-content.ts:139-144`, `lib/reservation-display.ts:27-30`, `app/api/gnet/farmin/route.ts:288-291,461-462`

**Issue:** A GNet pickup date and time are stored "as sent" (local time at the pickup, Phase 95 D-11) and the route
resolves and stores the zone in `gnet_bookings.pickup_tz`. Nothing reads that column. `pickupInstantMs` falls back to
the Europe/Prague wall clock, so for a pickup outside the Prague zone the gate is off by the zone difference. London
pickup at 10:00 local: the system takes it as 10:00 Prague (09:00 London) and opens the numbers at 08:00 London, two
hours before the pickup instead of one. A pickup east of Prague opens late (Istanbul in winter: one hour after the
pickup, so the driver has no number at the door). The hint `Phone appears at HH:MM` is wrong by the same amount. All
trips inside the Prague zone (CZ, AT, DE, HU, PL, SK) are correct.

**Fix:** in the GNet branch of the loader read `pickup_tz` for the booking (one extra select on `gnet_bookings`,
column `pickup_tz` only) and compute the instant in that zone; fall back to Prague when it is null or invalid. Add a
gate test with a non-Prague zone.

### WR-02: The end of the phone window is not enforced by the loader and has no time limit

**File:** `lib/reservation-content.ts:116-144`, `lib/reservation-display.ts:20-24`, `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx:174-191,234`, `app/(internal)/driver/response/page.tsx:169-176`

**Issue:** `isPhoneWindowOpen` is `now >= pickup - 60 min` with no upper bound, and the loader does not read the
booking status. "Until the trip ends" is enforced only by the two callers returning early on a terminal status. Both
do it today, so there is no leak now, but (a) the loader is documented as the one enforcement point and any future
caller that forgets the status check hands out numbers for finished trips, and (b) a booking that is never closed
(driver forgot the last step, status stays `on_location` or `assigned`) keeps every passenger number available to the
driver indefinitely.

**Fix:** select `status` in the loader's booking query and return the closed shape (no `phones` key) for
`TERMINAL_BOOKING_STATUSES`; add a time cap, for example `now <= pickup + 24 h`, to `isPhoneWindowOpen`. Keep the
caller checks.

### WR-03: The accept page still serves passengers, notes and (inside the window) phone numbers to a driver who was replaced

**File:** `app/(internal)/driver/response/page.tsx:90-110,161-176`, `app/api/admin/bookings/[id]/assign/route.ts:134-140`

**Issue:** The page checks the token, its expiry, `status === 'pending'` and the booking not being terminal. It does
not check that the assignment's driver is still the booking's driver. A reassignment only writes `bookings.driver_id`;
the previous driver's pending assignment and token stay valid. Driver A, replaced by driver B without having answered,
can open the old link and read every passenger name, the name sign and the driver-visible notes, and from pickup
minus 60 min every phone number. The trip sheet has this check (`tripLinkViewState`, driver id match); the accept page
does not. The gap is older than this phase and the phase narrowed it (before, name, phone and the combined notes were
shown at any time), but the phase's rule is not met on this surface.

**Fix:**

```ts
const { data: booking } = await supabase
  .from('bookings')
  .select('pickup_date, pickup_time, origin_address, destination_address, amount_czk, status, driver_id')
  ...
if (!booking || TERMINAL_STATUSES.has(booking.status)
    || (booking.driver_id !== null && booking.driver_id !== assignment.driver_id)) {
  return <InvalidTokenView />
}
```

(`driver_id` null stays allowed: an assignment created on a not yet confirmed booking leaves it empty.)

### WR-04: The "Show to driver" switch shows the old state after the panel is closed and opened again

**File:** `components/admin/gnet/GnetBookingBits.tsx:389-400`, `components/admin/BookingDetailPanel.tsx:458`

**Issue:** `GnetNotesBlock` seeds its state once from `booking.reservation.notes` and never tells the parent about a
successful change (no `onPatched`, no refetch). The list keeps the old row. Close the panel and open the same booking
again: the block remounts from the stale row. The office switches an "Other note" ON, reopens the booking and sees
OFF, while the driver does see the note. A click then sends `true` again (no change on the server). The same component
also does not re-seed when the list refreshes while the panel is open (`key={booking.id}` only), so a partner UPDATE's
new or changed note text is not shown until the panel is reopened.

**Fix:** pass a callback (the panel already has `onPatched`) that updates `reservation.notes` of the row in the list
after a successful PATCH, and key the block on a digest of the notes (scope, position, body, visible) so fresher rows
re-seed it.

### WR-05: The seat-limit chip and the passenger count use the stated count only, so more named passengers than seats is not flagged

**File:** `lib/reservation-display.ts:139-150`, `components/admin/gnet/GnetBookingBits.tsx:74-83,131`, `components/admin/dispatch/BoardCard.tsx:280`, `app/api/gnet/farmin/route.ts:337-342`, `lib/reservation-content.ts:251-252`

**Issue:** `passengerCount` is optional in the payload and defaults to 1. A partner that sends five `passengers[]` and
no `passengerCount` (or "1") for a Business class car gets `bookings.passengers = 1`. `isOverCapacity` compares only
that number, so no chip appears on the panel or the board. The count line reads "1 passenger" above five names, the
mismatch helper only covers the opposite direction, and the driver sees "1 passenger" as well. The lead label does use
`max(rows, count)` ("+4"), so the surfaces disagree. The chip follows the UI-SPEC formula literally; the D-03 purpose
(more people than seats is visible) is not met in this case.

**Fix:** use one effective count everywhere: at intake store `passengers = max(parsed count, passengers.length)`
capped at 99, or derive `effective = Math.max(booking.passengers, reservation.passengers.length)` in
`seatLimitHelper`, `flagsOf`, the count line and the driver loader.

### WR-06: A partner UPDATE writes the content after the flat columns, in separate transactions

**File:** `app/api/gnet/farmin/route.ts:382-449`, `supabase/migrations/109_gnet_reservation_content_writers.sql:204-211`

**Issue:** `applyUpdate` commits the flat update first, then calls `gnet_write_content`, then clears the stale price,
then refreshes the snapshot. When the content call fails the route answers 503, but the new date, time, route and
class are already stored while passengers, notes, stops, `raw_payload` and the price are the old ones. The price reset
that Phase 95 added for exactly this case (WR-01 there) is skipped, so a pending booking keeps the amount of the old
trip and the office can confirm it. Everything heals only if GNet retries. The comment at line 414 says the 503 avoids
"leaving the flat columns ahead of the content"; until a retry succeeds that is the state. Second effect: the flat
update fires `bookings_gcal_sync` (pg_net), and the office calendar reads the content on its own request; it can read
the old passengers and notes before the content call commits, and nothing triggers another sync
(`booked_minutes` is not in the trigger's column list).

**Fix:** one SQL function for the partner UPDATE in migration 110 (flat update with the status guard, content write,
price reset and snapshot in one transaction), called once by the route. As a smaller step: move the price reset and
the snapshot before the content call, and end `gnet_write_content` with an update of a trigger column so the calendar
syncs after the content.

### WR-07: Erasure cannot find a passenger who is not the lead passenger

**File:** `supabase/migrations/109_gnet_reservation_content_writers.sql:422-426,527-533` (lookup in `supabase/migrations/075_erasure.sql:92-107`)

**Issue:** The new statements delete the passengers, parts and notes of the bookings in `v_ids`, which is correct. But
`v_ids` comes from `erasure_booking_ids`, which matches `bookings.client_email`, the identity link and `user_id` only.
Since this phase the names, emails and phone numbers of passengers 2..n exist only in `booking_passengers` (and in
`raw_payload`). An erasure request from such a passenger matches no booking and their data stays. Before this phase
that data was not stored at all (the schema stripped it), so the gap arrives with the writer.

**Fix (migration 110):** extend `erasure_booking_ids` (and the preview scope) with
`OR b.id IN (SELECT bp.booking_id FROM public.booking_passengers bp WHERE public.identity_normalize_email(bp.email) = ANY (p_emails))`,
plus a phone match against `phone` / `phones` where the request carries phones. Decide whether such a match erases the
whole booking or only that passenger row and the matching `raw_payload` entry.

### WR-08: Partner text is written into the Google Calendar description, which Google renders as HTML

**File:** `lib/google-calendar.ts:192-213,254-262`

**Issue:** The event description field accepts HTML and the Calendar UI renders links and formatting. The phase adds
passenger names, the name sign and every note (up to 2000 characters each, about 25 slots) to it verbatim. A partner
note such as `<a href="https://...">Open voucher</a>` becomes a working link in the office calendar. The locked rule
is "partner text is plain text only, never HTML"; the 96-13 test asserts that `<b>` and `<script>` are passed through
unchanged, which pins the unsafe behaviour. A note body can also contain line breaks and so forge lines such as
`Driver: ...` or `Operator notes: ...` in the event. The combined `special_requests` line had the same property before
(1000 characters); the phase widens it.

**Fix:** escape `&`, `<` and `>` in every partner or client supplied value before it goes into the description
(a small `calendarText()` helper used by `reservationLines` and the existing client lines), and prefix continuation
lines of a note body (for example two spaces) so a note cannot imitate a labelled line.

### WR-09: A stop that has only a landmark cannot be routed, against the plan's wording

**File:** `lib/gnet-geo.ts:24-36`, `app/api/gnet/farmin/route.ts:116-123`, `lib/gnet-price-deliver.ts:249-258`, `lib/gnet-reservation-content.ts:215`

**Issue:** Plans 96-04 and 96-07 define the unplaceable stop as one with "no address, no landmark and no coordinates".
`resolveWaypoint` knows coordinates and `address` only. A stop with just a landmark is stored and shown (the mapper
uses the landmark as its address), but a QUOTE with such a stop is refused with "Price not available right now" and
the `gnet.price` job of a NEW gives up with `no_waypoint`, so the office must enter the price by hand. This fails
closed (never a guessed price), so it is not a wrong result, but it is less than the plan promised and the stored stop
address and the routed stop disagree.

**Fix:** in `resolveWaypoint` fall back to the landmark only when it can be geocoded with some confidence, for example
`{ address: [landmark, city, country].filter(Boolean).join(', ') }` when at least the city is present; keep the
refusal for a bare landmark. Add `landmark` to `GnetLocationLike`. Or record the current behaviour as the decision.

### WR-10: The visibility switch succeeds without its audit row when the audit insert fails

**File:** `app/api/admin/bookings/[id]/notes/route.ts:100-113`

**Issue:** The update and the audit insert are two calls. An audit failure is logged and the route answers 200, so a
note can become visible to the driver with no record of who did it. `old_value` comes from a read made before the
update, so two operators toggling at once can write audit rows that do not match what happened.

**Fix:** answer 500 (and revert the flag) when the audit insert fails, or do both writes in one small SQL function;
take the old value from the update itself (`.eq('visible_to_driver', !visible)` and treat zero rows as "unchanged").

## Info

### IN-01: `stripUnsafeText` turns an own `"__proto__"` key into the prototype of the copy

**File:** `lib/gnet-farmin-schema.ts:112-123`

**Issue:** Confirmed by running it against the installed zod 4.3.6. `out[key] = ...` with key `__proto__` calls the
prototype setter, so `{"__proto__":{"transactionId":"T1"}}` yields a copy with no own keys whose prototype carries the
values. There is no global pollution. Contrary to the note in 96-07-SUMMARY, zod does read inherited keys: the parse
succeeds and returns them as own keys of a fresh object. The effect is the same as sending those keys directly, every
value still passes the same schema (an inherited `firstName` with a line break is refused), and `rawPayload` is the
zod output, so nothing is bypassed today. It is fragile: any later code that reads `raw` before or beside zod would
see keys that `Object.keys` and `JSON.stringify` do not.

**Fix:** skip the three keys in the copy loop (`if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue`)
or build the copy with `Object.defineProperty`. Same loop serves the backfill.

### IN-02: Admin PATCH of trip fields on a GNet booking is not refused (pre-existing, not introduced here)

**File:** `app/api/admin/bookings/route.ts:786-790`

**Issue:** The spot the plan called a guard is a comment: trip edits of a GNet booking are local only and nothing is
pushed. The phase diff does not touch this code, so it is not a regression. Two interactions are new: a local edit of
`hours` leaves `booked_minutes` unchanged, so the panel can show "2 h 30 min / Priced as 5 h."
(`components/admin/BookingDetailPanel.tsx:139-142`), and every local edit of a flat field is overwritten by the next
partner UPDATE. Decide in Phase 99 whether such edits are refused.

### IN-03: The accept page shows the booking price to the driver (pre-existing)

**File:** `app/(internal)/driver/response/page.tsx:163,329-332`

**Issue:** The `Price` row prints `bookings.amount_czk`, the client or partner amount, while every other driver surface
deliberately never selects an amount. For a GNet booking it is the starting price, or "0" before pricing. Untouched by
this phase; worth a follow-up since the page was reworked for privacy.

### IN-04: `firstNameOf` placeholder check is case sensitive and applies to every booking source

**File:** `lib/driver-cabinet/format.ts:18-23`

**Issue:** It compares with `'GNet'` and `'Partner'` exactly, while `clientNameDisplay` compares case-insensitively and
only for GNet bookings. It now never returns an empty string, so the `if (firstName)` in `lib/driver-cabinet/rides.ts:137`
is always true and the row label reads "passenger Name not given".

**Fix:** pass the booking source and reuse `clientNameDisplay`'s rule, or compare lower-cased; let the caller skip the
label part when the name is missing.

### IN-05: Chunked reads can pass the PostgREST row cap

**File:** `lib/reservation-content.ts:346-366`, `lib/booking-stops.ts:31-34,98-104`

**Issue:** 200 booking ids per `in` filter was sized for 5 stops per booking (1000 rows). Partner bookings now have up
to 20 stops, 50 passengers and about 25 notes. With the Supabase default of 1000 rows per response a full chunk can be
cut off without an error; the passenger query is ordered by `position`, so the highest positions of all bookings would
drop first. Far from today's volume (21 GNet bookings in production), but silent when it happens.

**Fix:** lower the chunk for these tables (for example 20 ids) or page with `.range()` until a short page.

### IN-06: A failed content read looks like "the partner sent nothing" in the admin

**File:** `lib/reservation-content.ts:427-436`, `components/admin/BookingDetailPanel.tsx:461`

**Issue:** `attachReservationContent` returns the rows unchanged on an error. The panel then shows the plain count cell
and `Notes: —` with no hint that passengers and notes could not be loaded.

**Fix:** attach `reservation: null` on failure and show a muted "Reservation details could not be loaded" line.

### IN-07: Long partner text is cut without a marker

**File:** `lib/gnet-reservation-content.ts:126,134,301-303`

**Issue:** The schema accepts 10000 characters per note, the stored body is cut at 2000 after joining several notes;
passengers after the 50th and phones after the 10th are dropped. Nothing tells the office or the driver that text is
missing (it remains in `raw_payload`).

**Fix:** end a cut body with a visible marker, or flag the booking in the admin.

### IN-08: `--clear-legacy` clears by planned ids, not by applied statements

**File:** `scripts/backfill-gnet-content.ts:153-171`

**Issue:** `clearLegacyForRows` takes every id that could be planned from the file. If the refresh batch stopped at an
error, the UPDATE still clears `special_requests` for the later ids when they have any content row from an earlier
run, although their content was not refreshed. The header says to run it only after P2; the SQL does not check it.
Not relevant today (no open GNet booking in production).

**Fix:** add to the UPDATE a condition that proves the refresh ran, or print the ids for the operator to confirm.

### IN-09: Emails of passengers 2..n are stored and loaded but shown nowhere

**File:** `lib/reservation-content.ts:351,376`, `components/admin/gnet/GnetBookingBits.tsx:120-190`

**Issue:** `booking_passengers.email` is written and returned by the office loader; the passengers block prints names
and phones only. Personal data with no reader (see also WR-07).

**Fix:** show it in the block or stop storing it.

---

_Reviewed: 2026-12-17T16:25:05Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
