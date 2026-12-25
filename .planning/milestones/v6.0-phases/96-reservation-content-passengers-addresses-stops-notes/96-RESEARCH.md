# Phase 96: Reservation Content — Passengers, Addresses, Stops & Notes - Research

**Researched:** 2026-12-16
**Domain:** GNet Farm In intake content storage (Supabase/Postgres + Next.js route handler), driver trip sheet and cabinet loaders, admin booking views, Google Routes distance with stops
**Confidence:** HIGH on the codebase findings (every file named below was opened this session); MEDIUM on the GNet payload shapes (official docs, but no real robot payload for FI-4/FI-5/FI-7 was available); LOW on two items called out in the Assumptions Log.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Passengers**
- **D-01:** The driver sees every passenger of the reservation with the name and every phone number; each number has its own call and SMS action (same `tel:`/`sms:` pattern the single passenger row has today). Dispatch sees the same full list in the admin booking view.
- **D-02:** The name sign is shown to the driver as its own clearly labelled line in the passenger block, with the exact text the partner sent, next to the passenger count. No line when the partner sent no name sign. Dispatch sees it too.
- **D-03:** When the passenger count exceeds what the dispatched class seats, the reservation is still accepted and gets a visible marker in the admin booking view and on the dispatch board ("more passengers than seats"). No automatic refusal; the office changes the class or declines by hand (REJECT arrives in Phase 97). Closes the item left open by Phase 95.
- **D-04:** Missing passenger data is shown honestly: "phone not given" / "name not given" instead of the placeholders written today (`GNet`, `Partner`, `unknown`, `noreply@gnet.local`). No call or SMS action without a number; the driver gets a "contact the office" hint in that case.

**Driver visibility of client contact data (applies to ALL bookings, not only GNet)**
- **D-05:** Passenger phone numbers (and the call/SMS actions) are visible to the driver only from 1 hour before pickup until the trip ends. Before that the driver sees names, the name sign, the count, the route, notes and stops, but no phone numbers. Owner decision; it applies to site bookings as well as partner bookings, on the driver cabinet and the trip sheet. The gate must be enforced where the data is loaded (server side), not only hidden in the UI. — **Reversibility:** costly — it changes what every driver surface returns for every booking; undoing it means touching the cabinet, the trip sheet and the driver response page again.
- **D-06:** Emails to the driver (assignment email, accepted email) carry only the date and time, the pickup and the drop-off. No client name, no phone, no notes. The driver opens the cabinet for the rest. Applies to all bookings.
- **D-07:** The office Google Calendar event is office-only and keeps full data: all passengers, stops, and the notes on separate labelled lines instead of the combined text.

**Notes**
- **D-08:** Every partner note in the admin has a "show to driver" switch, so the office decides per note.
- **D-09:** Default state when a reservation arrives: trip, pickup, drop-off, stop and driver notes are ON (visible to the driver); the office can switch any of them off. The affiliate note is never visible to the driver and has no switch. The partner account number and the requested vehicle type stop being note text for the driver at all — they are office information (already shown by the Phase 95 GNet blocks).
- **D-10:** A note whose GNet `context` is unknown, or that has no context, goes to the office only, shown with the context as sent, switch OFF; the office may switch it on. Nothing unrecognised reaches the driver by default.
- **D-11:** Existing GNet bookings that are not yet finished (not completed, not cancelled) are re-parsed from the stored `gnet_bookings.raw_payload` into the new fields, so the driver stops seeing office lines on upcoming trips. Finished and cancelled bookings stay as they are.

**Stops, price and hourly duration**
- **D-12:** Partner stops are stored in order in `booking_stops` and shown to dispatch and to the driver. The stored distance and the starting price are computed along the route through all stops in order.
- **D-13:** The starting price takes stops into account through distance only. Time spent at a stop IS charged to the partner, but on the actual time spent, as a separate line when the trip is closed — that is Phase 98 (closing charge lines). Phase 96 stores the stops and adds no waiting fee to the starting price. This supersedes the roadmap planning note "partner trips take no per-stop waiting fee": no fee at intake, a fee on actual time at close.
- **D-14:** An hourly reservation shows its booked duration exactly as the partner sent it ("2 h 30 min"), to dispatch and to the driver. The price keeps using hours rounded up as today. The exact minutes must therefore be stored.

**Addresses**
- **D-15:** The driver sees each address as one readable line as today, plus an airport line (airport code, airline, flight number) on an airport leg. In the admin booking view the single line stays and the separate parts (line, city, state, postcode, country) open underneath it for pickup, drop-off and each stop — that is the FI-4 evidence.

**Carried forward (locked earlier — not re-discussed)**
- Partner-supplied text is untrusted: plain text only, never HTML.
- Pickup time is shown as sent, no timezone captions (Phase 95 D-11).
- Partner bookings skip every money path (hold, capture, no-show, extra charge).
- `bookings.status` is written only through `advance_booking_status`.
- Business failures answer HTTP 200 with `success:false`; the answer stays inside 3 seconds; NEW never waits on Google (Phase 95 D-15).
- Stops reuse `booking_stops`, no second table.
- No hard-coded prices in `app/` or `components/`.
- New EN strings in `messages/en.json` need real translations in all other locales.

### Claude's Discretion
- What the dispatch board card and the bookings table show for several passengers (e.g. lead passenger plus "+N").
- Whether the office can edit passengers, stops and notes of a partner booking in this phase (Phase 99 brings partner UPDATE; keep edits minimal).
- How QUOTE handles stops inside its time budget — same rule as Phase 95 D-17: never a guessed price.
- Mapping of GNet `notes[].context` values to note kinds; which payload field is the driver note must be confirmed on a real robot payload (docs name only `AFFILIATE`, the test fixture uses `DRIVER`).
- Accepting GNet `phones[]` and `middleName` (stripped by the schema today) and the 30-character phone cap that fails the whole payload.
- Whether the combined `special_requests` text keeps being written for older readers, as long as no office-only line reaches the driver through it.
- Labels for partner notes on the driver screen so they do not clash with the existing driver-to-office "Note for the office".
- Exact form of the 1-hour gate (what the driver sees in place of the number before it opens) and the end of the window.
- Extending the erasure functions to the three PII tables and the new stop columns — required once writers exist (migration 106 header).

### Deferred Ideas (OUT OF SCOPE)
- **Name sign for all bookings with "send to tablet"** — a name board for every booking (not only GNet) that can be pushed to a tablet. New capability, own phase.
- **Invoices** — generating and issuing invoices and tax documents (faktury). New capability, own phase; raised twice by the owner as a next priority.
- **Vehicle as its own record, separate from the driver** — a car is either tied to one driver or used in turn by several drivers. Belongs to Phase 98 (fleet directory); carry this requirement into the Phase 98 discussion.
- **Client email when the driver accepts** — for site (non-GNet) clients: once the assigned driver accepts, the client automatically gets an email with the booking, driver and car details. The template already exists (`scripts/email-templates/driver-assigned.mjs`, untracked in the main checkout, not yet in the repo). New capability, own phase; raised twice by the owner as a next priority.
- **Charging the partner for actual time at stops** — the charge line itself is Phase 98 (see D-13).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| RECV-04 | Every passenger stored (first name, last name, each phone), count and name sign; dispatch sees all (FI-5) | `booking_passengers` (106) has no writer; schema strips `middleName`/`phones[]`; `gnet_write_content` RPC + mapper + admin/driver readers (sections "Architecture Patterns" 1-3, "Reader inventory") |
| RECV-05 | Pickup, drop-off and every stop keep address parts; airport legs keep code, airline, flight number (FI-4) | `booking_location_parts` + new `booking_stops` columns (106) have no writer; GNet fields `address1/city/state/zipCode/country/flightInfo` (section "GNet payload format") |
| RECV-06 | Stops stored in order, shown to dispatch and driver, counted in distance and price (FI-4) | `booking_stops` rows written in order sent; `intermediates` on Google Routes (<=25) in `gnet-geo`/`gnet-price-deliver` (Pattern 5) |
| RECV-07 | Hourly reservation shows its booked duration to dispatch and driver (FI-9) | Exact minutes lost today (`hours = ceil(min/60)`); new `bookings.booked_minutes` column (Pattern 4) |
| NOTE-01 | Each partner note in its own field: trip, pickup, drop-off, each stop (FI-7) | `booking_notes` (106) + `visible_to_driver` flag; context mapping table (Pattern 3) |
| NOTE-02 | Driver note visible to driver (cabinet + trip sheet), affiliate note office only (FI-7) | One driver loader filters notes server side; every other driver channel inventoried (Reader inventory) |
</phase_requirements>

