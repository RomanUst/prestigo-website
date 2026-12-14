---
phase: 95-reliable-intake-partner-mapping
reviewed: 2026-12-14T23:13:55Z
depth: deep
diff_base: f8a4c5f2
head: aa89995a
files_reviewed: 48
files_reviewed_list:
  - app/(internal)/admin/(dashboard)/gnet/layout.tsx
  - app/(internal)/admin/(dashboard)/gnet/page.tsx
  - app/(internal)/admin/(dashboard)/gnet/partners/page.tsx
  - app/(internal)/admin/(dashboard)/gnet/vehicle-types/page.tsx
  - app/api/admin/bookings/dispatch/route.ts
  - app/api/admin/bookings/route.ts
  - app/api/admin/gnet/partners/[id]/route.ts
  - app/api/admin/gnet/partners/route.ts
  - app/api/admin/gnet/vehicle-types/[type]/route.ts
  - app/api/admin/gnet/vehicle-types/route.ts
  - app/api/gnet/farmin/route.ts
  - components/admin/AdminSidebar.tsx
  - components/admin/BookingDetailPanel.tsx
  - components/admin/BookingsTable.tsx
  - components/admin/TripEditPanel.tsx
  - components/admin/bookingTypes.ts
  - components/admin/dispatch/BoardCard.tsx
  - components/admin/gnet/GnetBookingBits.tsx
  - components/admin/gnet/GnetPartnerForm.tsx
  - components/admin/gnet/GnetPartnersPanel.tsx
  - components/admin/gnet/GnetRemoveMappingDialog.tsx
  - components/admin/gnet/GnetTabs.tsx
  - components/admin/gnet/GnetVehicleTypeForm.tsx
  - components/admin/gnet/GnetVehicleTypesPanel.tsx
  - components/admin/useBookingMoves.tsx
  - lib/booking-status-service.ts
  - lib/driver-trip-step.ts
  - lib/email.ts
  - lib/gnet-admin-schemas.ts
  - lib/gnet-booking-info.ts
  - lib/gnet-geo.ts
  - lib/gnet-intake.ts
  - lib/gnet-location.ts
  - lib/gnet-pickup-timezone.ts
  - lib/gnet-price-deliver.ts
  - lib/gnet-push.ts
  - lib/gnet-vehicle-map.ts
  - lib/gnet-vehicle-types.ts
  - lib/lead-sync.ts
  - lib/outbox-labels.ts
  - lib/outbox.ts
  - package.json
  - scripts/gen-airport-timezones.mjs
  - scripts/gnet-farmin-latency-check.sh
  - supabase/migrations/104_gnet_partners_vehicle_types.sql
  - supabase/migrations/105_gnet_intake.sql
  - supabase/migrations/106_gnet_reservation_content.sql
  - supabase/migrations/107_gnet_fleet_exchange_log.sql
findings:
  critical: 1
  warning: 7
  info: 11
  total: 19
status: issues_found
---

# Phase 95: Code Review Report

**Reviewed:** 2026-12-14T23:13:55Z
**Depth:** deep (per-file read plus cross-module tracing of the webhook -> RPC -> outbox -> price job -> status gate chain)
**Files Reviewed:** 48 source files (`git diff f8a4c5f2..HEAD`, planning, lock file and the generated airport table excluded)
**Status:** issues_found

## Summary

Scope was the phase 95 diff: the GNet Farm In webhook, the intake / price RPCs (migrations 104-107, already live), the
background price job, the admin GNet section and the booking UI additions.

What holds up (verified by reading the code, not by trusting the summaries):

- Auth runs before any work on both `GET` and `POST` of the webhook; the only step ahead of it is a header-only size check.
- Exactly-once NEW is sound: replay lookup first, then one `gnet_intake_new` call that serialises on a per-transaction
  advisory lock, re-checks for the row and writes partner, booking, `gnet_bookings` row and outbox job in one transaction.
  The route no longer inserts or deletes a booking itself.