## Summary

Migration 106 (live since 2026-12-14, with 107 and 108) created `booking_passengers`, `booking_location_parts`, `booking_notes` and widened `booking_stops`, but nothing writes or reads them. `gnet_intake_new` (migration 108) writes only flat `bookings` columns and the Farm In route folds everything into `special_requests` (1000 chars) [VERIFIED: app/api/gnet/farmin/route.ts:148-181]. The recommended shape is: **one pure TypeScript mapper** (`buildReservationContent(payload)`) that clamps every value to the table CHECK limits, **one SECURITY DEFINER function `gnet_write_content(p_booking_id, p_content jsonb)`** that replaces the child rows, called by `gnet_intake_new` (inside the same transaction, content carried in the existing `p_booking` jsonb so the 13-argument signature does not change), by the UPDATE branch, and by the D-11 backfill script. That keeps the exactly-once guarantee, adds no round trip to the 3-second answer and keeps the signature additive for the still-deployed old route.

Three findings change the plan size. (1) **The driver phone gate (D-05) has more than one exit:** the single loader `TripScreenForToken.tsx` (trip sheet *and* cabinet ride page) selects `client_phone` and `special_requests` and passes them to the browser as `passengerPhone` / `clientNotes`; the legacy `driver/response/page.tsx` renders name, phone, notes and the client price; two driver emails (assignment, accepted) print name, phone and notes; and the 24 h / 2 h **driver reminder emails** (`sendDriverReminderEmail`, not named in D-06) also print name and phone. The cabinet "offer" email prints the passenger's first name (D-06 says no client name). (2) **`raw_payload` cannot restore passenger phones/middle names for the D-11 backfill:** the passenger schema strips unknown keys before `raw_payload: parsed.data` is stored, so only `firstName`, `lastName`, `email`, `phoneNumber` survive; location, notes, name sign and duration survive (location objects and notes are `.passthrough()`). (3) **Any text that violates a table CHECK inside the intake RPC rolls the whole NEW back and answers 503**, so GNet retries forever — `namesignInstructions` and root `specialInstructions` are unbounded in the schema today while `booking_notes.body` is capped at 2000, so clamping is mandatory in both TypeScript and SQL.

Admin and driver screens are hard-coded English (no `useTranslations` in `components/admin`, `app/(internal)`, `components/driver`, `lib/driver-cabinet`), and `messages/*.json` has no admin/driver namespace, so **no i18n work is needed** for this phase [VERIFIED: grep of those directories for `useTranslations|getTranslations`: no matches; `grep '"driver\|"admin' messages/en.json`: no matches]. The phase has substantial UI (driver passenger block, gated phones, notes with a switch, admin parts disclosure, board card) and the CONTEXT marks `UI hint: yes`, so a UI-SPEC before planning is advisable.

**Primary recommendation:** Build `lib/gnet-reservation-content.ts` (pure mapper + display helpers) and migration 109 (`gnet_write_content`, `visible_to_driver`, `booking_notes.scope 'other'`, `bookings.booked_minutes`, intake re-created with the same signature, erasure copy) first; then route, price job and readers on top. Enforce D-05 and the note filter in one server module used by every driver surface.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Map payload to content rows, clamp to CHECK limits | API / Backend (route + pure lib) | Database (SQL clamps as backstop) | Untrusted partner input; a violated CHECK rolls the NEW back |
| Write passengers/parts/stops/notes exactly once | Database (RPC in the intake transaction) | — | Only a DB transaction closes the race (Phase 95 research) |
| Driver phone gate (1 h before pickup) | API / Backend (server loader) | Browser (30 s `router.refresh()` already exists) | D-05: must be enforced where data is loaded; never an HTML/CSS hide |
| Driver note visibility filter | API / Backend (loader query + serializer) | Database (CHECK: affiliate never visible) | NOTE-02; defence in depth |
| Per-note "show to driver" switch | API / Backend (admin PATCH route) | Browser (admin panel toggle) | Office decision, audited |
| Route distance through stops | API / Backend (outbox `gnet.price` job, QUOTE inline) | External (Google Routes `intermediates`) | NEW must not wait on Google (95 D-15) |
| Over-capacity marker | Browser (derived at render from `passengers` + live `vehicle_class`) | — | Follows an office class change instantly; no stored flag to go stale |
| Booked-duration label | Browser (pure helper) | Database (`bookings.booked_minutes`) | Display of stored exact minutes |
| Erasure of the new PII tables | Database (`erasure_anonymise_person`) | — | Bookings are anonymised, not deleted, so FK cascade never fires |
| D-11 backfill | Operator script (`npx tsx`, orchestrator-run) | Database RPC `gnet_write_content` | Reuses the same mapper; reads `.env.local` itself |

## Standard Stack

### Core (all already in the repo — no new package is needed)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| zod | 4.3.6 | Farm In payload schema, admin PATCH body | Already the validation layer of the route [VERIFIED: package.json `"zod": "4.3.6"`] |
| @supabase/supabase-js | ^2.101.0 | service client, `.rpc()` | Project convention; tables are deny-all, service role only [VERIFIED: package.json] |
| next | ^16.2.3 | route handlers, `after()` | [VERIFIED: package.json] |
| vitest | ^4.1.1 | tests (jsdom default env; `// @vitest-environment node` per file) | [VERIFIED: package.json, vitest.config.ts] |
| lucide-react | existing | icons in driver UI (`Phone`, `MessageSquare` already used) | [VERIFIED: TripScreen.tsx imports] |

### Supporting
| Library | Purpose | When to Use |
|---------|---------|-------------|
| `lib/prague-date.ts` `pickupInstantMs`, `lib/prague-calendar.ts` `formatPragueTime` | Phone-gate instant and the unlock label | Gate and "appears at HH:MM" text |
| `lib/gnet-location.ts` `isAirportLocation`, `parseCoordinates` | Airport/coordinate handling for parts, stops, waypoints | Mapper and price job |
| `tests/helpers/latest-migration.ts` (`latestFunctionBody`, `latestCheckValues`, `loadMigration`) | Text tests pinned to the live (latest) migration definition | Migration 109 tests |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Content inside `p_booking jsonb` (same RPC signature) | New 14th RPC argument | A new argument creates an **overload**; PostgREST named-parameter calls with 13 args then match two functions (ambiguity error), so the old one would have to be dropped and the deploy window breaks. Same-signature `CREATE OR REPLACE` is how 108 did it. |
| Separate second RPC call after intake | Content in the intake transaction | A second call breaks atomicity (a booking visible without passengers on failure) and adds a round trip |
| SQL-only backfill in the migration | TS script using the same mapper | SQL would duplicate the mapping logic and drift; the script reuses the tested mapper and the same RPC |

**Installation:** none. `npm install` is not needed and is blocked in subagents anyway (orchestrator runs it) [CITED: memory `project_gsd_execute_phase_mechanics`].

## Package Legitimacy Audit

No external package is added by this phase, so no `package-legitimacy check` run is required. **Packages removed due to [SLOP] verdict:** none. **Packages flagged [SUS]:** none.

## Architecture Patterns

### System Architecture Diagram

```
GNet Farm In POST (3 s budget)
  -> auth / body guard / zod (GnetPayloadSchema, passengers now keep middleName+phones+commentsForDriver)
  -> replay lookup  (hit => original reservation number)
  -> vehicle type map, pickup time/tz checks, waypoint checks          [no Google]
  -> buildReservationContent(parsed)  (pure; clamps to CHECK limits; strips control chars)
        => { passengers[], parts[pickup,dropoff], stops[], notes[], bookedMinutes }
  -> NEW:    rpc gnet_intake_new(... p_booking = flat cols + content ...)
                 one transaction:  lock -> replay -> partner -> bookings -> gnet_bookings
                                   -> PERFORM gnet_write_content(booking_id, content)
                                   -> outbox gnet.price
     UPDATE: flat update -> rpc gnet_write_content(booking_id, content) -> snapshot -> re-price job
  -> reply { success, reservationId }                                   [no price in NEW]

after reply (QStash outbox)
  gnet.price job -> reads raw_payload.locations (pickup, dropOff, stops[] in order sent)
                 -> googleRoutesDistanceKm(origin, dest, { intermediates })  -> computeOutboundLegTotal
                 -> gnet_apply_price (distance_km, amount_eur, amount_czk)

readers
  admin list/dispatch API --attachGnetInfo + attachStops + attachReservationContent(office view)--> BookingDetailPanel / BoardCard / TripRouteSection
  admin PATCH /api/admin/bookings/[id]/notes (visible_to_driver switch, audited)
  driver token page + cabinet ride page --TripScreenForToken--> loadDriverReservationContent(bookingId, nowMs)
        (driver notes only, phones only inside the 1-hour window, name sign, count, stops, duration)
  driver emails (assignment, accepted, reminders, cabinet offer) -> date, from, to only (D-06)
  calendar sync -> office view, labelled lines (D-07)
  erasure_anonymise_person -> deletes passengers/parts/notes rows, nulls stop part columns
```

### Recommended Project Structure
```
supabase/migrations/109_gnet_reservation_content_writers.sql   # + .planning/phases/96-.../96-0x-smoke-109.sql (rolled back, like 95-02-smoke-106-107.sql)
lib/gnet-farmin-schema.ts            # moved Zod schemas + GnetPayload type (route re-exports); no lib -> app import
lib/gnet-reservation-content.ts      # pure: NOTE_SCOPES, buildReservationContent, clampers, context->scope map
lib/reservation-content.ts           # server: loadReservationContent(ids, audience), attachReservationContent, gnet_write_content callers
lib/reservation-display.ts           # pure, client-safe: placeholder detection, isOverCapacity, formatBookedDuration, isPhoneWindowOpen
app/api/admin/bookings/[id]/notes/route.ts   # PATCH visible_to_driver
scripts/backfill-gnet-content.ts     # npx tsx, dry-run default, --apply (orchestrator/owner run)
```
Driver select strings for client contact must stay **out of `lib/driver-cabinet/`**: `tests/driver-cabinet-security.test.ts` fails when any select string there names `client_phone`, `client_email`, `client_last_name`, `amount_`, `payment_` or `deposit` [VERIFIED: tests/driver-cabinet-security.test.ts:197-219].