- CANCEL waits on the same lock (`gnet_find_booking`), and its status write is one conditional statement.
- All three new RPCs are `SECURITY DEFINER` with `SET search_path = ''`, every object is schema-qualified, EXECUTE is
  revoked from `PUBLIC, anon, authenticated` and granted to `service_role` only (also confirmed live in `95-07-LIVE-APPLY.md`).
  All seven new tables have RLS on, deny-all policies and `REVOKE ALL` from `anon, authenticated`.
- `gnet_apply_price` refuses a zero / negative amount, skips an agreed price and a closed booking; the TypeScript
  handler never calls it with a zero.
- Admin routes follow the project convention: size guard, `getAdminUser` (401 / 403), 400 for bad JSON or id, 422 for a
  schema failure, `.strict()` schemas with an explicit field list (no mass assignment; `is_test`, `source`,
  `account_number` on PATCH and `review_state` other than `reviewed` are out of reach).
- The new-partner email is plain text with a fixed subject and a fixed recipient: no HTML to escape and no header a
  partner value can reach.
- All partner-supplied text in the admin UI is rendered as React text; no `dangerouslySetInnerHTML`, no partner value
  in an `href`.
- No hard-coded prices in `app/` or `components/`, no secrets in the diff, no Supabase client created during render
  (the GNet pages and layout do no data access). The latency script embeds no credential and keeps them out of argv.
- The new logs carry codes, ids and issue paths only (one pre-existing exception, IN-03).

The defects are concentrated in the UPDATE branch of the webhook, which was rewritten in this phase and is the
weakest part of the change, and in the edges of the price job. One finding is classed critical because the partner is
told "success" while their change is dropped.

**Migrations 104-107 are already applied to production.** No finding requires changing those files. Where a fix
touches the database it must be a NEW follow-up migration (108+); this is called out in WR-03, WR-06, IN-04, IN-05
and IN-06.

Tests were not reviewed for quality (only read where needed to confirm intended behaviour).

## Critical Issues

### CR-01: A partner UPDATE can be answered `success: true` without being applied

**File:** `app/api/gnet/farmin/route.ts:443-447` and `app/api/gnet/farmin/route.ts:569`

**Issue:** Two paths lead to the same wrong answer.

1. The lookup of the stored booking in the UPDATE branch discards the error:
   ```ts
   const { data: existingGnet } = await supabase
     .from('gnet_bookings')
     .select('booking_id, agreed_amount_eur')
     .eq('transaction_id', transactionId)
     .maybeSingle()
   if (existingGnet) { ... }
   // No stored booking: fall through to the intake below.
   ```
   supabase-js returns failures in `error`, it does not throw. A failed read therefore looks exactly like "no stored
   booking", and the request falls through to `runIntake`.
2. `gnet_intake_new` then finds the existing row under its lock and returns `duplicate`, and the route treats that as
   success for every caller, UPDATE included:
   ```ts
   if (intake.status === 'duplicate') return intakeSuccess(intake.bookingReference, transactionId)
   ```

The same `duplicate` answer is reached without any read error when an UPDATE arrives while the matching NEW is still
committing (the route-side lookup misses, the RPC waits on the advisory lock and then sees the row).

Every other lookup added in this phase distinguishes "failed" from "absent" (`lookupReplay`, `findBookingForCancel`,
`lookupGnetVehicleType`); this one was left behind.

**Failure scenario:** A booking exists for 10:00. The partner sends UPDATE with pickup 14:00. The `gnet_bookings`
select fails once (PostgREST 5xx, pool timeout, a short database stall), the RPC call a few milliseconds later
succeeds and returns `duplicate`. The partner receives `{ success: true, reservationId: <existing> }`. Nothing was
updated: the booking still says 10:00, `raw_payload` is unchanged, no re-price job was queued, nothing is logged.
The car is sent at the old time.

**Fix:** Check the error, and never accept `duplicate` as the result of an UPDATE.
```ts
const { data: existingGnet, error: existingErr } = await supabase
  .from('gnet_bookings')
  .select('booking_id, agreed_amount_eur')
  .eq('transaction_id', transactionId)
  .maybeSingle()
if (existingErr) {
  console.error(`[gnet-farmin] update lookup failed code=${existingErr.code ?? 'unknown'}`)
  return businessFailure('Internal error (update)')
}
...
if (intake.status === 'duplicate') {
  // An UPDATE that lost the race with its own NEW (or whose lookup missed) has NOT been applied.
  if (isUpdate) return businessFailure('Internal error (update)')
  return intakeSuccess(intake.bookingReference, transactionId)
}
```
Better still: move the body of the UPDATE branch into `applyUpdate(bookingId, agreedAmount)` and call it with
`intake.bookingId` when an UPDATE gets `duplicate`, so the change is applied instead of refused. Add a route test for
both paths (select error; `gnetRow: null` followed by an RPC `duplicate`).

## Warnings

### WR-01: After an UPDATE the old price stays on the booking, satisfies the D-16 gate and can go to GNet

**File:** `app/api/gnet/farmin/route.ts:451-469` (no amount written), `app/api/gnet/farmin/route.ts:486-516`,
`lib/booking-status-service.ts:133`, `components/admin/gnet/GnetBookingBits.tsx:17-21`

**Issue:** Before this phase an UPDATE recomputed distance and price inside the request and wrote them with the new
route (or refused the UPDATE when Google failed). Now the UPDATE writes the new date, addresses, class and trip type,
leaves `amount_eur` / `amount_czk` / `distance_km` from the OLD trip in place, and queues a re-price job. Three things
follow:

- The "unpriced" marker is driven only by `amount_eur === null && amount_czk === 0` (`gnetHasNoPrice`), so the admin
  shows the old amount as if it were current. `price_calc_state = 'pending'` is ignored once any amount exists.
- The D-16 gate passes on `Number(current.amount_eur) > 0`, so the booking can be confirmed and CONFIRMED is pushed to
  GNet with a price that belongs to a different trip.
- If the re-price job gives up (Google down for the roughly 80 minutes the five attempts span, or `no_waypoint` on the
  new addresses) the state becomes `failed`, but the stale amount remains and nothing on screen says so.

The branch is also three independent writes (booking, outbox row, snapshot). If the snapshot update at 502-514 fails
(only logged), `raw_payload` keeps the old locations and the queued job, which reads its locations from `raw_payload`
(`lib/gnet-price-deliver.ts:95-97`), computes and stores a price for the old route and marks it `done`.

**Failure scenario:** Booking Prague centre -> PRG airport, computed at 45. Partner UPDATE changes the drop-off to
Vienna. Google Routes fails for the retries. The operator sees 45 with no marker, confirms, and GNet receives
`CONFIRMED` with `totalAmount: 45.00` for a 330 km transfer.

**Fix:** When `needsPrice` is true, clear the starting figure in the same booking update so the existing marker and
the existing gate do their job:
```ts
.update({
  ...,
  ...(needsPrice ? { amount_eur: null, amount_czk: 0, distance_km: null } : {}),
})
```
Only do this while the booking is still `pending` (for a booking that is already confirmed, keep the amount and
surface `price_calc_state` in the UI instead: show the marker when `price_calc_state` is `pending` or `failed`
regardless of the amount). Write the snapshot (`raw_payload`) before enqueueing the job, and refuse the UPDATE when
the snapshot write fails, so the job can never price the old route.

### WR-02: The QUOTE time budget has a floor that keeps waiting after the window is spent

**File:** `app/api/gnet/farmin/route.ts:206-219` (budget at line 217), `app/api/gnet/farmin/route.ts:352`