### Pattern 1: One write function, three callers
**What:** `public.gnet_write_content(p_booking_id uuid, p_content jsonb) RETURNS void`, SECURITY DEFINER, `SET search_path = ''`, takes `pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0))` first (two retried UPDATEs would otherwise interleave delete+insert and raise unique violations on `(booking_id, position)`). Replaces `booking_passengers`, `booking_location_parts` and `booking_stops` rows of the booking, **upserts** `booking_notes` by `(booking_id, scope, COALESCE(stop_position,0))` keeping an existing `visible_to_driver` (an UPDATE must not reset the office's switches) and deleting notes that are no longer sent, and sets `bookings.booked_minutes`. Positions come from `WITH ORDINALITY` (order sent), never from the payload. Every value is clamped with `left(...)` / a regex guard so a CHECK can never fail. REVOKE EXECUTE FROM PUBLIC, anon, authenticated; GRANT TO service_role (DROP+CREATE re-grants PUBLIC).
**When to use:** intake (PERFORM inside `gnet_intake_new`), UPDATE branch, D-11 backfill.
**Constraint from existing tests:** `tests/gnet-intake-migration.test.ts` asserts the `gnet_intake_new` body does **not** match `/jsonb_populate_record|jsonb_to_record/` [VERIFIED: tests/gnet-intake-migration.test.ts:108-110 `expect(intake).not.toMatch(/jsonb_populate_record|jsonb_to_record/)`]. `jsonb_to_recordset` contains `jsonb_to_record` as a substring, so keep all set-returning jsonb code in `gnet_write_content`, not in `gnet_intake_new`. The intake body only does `PERFORM public.gnet_write_content(v_booking_id, p_booking->'content')` guarded by `IF p_booking ? 'content'`. The same test pins that the body never mentions `pickup_utc`.
**Example:**
```sql
-- Source: migration 108 pattern (CREATE OR REPLACE, same signature) + 106 CHECK limits
CREATE OR REPLACE FUNCTION public.gnet_write_content(p_booking_id uuid, p_content jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0));
  DELETE FROM public.booking_passengers WHERE booking_id = p_booking_id;
  INSERT INTO public.booking_passengers (booking_id, position, first_name, middle_name, last_name, email, phone, phones)
  SELECT p_booking_id, o::smallint, left(e->>'first_name',100), left(e->>'middle_name',100), left(e->>'last_name',100),
         left(e->>'email',200), left(e->>'phone',50),
         CASE WHEN jsonb_typeof(e->'phones')='array' THEN e->'phones' ELSE '[]'::jsonb END
    FROM jsonb_array_elements(COALESCE(p_content->'passengers','[]'::jsonb)) WITH ORDINALITY AS t(e,o)
   WHERE o <= 50;
  -- parts, stops (free_minutes 0), notes upsert ... same shape
END $$;
```

### Pattern 2: Client-contact placeholders stay in storage, display is honest
`bookings.client_first_name`, `client_email`, `client_phone` are NOT NULL [VERIFIED: 82-LIVE-SCHEMA.md rows `bookings | client_first_name | text | NO`, `client_email ... NO`, `client_phone ... NO`], and identity/CRM code relies on the placeholders: `if (email.endsWith(`@${GNET_PLACEHOLDER_DOMAIN}`)) return null` with `const GNET_PLACEHOLDER_DOMAIN = 'gnet.local'` [VERIFIED: lib/identity.ts:25,38-43] and `'unknown'` is rejected by the phone normaliser [CITED: comment in lib/lead-mapping.ts:194]. **Keep writing the placeholders** (lead passenger values when given) and fix only the display through one helper in `lib/reservation-display.ts` (`clientNameDisplay`, `clientPhoneDisplay`): a booking whose first/last name equal `GNet`/`Partner`, whose phone is `unknown` or whose email ends `@gnet.local` shows "name not given" / "phone not given". Prefer `booking_passengers` rows when present; fall back to placeholder detection for legacy rows. Surfaces to cover: `BookingDetailPanel` (`Phone` field), `BoardCard` (`{booking.client_first_name} {booking.client_last_name}`), `BookingsTable`, calendar summary, cabinet list `firstNameOf`.

### Pattern 3: Note scopes, defaults and the context map
| Source field | Scope | `visible_to_driver` default | Switch in admin |
|--------------|-------|-----------------------------|-----------------|
| root `specialInstructions` | `trip` | true | yes |
| `locations.pickup.specialInstructions` | `pickup` | true | yes |
| `locations.dropOff.specialInstructions` | `dropoff` | true | yes |
| `locations.stops[i].specialInstructions` | `stop` + `stop_position` = i+1 | true | yes |
| `notes[]` with `context` = DRIVER (case-insensitive, trimmed) | `driver` | true | yes |
| `notes[]` with `context` = AFFILIATE | `affiliate` | false (DB CHECK forces it) | **no** |
| `notes[]` any other / empty context | `other` (one merged note, body lines `CONTEXT as sent: message`) | false | yes (D-10) |
| root `namesignInstructions` | `name_sign` | true (always shown, D-02) | **no** |

- Same-scope notes are merged with `\n` (the unique index allows one row per scope/position) and clamped to 2000.
- The partner account and requested vehicle type are **no longer written as note text** (D-09); they stay in the Phase 95 GNet blocks.
- **Stop notes live only in `booking_notes`** (scope `stop`), because the switch (D-08) is on that table. Leave `booking_stops.note` (added by 106) unwritten to avoid two copies.
- Migration 109 additions: `visible_to_driver boolean NOT NULL DEFAULT false` (constant default = metadata-only add), widen `scope` CHECK with `'other'` (`DROP CONSTRAINT IF EXISTS booking_notes_scope_check` then re-add; 95-07 confirmed the equivalent default name for `booking_stops_position_check`, the orchestrator must confirm this one live before applying), `CHECK (scope <> 'affiliate' OR visible_to_driver = false)`. Pin the SQL list to a TypeScript `NOTE_SCOPES` constant with `latestCheckValues('booking_notes_scope_check','scope')`.
- Driver loader query: `.eq('visible_to_driver', true).neq('scope','affiliate')` **and** the serializer maps only `{scope, stopPosition, body}` — a test must scan the serialized driver props for an affiliate body.

### Pattern 4: Exact hourly minutes
Today `hours = Math.min(24, Math.max(1, Math.ceil((durationMin or 60) / 60)))` [VERIFIED: app/api/gnet/farmin/route.ts:404-409] and `totalTripDuration` is "Trip duration in minutes. For hourly trips, the estimated minutes." [CITED: docs.grdd.dev/platform-api/reservations/send-trip.md]. Add `bookings.booked_minutes integer NULL CHECK (booked_minutes IS NULL OR booked_minutes BETWEEN 1 AND 10080)` (a `bookings` column arrives in the admin list for free because the RPC returns `b.*` [CITED: comment in components/admin/bookingTypes.ts "arrive through admin_search_bookings (select b.*)"]; the driver loader adds it to its select). `formatBookedDuration(minutes ?? hours*60)` -> "2 h 30 min". Price keeps `hours`. The existing panel line `Duration {booking.hours} hours` is replaced by the helper.

### Pattern 5: Distance and starting price through stops
- `googleRoutesDistanceKm(origin, dest, { signal, intermediates?: Waypoint[] })`: add `intermediates: stops.map(toRoutesWaypoint)` to the request body when non-empty; field mask stays `routes.distanceMeters`. Google: "Up to 25 intermediate waypoints are supported" and `intermediates` are "for either stopping at or passing by" [CITED: developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes]; the Farm In schema allows 20 stops [VERIFIED: route.ts:75 `stops:   z.array(GnetLocationSchema).max(20).optional()`]. `Route.distanceMeters` is "the travel distance of the route" (whole route); that it equals the sum of legs is not stated by the docs [ASSUMED] — verify once with a 1-stop owner-run call.
- `GnetPriceContext` gains `stops: GnetLocationLike[]` read from `raw_payload.locations.stops` (array order = order sent; raw_payload is refreshed by UPDATE before the re-price job is queued [VERIFIED: route.ts:535-553]). Waypoint per stop = `resolveWaypoint(stop)`. **A stop with no usable waypoint -> `giveUp('no_waypoint')`** (price shows "not calculated", office enters the partner price), never a price that skips the stop (95 D-17 spirit). Hourly trips take no distance, so stops do not change their price.
- QUOTE (`quoteTrip`): pass the same `intermediates` into the one Google call inside the existing `QUOTE_WINDOW_MS = 2200` / `QUOTE_MIN_WAIT_MS = 400` budget [VERIFIED: route.ts:191-192]; an unresolvable stop -> `Price not available right now`.
- No waiting fee in the starting price (D-13): `computeOutboundLegTotal` call is unchanged apart from the distance.
- Order: use array order as sent; ignore `stopNumber` (documented as a string on stop locations [CITED: send-trip.md]) [ASSUMED: array order equals stopNumber order — confirm on a robot payload].

### Pattern 6: The driver loader and the 1-hour gate (single place)
`TripScreenForToken.tsx` is the one loader for the token trip sheet and the cabinet ride page [VERIFIED: TripScreenForToken.tsx header comment "Phase 94 (D-01, D-15): the single loader of the trip screen. The token page and the driver cabinet both render it." and `app/(internal)/driver/(cabinet)/rides/[assignmentId]/page.tsx` returns `<TripScreenForToken token={ride.tripToken} backHref="/driver/rides" showDriverFee />`]. Today it selects `client_first_name, client_last_name, client_phone, ... special_requests` in `TRIP_SELECT` and passes `passengerPhone: booking.client_phone || null` and `clientNotes: booking.special_requests`. Change:
1. Remove `client_phone` and `special_requests` from `TRIP_SELECT`/`TripSheetBookingRow`; add `passengers`, `booked_minutes`.
2. New server function `loadDriverReservationContent({ bookingId, bookingSource, pickupMs, nowMs, fallback })` (outside `lib/driver-cabinet/`) returning `{ passengers: [{name|null, phones: string[] }], nameSign, passengerCount, notes: [{scope, stopPosition, body}], parts, stops, bookedMinutes, phonesUnlockAt: 'HH:MM'|null }`. Phones are **omitted from the object** (not hidden by a flag) until `pickupMs !== null && nowMs >= pickupMs - 3_600_000`; `pickupMs === null` fails closed. The end of the window is already enforced by the page: ended / completed link states return `InvalidTripLinkView` / `TripCompleted` before any detail loads [VERIFIED: TripScreenForToken.tsx `viewState === 'ended'` and `'completed'` branches].
3. Site bookings (no `booking_passengers` rows) get a synthetic single passenger from `client_*` so the same gate applies to **all** bookings (D-05).
4. `TripScreen` already re-renders from the server every 30 s while visible and on visibility change [VERIFIED: TripScreen.tsx:232-253 "re-render the server view every 30 s while visible"], so the numbers appear within 30 s of the window opening with no new timer.
5. Before the window: show names, name sign, count, route, notes, stops and a muted line "Phone appears at HH:MM" (use `formatPragueTime(pickupMs - 3_600_000)`, no timezone caption, Phase 95 D-11). Without any number the driver sees "No phone number - contact the office" (D-04) and no `tel:`/`sms:` links.
6. `PassengerRow` becomes a list (one row per passenger, one call + one SMS button per number, `dialable = phone.replace(/[^\d+]/g, '')` as today). `PassengerCard` (above the map) shows the lead passenger plus "+N" (discretion). `TripDetails` `Notes from the client` is replaced by labelled blocks that do not clash with the driver's own "Note for the office" textarea (suggested caption set: "Name sign", "Trip note", "Pickup note", "Drop-off note", "Stop N note", "Partner note for driver").
7. Stops list: for a partner booking hide the `no waiting` / `wait N min` caption (the `TripDetails` stops block prints `stop.waitMinutes > 0 ? `wait ${stop.waitMinutes} min` : 'no waiting'` [VERIFIED: TripDetails.tsx stops block]) — partner stops carry `wait_minutes 0` and D-13 says time is charged on actual time later, so "no waiting" would be wrong.
8. The legacy `app/(internal)/driver/response/page.tsx` selects `client_first_name, client_last_name, client_phone, amount_czk, special_requests` and renders them [VERIFIED: response/page.tsx:144-147,255-272]. Route it through the same function (names always, phones only inside the window, notes = driver-visible only). Whether it should keep showing the client price is outside this phase (note, do not change).

### Pattern 7: Calendar (D-07)
`buildCalendarEvent` prints `Client:`, `Phone:`, `Email:` and `Client notes: ${b.special_requests}` [VERIFIED: lib/google-calendar.ts:171-179 region]. Extend `CalendarBooking` with an optional `reservation` object and add a safe loader like `loadStopsSafe` (returns empty on error, never blocks the sync). For GNet bookings print: `Passengers (N): name, phones` lines, `Name sign:`, `Trip note:`, `Pickup note:`, `Drop-off note:`, `Stop k note:`, `Driver note:`, `Affiliate note:`, `Other (CONTEXT): ...`, `Duration: 2 h 30 min`. The sync trigger fires only on `bookings`/`driver_assignments` writes (migration 063); content tables have no trigger, which is fine because intake writes the children in the same transaction as the booking and `pg_net` posts after commit; the office toggling a driver-visibility switch changes nothing the calendar shows.

### Pattern 8: Admin surfaces
- Extend list and dispatch routes (`attachGnetInfo(await attachStops(rows))` at `app/api/admin/bookings/route.ts:327` and `dispatch/route.ts:101`) with `attachReservationContent` for `booking_source === 'gnet'` rows (office audience: all passengers with phones, parts, all notes with flags, booked minutes). Optional property on `AdminBooking` -> existing fixtures keep compiling. Keep `attachGnetInfo`'s explicit column list untouched (T-95-19 forbids passenger data there).
- `BookingDetailPanel`: new `GnetPassengersBlock` (all passengers, phones, name sign, count with "more passengers than seats" marker via `isOverCapacity` using `VEHICLE_CONFIG`), `GnetAddressParts` disclosure under Origin / Destination / each stop (FI-4 evidence), `GnetNotesBlock` with the switch. `TripRouteSection` must not print "Free waiting" / "Waiting at stops €0.00" for partner stops.
- Over-capacity uses `VEHICLE_CONFIG` seats: `{ key: 'business', ..., maxPassengers: 3 ...}, { key: 'first_class', ..., maxPassengers: 3 ...}, { key: 'business_van', ..., maxPassengers: 6 ...}` [VERIFIED: types/booking.ts:70-72]. Derive at render from `booking.passengers` and the live `vehicle_class`; no stored marker (resolves the Phase 95 open item without a new column).
- `BoardCard`: lead passenger `Name +N`, marker badge; `BookingsTable` same.
- Switch route: `PATCH /api/admin/bookings/[id]/notes` body `{ scope, stop_position?, visible_to_driver }`. Guard order from `partner-price/route.ts`: `enforceMaxBody` -> admin guard (401/403) -> uuid (400) -> JSON (400) -> zod (422) -> booking is `gnet` (422) -> update with `.neq('scope','affiliate')` and `.neq('scope','name_sign')` -> `booking_edit_audit_log` insert (`field: 'note_visibility:<scope>'`). Edits of passengers/stops/notes text stay out (Phase 99).

### Anti-Patterns to Avoid
- **Hiding phones in the client** (`display:none`, a boolean prop next to the number): the number must not be in the RSC payload before the window.
- **Writing driver/office note kinds into `special_requests` and filtering in the UI:** unknown readers leak. New bookings write `special_requests = NULL`.
- **A second RPC after intake for content:** breaks exactly-once.
- **Unclamped partner text into the RPC:** a CHECK violation rolls the NEW back -> 503 -> retry loop.
- **Reading `raw_payload` in driver code:** it holds the affiliate note and the account.
- **Trusting payload positions / `stopNumber`:** positions come from array order via `WITH ORDINALITY`.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Exactly-once content write | check-then-insert in TS | `gnet_write_content` called inside `gnet_intake_new` | Same transaction + advisory lock (Phase 95) |
| Pickup instant / unlock time | string arithmetic on `pickup_time` | `pickupInstantMs` + `formatPragueTime` | DST-safe, already used by the start gate |
| Retry of the distance job | timers | `integration_outbox` `gnet.price` + `retryLater` | Already built (95-08) |
| Waypoint resolution | new geocoder | `resolveWaypoint` / `toRoutesWaypoint` | Handles IATA-only, uppercase `AIRPORT`, (0,0) |
| Call/SMS link building | new util | existing `PassengerRow` `dialable` rule | Same behaviour for every number |
| Admin audit trail | new table | `booking_edit_audit_log` insert (as `partner-price`) | Existing |
| i18n | `useTranslations` | none — admin/driver are English literals | Matches all internal screens |

**Key insight:** the risky part is not storing the data but **limiting where it leaves the server**: one filtered driver loader and one office loader, nothing else reads the new tables.

## Runtime State Inventory (D-11 backfill and placeholders)

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | `gnet_bookings.raw_payload` of unfinished GNet bookings holds locations (all keys), notes, name sign, root specialInstructions, `totalTripDuration`, account, and passengers reduced to `firstName/lastName/email/phoneNumber` [VERIFIED: route.ts:60-65 plain `z.object` strips unknown keys; `raw_payload: parsed.data` at :541 and `rawPayload: parsed.data` at :619; locations/notes `.passthrough()` at :55 and :80]. `bookings.special_requests` carries office lines for upcoming trips | Data migration: `scripts/backfill-gnet-content.ts` (dry-run default) for GNet bookings with status not in `completed, cancelled, no_show` (the statuses the route treats as closed [VERIFIED: lib/gnet-intake.ts `CLOSED_BOOKING_STATUSES = new Set(['cancelled', 'completed', 'no_show'])`]), no existing content rows, non-empty payload; then set `special_requests = NULL`. Extra phones / middle names of old reservations are unrecoverable (accepted) |
| Live service config | Google Calendar events of confirmed GNet bookings carry the old combined "Client notes" text | A re-sync after the backfill (the existing `/api/webhooks/booking-calendar` per booking; bookings the backfill touches via `special_requests` update fire the trigger only if status is in the active list) |
| OS-registered state | None — verified: no scheduler or launchd item references these tables | none |
| Secrets/env vars | None new (`GNET_*`, `GOOGLE_MAPS_API_KEY` unchanged) | none |
| Build artifacts | None | none |

## Reader inventory: where `special_requests` and client contact data reach a driver today

| # | Reader | File | What reaches the driver | Action |
|---|--------|------|-------------------------|--------|
| 1 | Trip sheet + cabinet ride | `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx` (TRIP_SELECT, `passengerPhone`, `clientNotes`) | name, phone, combined notes | Replace with `loadDriverReservationContent` (Pattern 6) |
| 2 | Legacy accept page | `app/(internal)/driver/response/page.tsx:144-147,255-272` | name, phone, notes, client price | Same function; phones gated |
| 3 | Assignment email (token variant) | `lib/email.ts` `driverTripDetailsRows` + `sendDriverAssignmentEmail`; called from `app/api/admin/bookings/[id]/assign/route.ts` (passes `passengerFirstName/LastName/Phone`, `specialRequests`) | name, phone, notes | D-06: date/time, from, to only |
| 4 | Accepted email | `lib/driver-accept-email.ts` -> `sendDriverAcceptedEmail` (name, phone, passengers, luggage, flight, notes) | name, phone, notes | D-06 |
| 5 | **Driver reminder emails 24 h / 2 h** | `lib/email.ts` `buildDriverReminderHtml` (`PASSENGER` Name + Phone), crons `reminder-24h`, `reminder-2h` | name, phone | **Not named in D-06; same leak. Recommend the same reduction** (Open Question 1) |
| 6 | Cabinet offer email | `lib/email.ts` `buildDriverCabinetOfferHtml` (`Passenger` first name) | first name | D-06 says no client name -> drop the row |
| 7 | Cabinet lists | `lib/driver-cabinet/rides.ts` / `offers.ts` (`client_first_name` only) | first name (in-app) | Keep; hide the `GNet` placeholder (`firstNameOf`) |
| 8 | Driver cancelled email | `buildDriverCancelledEmailHtml` | none (comment: "no client name, e-mail or phone") | none |
| 9 | Push | `lib/driver-cabinet/offer-notify.ts` | none (header: "never a passenger name") | none |
| 10 | CRM lead mapping | `lib/lead-mapping.ts` / `lib/outbox-store.ts` select | `special_requests` is not selected (select list ends `...client_phone,created_at`) | none (verified) |
| 11 | Client portal DTO | `lib/panel-bookings.ts:146` `notes: textOrNull(row.special_requests)` | office text, but GNet placeholders never match a client identity | none; note only |
| 12 | Calendar | `lib/google-calendar.ts` | full data, office-only | D-07 labelled lines |
| 13 | Admin `Notes` field | `BookingDetailPanel.tsx:337` | office | For GNet: replace by notes block; keep fallback to `special_requests` for legacy rows |

All erasure functions that null `special_requests` already exist (075/088/089/096 `special_requests = NULL`).

## GNet payload format (what the mapper reads)

| Field | Documented shape | Confidence | Note |
|-------|------------------|-----------|------|
| `passengers[]` | required `firstName`, `lastName`, `phones`; optional `middleName`, `email`, `phoneNumber` ("primary phone"), `phones[]` items `{ number, type: mobile|landline, attributes? }`, `commentsForDispatcher`, `commentsForDriver` | MEDIUM [CITED: docs.grdd.dev/platform-api/reservations/send-trip.md] | Today's schema strips `middleName`, `phones`, comments. No length limits documented |
| `passengerCount` | string | MEDIUM [CITED: send-trip.md] | already parsed and clamped 1..99 |
| `locations.pickup/dropOff/stops[]` | required `locationType` (ADDRESS or AIRPORT), `address`, `address1`, `city`, `state`, `zipCode`, `country`; optional `address2`, `lat`, `lon`, `landmark`, `FBO`, `specialInstructions`, `pointOnLocation`, `meetAndGreet`, `stopNumber` (stops), `flightInfo { airlineCode (2-char IATA, "00" = FBO), flightNumber }` | MEDIUM [CITED: send-trip.md] | "For airport trips, the 3-character IATA airport code goes into this field" (`address`) |
| `notes[]` | `context` "Should be set to AFFILIATE", `message`, `user`, `status` | MEDIUM [CITED: send-trip.md]; "The root-level `notes` array holds Driver Notes and Affiliate Notes" [CITED: docs.grdd.dev/platform-api/sending-reservations.md] | The only enum value named is `AFFILIATE`. The fixture uses `context: 'DRIVER'` [VERIFIED: tests/gnet-farmin.test.ts:1218 `notes: [{ context: 'DRIVER', message: 'Call on arrival' }]`] — **DRIVER is the working assumption, unconfirmed on a real robot payload** |
| `specialInstructions` | root = "Trip notes and instructions."; each address has its own | MEDIUM [CITED: send-trip.md, sending-reservations.md] | unbounded in our schema today |
| `namesignInstructions` | string | MEDIUM [CITED: send-trip.md] | unbounded today; `namesignURL` exists, not stored (deferred idea) |
| `runType` / `totalTripDuration` | `TRANSPORT | AIRPORT | HOURLY`; "Trip duration in minutes. For hourly trips, the estimated minutes." | MEDIUM [CITED: send-trip.md] | Fixture: `totalTripDuration: '180'` -> `hours` 3 [VERIFIED: tests/gnet-farmin.test.ts hourly case] |

**Not confirmable from docs:** which contexts the robot sends beyond AFFILIATE/DRIVER; whether the robot sends several passengers / `phones[]` / `address1`; whether `commentsForDriver` is used; the FI-4/FI-5/FI-7 grader's exact payloads. The GNet certification page uses its own six-check numbering (receive, status, cancels, bad reservations, account number, notes) and does not define FI-4/FI-5/FI-7 or give field-level detail [CITED: docs.grdd.dev/gnet-platform/certification]; the project's FI-n list comes from the robot report [CITED: .planning/REQUIREMENTS.md "Robot check coverage"]. Treat the first robot re-run after deploy as the confirmation, and keep the original payload evidence: **widen the passenger and `flightInfo` schemas with `.passthrough()`** so `raw_payload` keeps every key from now on (the stripped data is otherwise unrecoverable).

## Common Pitfalls

### Pitfall 1: A CHECK violation inside the intake rolls the NEW back forever
**What goes wrong:** `booking_notes.body` is 1..2000 [VERIFIED: 106 `body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000)`], `airport_iata` must match `^[A-Z]{3}$`, `airline_code` <= 10, `flight_number` <= 20, `postcode` <= 40, `line` <= 500, `phone` <= 50 [VERIFIED: 106 lines 24-81]. The route accepts `namesignInstructions: z.string().optional()` and root `specialInstructions: z.string().optional()` with no limit [VERIFIED: route.ts:87-88]. A 3000-char name sign makes the RPC raise -> 503 -> GNet retries the same payload indefinitely (FI-30 territory).
**How to avoid:** clamp in the mapper **and** in `gnet_write_content` (`left()`, regex guard -> NULL, drop empty strings so `body` is never `''`, strip `\u0000`, which Postgres text rejects). Test: a property-style test feeds oversized/odd values and asserts every mapper output satisfies the numeric limits (derive limits from one TS constant table pinned to the migration text).
**Warning signs:** 503 `Internal error (intake)` in logs for a payload that passes zod.

### Pitfall 2: The zod phone cap and strictness fail the whole payload
`phoneNumber: z.string().max(30)` and `firstName/lastName .max(100)`, `email` strict: any one overlong value returns `Invalid payload schema` for the entire reservation [VERIFIED: route.ts:60-65]. Recommend for phones: accept longer, then `trim().slice(0, 50)` in a `.transform`; cap `phones` at 10 and `passengers` by slicing to 50 in the mapper (`booking_passengers.position` <= 50), keep `passengerCount` as sent. Zod is v4 (`4.3.6`): `.transform` and `.passthrough()` exist; do not copy v3-only idioms.

### Pitfall 3: Existing tests encode the old behaviour
`tests/gnet-farmin.test.ts` asserts `p_booking.special_requests` combined text at lines ~806, 816, 1203, 1235 and the UPDATE `special_requests` key at ~1516 [VERIFIED: grep lines]. They must be rewritten, not patched. Also: `tests/migration-096.test.ts` asserts "the live definition is the 096 one" for `erasure_anonymise_person` (`expect(latest).toBe(bodyIn(m096, 'erasure_anonymise_person'))`) [VERIFIED: tests/migration-096.test.ts:108-114] -> breaks when 109 re-creates the function; turn it into "superseded by 109 (pinned in tests/migration-109.test.ts)" like the 096 `quote_convert_to_bookings` test already does. The other erasure tests use "superset of earlier bodies" checks (`expectSuperset`) and keep passing if 109 is a verbatim copy of 096 plus statements.

### Pitfall 4: Partner stops enter every consumer of `booking_stops`
`loadStopsSafe` feeds driver email route rows, calendar, payment emails and the admin panel; `TripRouteSection` prints "Free waiting" and `Waiting at stops` total `formatEUR(waitingTotalEur(stops))` [VERIFIED: TripRouteSection.tsx] for any stop; the admin PATCH refuses price-field edits on a booking that has stops with `stops_edit_unsupported` [VERIFIED: app/api/admin/bookings/route.ts:466-477] (GNet trip-field edits are already blocked earlier by the "GNet guard" at ~:783, so this should not regress, but add a test). Hide the waiting columns for `booking_source === 'gnet'` in admin and driver.

### Pitfall 5: Duplicate stop notes
106 adds both `booking_stops.note` and `booking_notes(scope='stop')`. Pick one (the latter, for the switch). A reader joining both would show the note twice.

### Pitfall 6: `attachStops` / `BookingStop` consumers break on a wider shape
`STOP_COLUMNS` is a fixed string and `BookingStop` is mapped field by field by emails/calendar/driver. Add the new part columns as an optional `parts` object and keep every existing mapping explicit; do not spread the row into driver props.

### Pitfall 7: Erasure does not cascade
Bookings are anonymised, never deleted (D-08 in 089), so `ON DELETE CASCADE` on the three tables never fires. `erasure_anonymise_person` must `DELETE` the passenger, location-part and note rows and null the new `booking_stops` columns (`line, city, state, postcode, country, airport_iata, airline_code, flight_number, landmark, note`). Full-copy the latest body (096) — 091's copy carries a guard-bypass pattern around the quote statements and tests pin it [CITED: tests/migration-091.test.ts:932 "opens the guard bypass before the first quote statement and closes it after the last"]. Optional follow-up: `erasure_scope` finds bookings by `client_email/phone` only, so a passenger who is not the lead passenger is not found; extend it to `booking_passengers` (not required by CONTEXT).

### Pitfall 8: Cabinet isolation test scans `lib/driver-cabinet`
Putting a `client_phone` select inside `lib/driver-cabinet/*` fails `driver-cabinet-security.test.ts`. Keep the new loader in `lib/reservation-content.ts`.

### Pitfall 9: Mocks of the driver loader tests
`tests/driver-cabinet-ride-detail.test.tsx` and `tests/driver-trip.test.ts` mock `@/lib/booking-stops` (`loadStopsSafe`) and `@/lib/supabase` with fake stubs; a new module needs `vi.mock('@/lib/reservation-content')` stubs in those tests, and `tests/driver-trip-screen.test.tsx` (1863 lines) builds `trip` props with `passengerPhone` / `clientNotes` — the prop shape change touches it. Plan these test updates in the same plan as the prop change.

### Pitfall 10: Gate timing on out-of-zone pickups
`pickup_utc` is a Prague-assumed generated column; for a GNet pickup in another zone the instant is shifted, accepted since Phase 95 (Pitfall 1, "the office declines unserved places by hand"). The gate inherits that. Do not "fix" `pickup_utc`.

### Pitfall 11: Driver can start the trip before the phone appears
The start gate opens at `pickup - (2 h + travel)`; phones open at `pickup - 1 h` (owner decision). A driver who is already en route sees no number for a while; the hint line must say when it appears. Not a bug.

## Code Examples

### Mapper entry (pure, no I/O)
```ts
// lib/gnet-reservation-content.ts  - Source: derived from route.ts buildNotes/schema + 106 CHECK limits
export const NOTE_SCOPES = ['trip', 'pickup', 'dropoff', 'stop', 'name_sign', 'driver', 'affiliate', 'other'] as const
export type NoteScope = (typeof NOTE_SCOPES)[number]

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const s = v.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim().slice(0, max)
  return s === '' ? null : s
}

export function noteScopeOf(context: unknown): { scope: NoteScope; visible: boolean } {
  const c = typeof context === 'string' ? context.trim().toUpperCase() : ''
  if (c === 'AFFILIATE') return { scope: 'affiliate', visible: false }
  if (c === 'DRIVER') return { scope: 'driver', visible: true }
  return { scope: 'other', visible: false }          // D-10
}
```

### Driver gate (server only)
```ts
// lib/reservation-display.ts (pure) - used by the server loader
export const PHONE_LEAD_MS = 60 * 60 * 1000
export function isPhoneWindowOpen(pickupMs: number | null, nowMs: number): boolean {
  return pickupMs !== null && nowMs >= pickupMs - PHONE_LEAD_MS      // null fails closed
}
// loader: const phones = isPhoneWindowOpen(pickupMs, nowMs) ? passenger.phones : []   // never ship them otherwise
```

### Google Routes with stops
```ts
// lib/gnet-geo.ts  - Source: computeRoutes reference (intermediates, up to 25)
body: JSON.stringify({
  origin: toRoutesWaypoint(origin),
  destination: toRoutesWaypoint(destination),
  ...(opts.intermediates?.length ? { intermediates: opts.intermediates.map(toRoutesWaypoint) } : {}),
  travelMode: 'DRIVE',
}),
```

### Admin switch route test seam
Follow `partner-price/route.ts`: `enforceMaxBody(request, 2_000)` first, then `getAdminUser()` (401/403), then uuid 400, JSON 400, zod 422.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| All partner text in `special_requests` (1000 chars) | Per-scope `booking_notes` with a driver-visibility flag | this phase | NOTE-01/02 |
| First passenger only in `client_*` | `booking_passengers` rows + `client_*` for the lead | this phase | RECV-04 |
| Pickup -> drop-off distance only | `intermediates` along the stops | this phase | RECV-06 |
| Driver sees phone for every booking | Phone only from pickup - 1 h | this phase (owner decision) | D-05 |

**Deprecated/outdated:** the roadmap sentence "partner trips take no per-stop waiting fee" (superseded by CONTEXT D-13); `buildNotes` and the `NOTES_MAX = 1000` combined text (remove the call from NEW and UPDATE; keep nothing for the driver).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The robot's driver-note field is `notes[].context = 'DRIVER'` (fixture + docs sentence "Driver Notes and Affiliate Notes") | Pattern 3, payload table | Driver notes would land in `other` (office only, D-10) — safe default, FI-7 warning-level |
| A2 | `Route.distanceMeters` with `intermediates` is the total through all legs | Pattern 5 | Stored distance/price too low; verify with one owner-run call with 1 stop |
| A3 | Array order of `locations.stops[]` equals `stopNumber` order | Pattern 5 | Wrong route order in distance and display |
| A4 | Default CHECK name `booking_notes_scope_check` exists live (inline column CHECK naming) | Pattern 3 | `DROP CONSTRAINT IF EXISTS` silently no-ops and the old list stays; orchestrator must confirm via `pg_constraint` before applying (as 95-07 did) |
| A5 | `passengers[].commentsForDriver` should be stored as a driver note (default ON) | Open Question 3 | If the robot uses it and we drop it, FI-7 may flag a missing note |
| A6 | D-06 intends to remove the first-name row from the cabinet offer email and the reminder emails too | Reader inventory 5-6 | Over/under-reduction of emails; needs owner confirmation |
| A7 | Keeping `booking_stops.note` unwritten is acceptable to Phase 99/100 | Pattern 3 | Later phases may expect a populated column |
| A8 | `booked_minutes` max 10080 (7 days) is a sensible cap | Pattern 4 | A longer sent duration is clamped |

## Open Questions

1. **Which driver emails does D-06 cover?**
   - Known: D-06 names assignment and accepted emails; the 24 h/2 h driver reminders print name + phone, the cabinet offer prints first name.
   - Unclear: whether stops/landing rows, driver fee, booking reference, passengers/luggage counts and flight stay in the reduced emails ("carry only the date and time, the pickup and the drop-off").
   - Recommendation: remove name, phone, notes, passenger/luggage/flight rows from all four; **keep** stops and landing rows (route facts, Phase 91) and the fee/reference; confirm with the owner before executing (A6).
2. **Backfill order and calendar refresh** — after the backfill sets `special_requests = NULL`, confirmed bookings should be re-synced; the trigger fires only on active-status `bookings` writes, which the update provides. Recommendation: the script logs the booking ids it touched so the orchestrator can spot-check the calendar.
3. **`passengers[].commentsForDriver` / `commentsForDispatcher`** exist in the GNet schema and are stripped today. Recommendation: accept both (max 2000), store `commentsForDriver` into the `driver` note (merged, default ON) and `commentsForDispatcher` into `other` (office only); ask the owner only if the robot report shows FI-7 gaps.
4. **Airport address display** — an airport leg arrives as `address: 'PRG'`, so `origin_address` is just the code. D-15 says "as today"; a readable line (`address1` + code) is a small improvement but changes what navigation receives. Recommendation: keep `origin_address` as today in this phase, show the parts block and airport line for context.
5. **Over 50 passengers / payload cap** — slice to 50 with `passengerCount` as sent; no refusal.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | tests, scripts | yes | v24.14.1 | — |
| `node_modules` in the worktree | `npx vitest`, `npx tsc` | **no** (`ls node_modules` empty in `/Users/romanustyugov/Desktop/Prestigo-wt-phase96`) | — | Orchestrator runs `npm install` (blocked in subagents) or links the main checkout's modules; I could not run the suite or measure the `tsc` baseline (documented baseline: 8 old errors in `tests/`) |
| Supabase MCP | apply migration 109, smoke, backfill apply | orchestrator only (executors have none) | — | Executors write SQL + a rolled-back smoke file; orchestrator applies before the code ships |
| Google Routes API key | live proof of `intermediates` | owner/orchestrator scripts only (never read `.env.local`) | — | Unit tests mock `fetch`; one owner-run live call with 1 stop (A2) |

**Missing dependencies with no fallback:** none blocking planning. **With fallback:** `node_modules` (orchestrator).

## Validation Architecture

> `workflow.nyquist_validation` is absent in `.planning/config.json` (only `workflow._auto_chain_active` and `use_worktrees` are set), so this section is included.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest ^4.1.1 (jsdom default; `// @vitest-environment node` per file for pure/route/migration tests) |
| Config file | `vitest.config.ts` (setup `tests/setup.ts`, alias `@` -> repo root) |
| Quick run command | `npx vitest run tests/<file>` (never `vitest related` — crashes here) |
| Full suite command | `npx vitest run` (~90 s; known timeouts under load: `seo-volume-pages`, `sitemap`, `tour-sitemap`, `quote-builder` — pass alone [CITED: 95 deferred-items.md]) |
| Type check | `npx tsc --noEmit` (~7 s; baseline 8 old errors in `tests/` only) |
| Gate | the `verify` skill before any commit |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| RECV-04 | mapper keeps all passengers, `middleName`, each phone (deduped, <=50 chars), count, name sign; zod no longer fails on a 31+ char phone | unit | `npx vitest run tests/gnet-reservation-content.test.ts` | ❌ Wave 0 |
| RECV-04 | route passes `p_booking.content`, `special_requests` null, lead passenger in `client_*`, placeholders only when missing | route | `npx vitest run tests/gnet-farmin.test.ts` | ✅ rewrite assertions |
| RECV-04/05/06/NOTE | `gnet_write_content` text contract (clamps, ordinality positions, advisory lock, upsert keeps `visible_to_driver`, REVOKE/GRANT, SECURITY DEFINER, no `pickup_utc`) | migration text | `npx vitest run tests/migration-109.test.ts` | ❌ Wave 0 |
| RECV-05 | parts: airport IATA `^[A-Z]{3}$`, line from `address1`, postcode from `zipCode`, flightInfo clamps; stop rows `free_minutes 0` | unit | same mapper test | ❌ Wave 0 |
| RECV-06 | Routes request includes `intermediates` in order; stop without waypoint -> `no_waypoint`; QUOTE refuses | unit | `npx vitest run tests/gnet-geo.test.ts tests/gnet-price-deliver.test.ts tests/gnet-farmin.test.ts` | ✅ extend |
| RECV-07 | `formatBookedDuration`, `booked_minutes` written, price still ceil hours | unit | mapper + `tests/gnet-farmin.test.ts` | ❌/✅ |
| NOTE-01 | context -> scope map, merge, defaults, affiliate never visible, unknown -> `other` OFF | unit | mapper test | ❌ Wave 0 |
| NOTE-02 | driver loader returns driver-visible notes only; serialized props contain no affiliate/other body | unit | `npx vitest run tests/reservation-content.test.ts` | ❌ Wave 0 |
| D-05 | phones absent before pickup-1h (null pickup fails closed), present inside, never for ended links; legacy response page same | unit/RSC | `npx vitest run tests/driver-reservation-gate.test.ts tests/driver-cabinet-ride-detail.test.tsx` | ❌ + ✅ update |
| D-03 | `isOverCapacity` per class (3/3/6) | unit | `npx vitest run tests/reservation-display.test.ts` | ❌ Wave 0 |
| D-04 | placeholder detection ("name not given", "phone not given") | unit | same | ❌ Wave 0 |
| D-06 | four driver emails contain no name/phone/notes | unit | `npx vitest run tests/driver-accept-email.test.ts tests/driver-cabinet-assign-email.test.ts tests/cron-reminder-24h.test.ts tests/cron-reminder-2h.test.ts` | ✅ update |
| D-07 | calendar lines | unit | `npx vitest run tests/google-calendar-sync.test.ts` | ✅ extend |
| D-08 | switch route: 401/403/400/422 order, affiliate/name_sign refused, audit row | route | `npx vitest run tests/admin-booking-notes.test.ts` | ❌ Wave 0 |
| D-11 | backfill script maps `raw_payload`, idempotent, skips finished/empty payload | unit | `npx vitest run tests/backfill-gnet-content.test.ts` | ❌ Wave 0 |
| Erasure | 109 `erasure_anonymise_person` = 096 body + deletes/nulls; REVOKE/GRANT | migration text | `npx vitest run tests/migration-109.test.ts tests/migration-096.test.ts tests/erasure-payment-pii.test.ts` | ❌ + ✅ update 096 pin |
| UI | admin passengers/parts/notes blocks, board card `+N`, over-capacity badge, driver passenger list & hint | component | `npx vitest run tests/booking-detail-panel.test.tsx tests/dispatch-board.test.tsx tests/driver-trip-screen.test.tsx` | ✅ extend |
| Isolation | no client contact select under `lib/driver-cabinet` | static | `npx vitest run tests/driver-cabinet-security.test.ts` | ✅ unchanged |

### Sampling Rate
- **Per task commit:** the focused test file(s) of the task + `npx tsc --noEmit`
- **Per wave merge:** `npx vitest run tests/gnet-*.test.ts tests/driver-*.test.ts* tests/migration-*.test.ts tests/erasure*.test.ts`
- **Phase gate:** full `npx vitest run` green, then the live smoke by the orchestrator

### Wave 0 Gaps
- [ ] `tests/gnet-reservation-content.test.ts` — mapper limits, notes map, phones, stops (RECV-04..07, NOTE-01)
- [ ] `tests/reservation-display.test.ts` — gate, capacity, placeholders, duration label
- [ ] `tests/reservation-content.test.ts` — driver vs office loader filters
- [ ] `tests/migration-109.test.ts` + `.planning/phases/96-.../96-0x-smoke-109.sql` (rolled-back live smoke, pattern of `.planning/phases/95-.../95-02-smoke-106-107.sql`)
- [ ] `tests/admin-booking-notes.test.ts`, `tests/backfill-gnet-content.test.ts`
- [ ] shared fixture: a GNet payload with 3 passengers (two phones each), address parts, airport leg with `flightInfo`, 2 stops, all note contexts, hourly `totalTripDuration: '150'`
- [ ] `npm install` in the worktree (orchestrator) — none of the commands run without it

## Security Domain

> `security_enforcement` is not set to false in config, so this section is included. Roadmap marks the phase not security-relevant, but partner text is untrusted and D-05 is an access-control change; recommend a `security:` prefix on the loader/gate/switch-route commits.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (existing token / cabinet session untouched) | — |
| V3 Session Management | no | — |
| V4 Access Control | **yes** | Server-side phone gate and note filter in one loader; admin guard order on the switch route; affiliate/name_sign immutable |
| V5 Input Validation | **yes** | zod at the route + mapper clamps + SQL clamps; NO_CRLF on single-line fields; strip NUL |
| V6 Cryptography | no | — |
| V8 Data Protection | **yes** | Deny-all RLS on the three tables (already), erasure statements, no PII in logs (ids and fixed codes only) |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Stored XSS via partner text (names, notes, name sign) | Tampering | React text nodes only; emails through `escapeHtml`; calendar plain text; no `dangerouslySetInnerHTML` (cabinet test enforces) |
| Office-only text reaching the driver (affiliate, unknown context, account) | Information disclosure | DB CHECK + query filter + serializer allow-list + test that scans props |
| Phone leak through RSC payload before the window | Information disclosure | Omit from the object server side; null pickup fails closed |
| IDOR on the switch route | Elevation | admin guard, uuid check, booking must be `gnet`, scope allow-list |
| CHECK-violation retry storm (availability) | DoS | clamps, tests, no unbounded fields reach the RPC |
| SMTP header injection in passenger email | Tampering | existing `NO_CRLF` + `email()`; keep on new fields |
| PII retention | Information disclosure | erasure covers passengers, parts, notes, stop parts, `raw_payload` (already) |

## Sources

### Primary (HIGH confidence — opened this session)
- Repo files read in full or in the cited ranges: `.planning/phases/96-.../96-CONTEXT.md`, `supabase/migrations/105_gnet_intake.sql`, `106_gnet_reservation_content.sql`, `108_gnet_intake_review_fixes.sql`, `app/api/gnet/farmin/route.ts`, `lib/gnet-intake.ts`, `lib/gnet-location.ts`, `lib/gnet-geo.ts`, `lib/gnet-price-deliver.ts`, `lib/booking-stops.ts`, `lib/gnet-booking-info.ts`, `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx`, `TripDetails.tsx`, `TripScreen.tsx` (ranges), `app/(internal)/driver/response/page.tsx`, `lib/driver-cabinet/ride-detail.ts`, `lib/email.ts` driver sections, `lib/driver-accept-email.ts`, `lib/google-calendar.ts`, `components/admin/BookingDetailPanel.tsx`, `TripRouteSection.tsx`, `gnet/GnetBookingBits.tsx`, `bookingTypes.ts`, `types/booking.ts`, `tests/gnet-intake-migration.test.ts`, `tests/migration-096.test.ts`, `tests/driver-cabinet-security.test.ts`
- `.planning/REQUIREMENTS.md`, `.planning/ROADMAP.md` (Phase 96), `.planning/phases/95-reliable-intake-partner-mapping/95-RESEARCH.md`, `95-07-LIVE-APPLY.md`

### Secondary (MEDIUM confidence — official docs fetched this session)
- docs.grdd.dev/platform-api/reservations/send-trip.md (passenger, location, notes, duration fields)
- docs.grdd.dev/platform-api/sending-reservations.md (notes locations; "notes array holds Driver Notes and Affiliate Notes")
- docs.grdd.dev/gnet-platform/certification (six Farm In checks; no FI-4/5/7 field detail)
- developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes (`intermediates`, up to 25)

### Tertiary (LOW confidence)
- Context7 was unavailable (needs OAuth); no claim depends on it.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — no new package; versions read from `package.json`
- Architecture: HIGH — built on files read this session and the 95 patterns (same-signature RPC replace, advisory lock, deny-all tables)
- Pitfalls: HIGH for code-derived (CHECK retry storm, stripped passenger keys, test pins, extra driver exits); MEDIUM for GNet-derived payload behaviour (A1-A3, A5)

**Research date:** 2026-12-16
**Valid until:** 30 days for the code findings (the main checkout is edited by another session; re-check `lib/gnet-*.ts` and `driver/trip` files for drift before planning); the GNet payload assumptions hold only until the first robot payload is inspected.