**Issue:**
```ts
const budgetMs = Math.max(QUOTE_MIN_WAIT_MS, QUOTE_WINDOW_MS - (Date.now() - startedAt))
```
The floor means Google is always given at least 400 ms, even when the request has already used the whole 2.2 s
window. Everything before it is unbounded: body parse, the `gnet_vehicle_types` read (line 352) and
`getPricingConfig()` (line 208) have no timeout. So the QUOTE answer is bounded by "time already spent + 400 ms",
not by 3 s. D-17 asks for the opposite: on a spent budget answer the business failure at once.

**Failure scenario:** Cold start plus a slow database: vehicle lookup and pricing config together take 2.7 s. The
route still calls Google for 400 ms and answers at about 3.1 s; GNet has already timed out.

**Fix:** Fail fast instead of flooring.
```ts
const remaining = QUOTE_WINDOW_MS - (Date.now() - startedAt)
if (remaining < QUOTE_MIN_WAIT_MS) return { ok: false, message: 'Price not available right now' }
distanceKm = await googleRoutesDistanceKm(originCoords, destCoords, { signal: AbortSignal.timeout(remaining) })
```
Optionally start `getPricingConfig()` together with the vehicle lookup for a QUOTE (two reads, one wait), as the NEW
path already does for the replay and vehicle lookups. Update the test "the wait is the 400 ms floor" accordingly.

### WR-03: A repeated NEW is answered `success` even when the stored booking is cancelled or finished

**File:** `app/api/gnet/farmin/route.ts:343-349`, `lib/gnet-intake.ts:23-49`,
`supabase/migrations/105_gnet_intake.sql:60-73`

**Issue:** The replay lookup selects `booking_id` and `booking_reference` only; neither it nor the replay branch of
`gnet_intake_new` looks at `bookings.status`. Any NEW whose transaction id is on file returns the old reservation
number with `success: true`.

**Failure scenario:** The partner cancels (our booking becomes `cancelled`), then books the same reservation again
under the same transaction id. We answer `success: true, reservationId: PRG-...`. On our side the booking stays
cancelled, nothing appears in dispatch, nobody is told. The partner believes the car is booked.

**Uncertain:** whether GNet ever re-sends NEW with the transaction id of a cancelled reservation. If it never does,
this is harmless; the code cannot tell.

**Fix:** Have the replay return the status and refuse (or surface) a replay onto a closed booking:
```ts
.select('booking_id, bookings(booking_reference, status)')
...
if (replay.hit && CLOSED.has(replay.hit.status)) return businessFailure('Reservation is cancelled or already finished')
```
The same check belongs in the `IF FOUND` branch of `gnet_intake_new` (return `status: 'duplicate'` plus the booking
status). That part is a **follow-up migration** (`CREATE OR REPLACE FUNCTION` plus the REVOKE / GRANT lines again);
do not edit 105.

### WR-04: Internal failures are answered as final refusals (HTTP 200) although the intake is now safe to retry

**File:** `app/api/gnet/farmin/route.ts:283`, `:317`, `:348`, `:357`, `:477`, `:568`

**Issue:** The route's own rule is "GNet retries on non-2xx; business failures are 200 with `success:false`". A failed
replay lookup, a failed vehicle-type read and a failed `gnet_intake_new` call are not business decisions, yet they are
returned as `200 { success: false, message: 'Internal error (...)' }`. Since this phase made NEW idempotent and CANCEL
lock-protected, a retry is exactly what would fix a transient failure, and the current answer prevents it.

**Failure scenario:** A short database stall (this project has had them) hits while a NEW is processed. GNet receives
a clean refusal "Internal error (intake)" and does not retry; a valid reservation is lost with no trace on our side
other than one log line.

**Uncertain:** how GNet treats a 5xx on Farm In (retry count, alerting) and whether the certification robot penalises
it. Confirm against the GNet docs before changing.

**Fix:** Return `503` (no body details) for the infrastructure cases only: `lookupReplay` not ok, vehicle lookup
`db_error`, `runIntake` `error`, `findBookingForCancel` not ok. Keep 200 for real refusals (unmapped type, past
pickup, reservation number in use, cancelled / finished).

### WR-05: Free-text location fields have no length cap and reach `bookings` unbounded

**File:** `app/api/gnet/farmin/route.ts:32-52` (schema), `app/api/gnet/farmin/route.ts:428-431`,
`lib/request-guards.ts:94-106`

**Issue:** This phase capped the account and requester fields but `GnetLocationSchema` still accepts any length for
`address`, `landmark`, `city`, `country`, `locationType`, and the top-level `runType` / `reservationType`.
`origin_address` and `destination_address` are written exactly as sent (no trim, no slice; `bookings` has no length
CHECK on them) and from there reach the admin list, the driver screen, the calendar sync and the Google Routes
request. The only limit is `enforceMaxBody`, which reads the `content-length` header and lets a chunked request
through, so the effective cap is the platform's 4.5 MB.

Related: `address ?? landmark ?? 'Unknown pickup'` keeps an empty string, so `address: ""` on an airport pickup
(which `resolveWaypoint` accepts as Prague airport) stores an empty `origin_address`.

**Failure scenario:** A partner system sends a 40 KB "address" (a pasted itinerary). The booking is accepted; the
admin table row, the board card and the driver trip screen all carry the 40 KB string, and the price job sends it to
Google as the waypoint.

**Fix:**
```ts
const line = (max: number) => z.string().max(max).optional()
address: line(500), landmark: line(500), city: line(200), state: line(200), country: line(100),
zipCode: line(40), locationType: line(40), lat: line(32), lon: line(32), time: line(40),
specialInstructions: line(2000),
```
(the limits mirror the CHECKs of `booking_location_parts` in migration 106, which Phase 96 will write to), and
`.max(50)` on `runType` / `reservationType`. Build the addresses with `clean(...) || ...` instead of `??`.

### WR-06: `gnet_res_no` is unique across all partners, and a collision is now an explicit refusal

**File:** `app/api/gnet/farmin/route.ts:426`, `app/api/gnet/farmin/route.ts:567`,
`supabase/migrations/105_gnet_intake.sql:141-151` (constraint from migration 039)

**Issue:** `gnetResNo = requesterResNo || transactionId` and `gnet_bookings_gnet_res_no_key` is a table-wide UNIQUE.
The requester's reservation number is that partner's own numbering. Now that partner accounts are first-class
(D-05: two account numbers are two partners), two partners that both use short sequential numbers collide: the second
NEW is refused with "This reservation number is already in use".

**Failure scenario:** Partner A booked its reservation `10432` last month. Partner B sends its own reservation
`10432`. B is refused although nothing is wrong with the request.

**Uncertain:** whether GNet guarantees network-wide unique `requesterResNo` values (if it does, this cannot happen),
and whether the status push, which addresses the reservation by `gnet_res_no`, needs the bare number.

**Fix:** If the numbers are per partner, make uniqueness `(partner_id, gnet_res_no)` (or `(requester_id, gnet_res_no)`)
in a **follow-up migration**, and change the constraint name the RPC's exception handler matches in the same
migration. If GNet guarantees global uniqueness, record that in a comment next to line 426 and close this.

### WR-07: The price job's "five attempts, then give up" does not cover every failure, and the give-up is not atomic

**File:** `lib/gnet-price-deliver.ts:158-178`, `lib/gnet-price-deliver.ts:185-191`, `lib/gnet-price-deliver.ts:235`,
`lib/lead-sync.ts:166-171`, `lib/lead-sync.ts:389-390`

**Issue:**

1. Only `google_failed` and `pricing_config` go through `retryOrGiveUp`. Anything thrown (`store.load`,
   `store.applyPrice`, `store.markFailed`, an exception inside the pricing engine) is caught in `handleClaimed` and
   sent to the generic `retryLater`, which allows 30 attempts with delays up to 24 h (about three weeks in total) and
   ends in `<code>_exhausted` without ever calling `markFailed`. The module comment "the fifth failed attempt gives
   up" is not true for these paths.
2. `giveUp` completes the outbox row as `failed` first and marks the booking second. If `markFailed` throws, the
   row is already terminal: `outbox_reschedule` only touches `processing` rows, so the retry is a no-op and
   `price_calc_state` stays `pending` for good.
3. Every `skip(...)` (`booking_closed`, `agreed_price`, `already_priced`, and `applyPrice` answering `skipped`) leaves
   `price_calc_state = 'pending'`. A cancelled, never-priced booking keeps showing "Price not calculated".

**Failure scenario:** The pricing engine throws for one booking on every run (a stored value it cannot price), or
`gnet_apply_price` keeps returning an error. The job retries for weeks, the outbox shows a pending row with
`internal_error` or `db_error`, and the booking's state never becomes `failed`.

**Fix:** In `run`, wrap the body so every failure of this event type respects the cap:
```ts
try { ... } catch (err) {
  if (row.attempts >= GNET_PRICE_MAX_ATTEMPTS) return giveUp(row, d, store, 'price_unavailable')
  throw err
}
```
In `giveUp` call `store.markFailed` before `d.store.complete`. On the terminal skips set the state to `done`
(agreed / already priced) or leave a dedicated value for closed bookings. Fix the comment at line 27.

## Info

### IN-01: Any `action` other than CANCEL or UPDATE is treated as NEW

**File:** `app/api/gnet/farmin/route.ts:277`, `app/api/gnet/farmin/route.ts:332-334`
**Issue:** `action` is upper-cased but not trimmed and not validated. `"CANCEL "`, `"DELETE"`, or any future GNet
action falls into the NEW path; with a known transaction id that is a replay and returns `success: true` without
doing what was asked.
**Fix:** `action?.trim().toUpperCase()` and refuse an action outside `{undefined, NEW, UPDATE, CANCEL}` with a
business failure ("Unsupported action").

### IN-02: Pickup date and time are checked by shape only

**File:** `app/api/gnet/farmin/route.ts:131-135`
**Issue:** `^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})` accepts `2027-02-31T25:99`. A QUOTE is then priced on that value; a
NEW passes it to the RPC, where it either fails in the database as "Internal error (intake)" or is stored as text
(not verified which: the pickup instant is derived in the database). An explicit offset or `Z` suffix is silently
dropped, which is the intended D-11 behaviour but worth one comment.
**Fix:** Validate ranges (`month 1-12`, real day of month, `hour 0-23`, `minute 0-59`) and answer "Invalid pickup
time format".

### IN-03: The CANCEL failure log prints the whole database error object

**File:** `app/api/gnet/farmin/route.ts:316`
**Issue:** `console.error('[gnet-farmin] cancel failed', cancelErr)` logs `message`, `details` and `hint`. Postgres
puts the failing row (names, email, phone, addresses) into `details` for a CHECK or trigger failure. Every other log
in the rewritten route was reduced to `code=`; this pre-existing line was missed.
**Fix:** `console.error(\`[gnet-farmin] cancel failed code=${cancelErr?.code ?? 'none'}\`)`.

### IN-04: `gnet_apply_price` does not lock the row it tests for an agreed price

**File:** `supabase/migrations/105_gnet_intake.sql:220-230`
**Issue:** The `EXISTS (... agreed_amount_eur IS NULL)` test and the admin's two writes in
`/api/admin/bookings/[id]/partner-price` (agreed amount, then `bookings.amount_*`) are not serialised. In a
millisecond-wide interleaving the job can write its computed `amount_eur` over the amount the admin just set.
`agreed_amount_eur` itself is never touched and the GNet push prefers it, so what the partner receives stays right;
only the list amount can disagree. Narrow race, not observed.
**Fix (follow-up migration, optional):** `PERFORM 1 FROM public.gnet_bookings WHERE booking_id = p_booking_id FOR UPDATE;`
at the top of the function, and re-read `agreed_amount_eur` after it.

### IN-05: Rows written by the old route after the migration still need the backfill, and that step lives only in a summary

**File:** `supabase/migrations/104_gnet_partners_vehicle_types.sql:190-243`
**Issue:** As the file header says, a GNet booking accepted by the still-deployed route between the apply and the
deploy has `partner_id`, `requested_vehicle_type`, `pickup_tz` and `price_calc_state` NULL. The re-run is listed as a
manual post-deploy step in `95-13-SUMMARY.md`; nothing in the repository makes it happen. Until then such a booking
shows no partner and no Requested line (the code tolerates the NULLs).
**Fix:** Ship the six backfill statements again as **follow-up migration 108** applied right after the deploy, with
the check `select count(*) from gnet_bookings where partner_id is null` = 0. The statements are idempotent (each one
guards on NULL or uses `ON CONFLICT DO NOTHING`), verified by reading.

### IN-06: `gnet_set_updated_at()` keeps the default PUBLIC EXECUTE

**File:** `supabase/migrations/104_gnet_partners_vehicle_types.sql:25-34`
**Issue:** Migration 064 revokes EXECUTE on its trigger function; 104 does not. Not exploitable (a trigger function
cannot be called directly and it is not SECURITY DEFINER), only inconsistent with the convention.
**Fix (follow-up migration, optional):**
`REVOKE EXECUTE ON FUNCTION public.gnet_set_updated_at() FROM PUBLIC, anon, authenticated;`

### IN-07: "One line" means CR and LF only

**File:** `lib/gnet-admin-schemas.ts:8`, `app/api/gnet/farmin/route.ts:56`, `lib/email.ts:869`
**Issue:** `NO_CRLF` and `oneLine` do not cover U+2028, U+2029, U+0085, vertical tab or form feed. There is no header
injection (the subject and recipient are fixed and the body is plain text); at worst an account name renders as two
lines in the operator email or the admin.
**Fix:** Use `/^[^\r\n\u0085\u2028\u2029\v\f]*$/` and the same class in `oneLine`.

### IN-08: The latency script's localhost exception is a prefix match

**File:** `scripts/gnet-farmin-latency-check.sh:28`
**Issue:** `http://localhost*` also matches `http://localhost.example.com`, so the "https or localhost" guard would
send the Basic credentials in clear text to such a host. The operator types the URL, so the risk is a typo, not an
attack. The script otherwise holds up: no embedded secret, credentials only through `curl --config -`, no redirect
following, probes are refused before any write.
**Fix:** `https://*|http://localhost|http://localhost[:/]*|http://127.0.0.1|http://127.0.0.1[:/]*) ;;`

### IN-09: Two UPDATEs in the same second share one re-price key

**File:** `app/api/gnet/farmin/route.ts:490-498`, `lib/outbox.ts:96-100`
**Issue:** The re-price key has one-second resolution. A second UPDATE inside the same second is not enqueued
(`ON CONFLICT DO NOTHING`), logs "re-price job not queued" and relies on the first job, which may already have read
the earlier `raw_payload`.
**Fix:** Use milliseconds in the tag (the key regex allows up to 12 digits: seconds x 1000 needs 13, so widen it to
`u\d{9,13}`), or re-arm the existing row instead of adding one.

### IN-10: The detail panel says "The distance service did not answer" while the first calculation is still running

**File:** `components/admin/BookingDetailPanel.tsx:291-295`, `components/admin/gnet/GnetBookingBits.tsx:130-134`
**Issue:** `withHelper` prints the failure sentence under the neutral "Calculating..." chip too, i.e. in the first two
minutes of every new GNet booking.
**Fix:** Render the helper only when `!calculating`.

### IN-11: The new-partner email is dropped silently when `MANAGER_EMAIL` is unset

**File:** `lib/email.ts:866-867`
**Issue:** `if (!manager) return` leaves no trace, so D-03 ("the office is told once") can fail without anyone
noticing. The partner is still flagged in the admin.
**Fix:** `console.warn('[gnet] new partner alert skipped code=no_manager_email')` before returning.

---

_Reviewed: 2026-12-14T23:13:55Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
