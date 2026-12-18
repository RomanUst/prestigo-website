# Phase 96: Reservation Content — Passengers, Addresses, Stops & Notes - Context

**Gathered:** 2026-12-16
**Status:** Ready for planning

<domain>
## Phase Boundary

Everything a GNet partner sends with a reservation is stored in its own place and shown to dispatch and to the driver: every passenger (first name, last name, each phone), the passenger count and the name sign; pickup, drop-off and stop addresses in parts plus airport code, airline and flight number; intermediate stops in the order sent, counted in the stored distance and starting price; the booked duration of an hourly trip; and trip, pickup, drop-off, stop, driver and affiliate notes each in its own field. The tables exist since Phase 95 (migration 106) but have no writer and no reader; this phase adds both.

Requirements: RECV-04, RECV-05, RECV-06, RECV-07, NOTE-01, NOTE-02. Robot checks: FI-4, FI-5, FI-7, supports FI-9.

Not in this phase: status delivery and REJECT (97); fleet directory, vehicle as its own record, closing charge lines (98); partner UPDATE/CANCEL rework (99 — but it will write through the stores built here); the evidence view and exchange log (100).

</domain>

<decisions>
## Implementation Decisions

### Passengers
- **D-01:** The driver sees every passenger of the reservation with the name and every phone number; each number has its own call and SMS action (same `tel:`/`sms:` pattern the single passenger row has today). Dispatch sees the same full list in the admin booking view.
- **D-02:** The name sign is shown to the driver as its own clearly labelled line in the passenger block, with the exact text the partner sent, next to the passenger count. No line when the partner sent no name sign. Dispatch sees it too.
- **D-03:** When the passenger count exceeds what the dispatched class seats, the reservation is still accepted and gets a visible marker in the admin booking view and on the dispatch board ("more passengers than seats"). No automatic refusal; the office changes the class or declines by hand (REJECT arrives in Phase 97). Closes the item left open by Phase 95.
- **D-04:** Missing passenger data is shown honestly: "phone not given" / "name not given" instead of the placeholders written today (`GNet`, `Partner`, `unknown`, `noreply@gnet.local`). No call or SMS action without a number; the driver gets a "contact the office" hint in that case.

### Driver visibility of client contact data (applies to ALL bookings, not only GNet)
- **D-05:** Passenger phone numbers (and the call/SMS actions) are visible to the driver only from 1 hour before pickup until the trip ends. Before that the driver sees names, the name sign, the count, the route, notes and stops, but no phone numbers. Owner decision; it applies to site bookings as well as partner bookings, on the driver cabinet and the trip sheet. The gate must be enforced where the data is loaded (server side), not only hidden in the UI. — **Reversibility:** costly — it changes what every driver surface returns for every booking; undoing it means touching the cabinet, the trip sheet and the driver response page again.
- **D-06:** Emails to the driver (assignment email, accepted email) carry only the date and time, the pickup and the drop-off. No client name, no phone, no notes. The driver opens the cabinet for the rest. Applies to all bookings. **Clarified 2026-12-16 (owner, after research):** this covers every email to the driver — the assignment and accepted emails, the 24 h and 2 h reminder emails and the cabinet offer email. Remove the client name (including the first-name row of the offer email), phone, notes, passenger and luggage counts and flight from all of them; keep the stops and landing rows, the driver fee and the booking reference.
- **D-07:** The office Google Calendar event is office-only and keeps full data: all passengers, stops, and the notes on separate labelled lines instead of the combined text.

### Notes
- **D-08:** Every partner note in the admin has a "show to driver" switch, so the office decides per note.
- **D-09:** Default state when a reservation arrives: trip, pickup, drop-off, stop and driver notes are ON (visible to the driver); the office can switch any of them off. The affiliate note is never visible to the driver and has no switch. The partner account number and the requested vehicle type stop being note text for the driver at all — they are office information (already shown by the Phase 95 GNet blocks).
- **D-10:** A note whose GNet `context` is unknown, or that has no context, goes to the office only, shown with the context as sent, switch OFF; the office may switch it on. Nothing unrecognised reaches the driver by default.
- **D-11:** Existing GNet bookings that are not yet finished (not completed, not cancelled) are re-parsed from the stored `gnet_bookings.raw_payload` into the new fields, so the driver stops seeing office lines on upcoming trips. Finished and cancelled bookings stay as they are.

### Stops, price and hourly duration
- **D-12:** Partner stops are stored in order in `booking_stops` and shown to dispatch and to the driver. The stored distance and the starting price are computed along the route through all stops in order.
- **D-13:** The starting price takes stops into account through distance only. Time spent at a stop IS charged to the partner, but on the actual time spent, as a separate line when the trip is closed — that is Phase 98 (closing charge lines). Phase 96 stores the stops and adds no waiting fee to the starting price. This supersedes the roadmap planning note "partner trips take no per-stop waiting fee": no fee at intake, a fee on actual time at close.
- **D-14:** An hourly reservation shows its booked duration exactly as the partner sent it ("2 h 30 min"), to dispatch and to the driver. The price keeps using hours rounded up as today. The exact minutes must therefore be stored.

### Addresses
- **D-15:** The driver sees each address as one readable line as today, plus an airport line (airport code, airline, flight number) on an airport leg. In the admin booking view the single line stays and the separate parts (line, city, state, postcode, country) open underneath it for pickup, drop-off and each stop — that is the FI-4 evidence.

### Gap closure decisions (owner, 2026-12-18)
- **D-16 (answers Q1, extends D-08/D-09/D-10):** On a partner UPDATE, a trip, pickup, drop-off, stop or driver note whose text is new to the booking (changed text, a new note, a note sent again after it was dropped, a stop note moved by a stop removal) arrives hidden from the driver until the office switches it on. Text the office already decided keeps its decision; the name sign always follows the partner; the affiliate note is never shown. The D-09 defaults apply only to the first write of a reservation. Implemented as rule R5 in migration 110.
- **D-17 (answers Q2, extends D-05):** Phone numbers close when the booking is completed, cancelled or a no-show, and at the latest 12 hours after pickup plus the booked duration (`PHONE_TRAIL_MS`).
- **D-18 (answers Q3):** An erasure request from a passenger who is not the lead passenger erases the personal data of the whole booking (names, contacts, addresses, notes, raw payload); accounting data stays.

### Carried forward (locked earlier — not re-discussed)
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

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope and requirements
- `.planning/ROADMAP.md` § "Phase 96: Reservation Content — Passengers, Addresses, Stops & Notes" — goal, 5 success criteria, planning notes (note D-13 supersedes the waiting-fee sentence)
- `.planning/ROADMAP.md` §§ Phase 98, 99, 100 — closing charge lines (stop time), UPDATE writing through these stores, evidence view
- `.planning/REQUIREMENTS.md` — RECV-04..07, NOTE-01, NOTE-02, CERT-02 and the "Robot check coverage" table (FI-4, FI-5, FI-7, FI-9)
- `.planning/phases/95-reliable-intake-partner-mapping/95-CONTEXT.md` — decisions D-11, D-15, D-16, D-17 that still bind this phase
- `.planning/phases/95-reliable-intake-partner-mapping/95-RESEARCH.md` (around line 306) — payload shapes, the open question on the driver-note source, the erasure obligation

### GNet external docs (not in repo)
- docs.grdd.dev/gnet-platform/certification — what FI-4, FI-5, FI-7 grade
- docs.grdd.dev — Farm In payload format (passengers, locations, stops, notes)

### Schema
- `supabase/migrations/106_gnet_reservation_content.sql` — `booking_passengers`, `booking_location_parts`, `booking_notes`, new `booking_stops` columns; header says no writer exists yet and erasure must be extended
- `supabase/migrations/108_gnet_intake_review_fixes.sql` — `gnet_intake_new`, the intake RPC that writes only flat `bookings` columns today
- `supabase/migrations/089_stops_landing_extra_charges.sql` — `booking_stops` base (`free_minutes` NOT NULL without default)

### Code to change
- `app/api/gnet/farmin/route.ts` — Zod schema (passenger schema strips unknown keys), `buildNotes` (1000-char combined text), first-passenger-only mapping, hourly rounding, UPDATE branch
- `lib/gnet-price-deliver.ts`, `lib/gnet-geo.ts` — distance and starting price, pickup to drop-off only today
- `lib/booking-stops.ts` — `attachStops`, `STOP_COLUMNS` without the new columns
- `lib/gnet-booking-info.ts` — `attachGnetInfo`, selects no passenger data
- `components/admin/BookingDetailPanel.tsx`, `components/admin/TripRouteSection.tsx`, `components/admin/gnet/GnetBookingBits.tsx`, `components/admin/dispatch/BoardCard.tsx` — admin display
- `TripScreenForToken.tsx`, `TripScreen.tsx`, `TripDetails.tsx` (driver trip sheet and cabinet share one loader), cabinet `rides.ts` / `offers.ts` / `ride-detail.ts`, `driver/response/page.tsx` — driver display and the 1-hour phone gate
- `lib/email.ts` (driver assignment email, ~2179), `lib/driver-accept-email.ts` — driver emails reduced to date and route
- `lib/google-calendar.ts` (~143–187) — office calendar description

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `gnet_bookings.raw_payload` holds the parsed payload of every accepted reservation — source for the D-11 re-parse (keys stripped by the schema, e.g. `phones[]`, are not in it).
- `PassengerRow` in `TripScreen.tsx` already renders `tel:` and `sms:` links for one phone.
- `attachStops` / `TripRouteSection` already list stops for site bookings (address, wait, fee).
- Phase 95 GNet blocks in the booking detail (vehicle, partner, price marker) — place for passengers, notes and the over-capacity marker.
- `computeOutboundLegTotal` + `getPricingConfig` — starting-price engine; the deferred `gnet.price` job is where the routed distance is computed.

### Established Patterns
- New content tables are deny-all RLS, service role only; reads go through server loaders.
- One driver loader serves both the trip sheet and the cabinet — one place for the phone gate.
- TEXT + CHECK for state columns; SECURITY DEFINER RPCs need REVOKE from PUBLIC, anon, authenticated after DROP+CREATE.
- Next migration number is 109.

### Integration Points
- Intake RPC (`gnet_intake_new`) and the Farm In route — write passengers, location parts, stops, notes, exact minutes.
- Driver loader — passengers list, name sign, count, duration, driver-visible notes only, time-gated phones.
- Everything that reads `special_requests` today (driver screens, driver emails, calendar, CRM lead mapping) carries office-only lines to the driver; each reader must be checked.

</code_context>

<specifics>
## Specific Ideas

- Owner on driver emails: "only the date, from and to, without client data — client data is visible only 1 hour before the trip in the app". Clarified: the 1-hour rule hides phone numbers only, and applies to all bookings.
- Owner on stop charges: the stop fee is based on how much time is actually spent at the stop, settled when the trip is closed.
- Note visibility is an office decision per note, with safe defaults so the robot's FI-7 check passes without a manual step.

</specifics>

<deferred>
## Deferred Ideas

- **Name sign for all bookings with "send to tablet"** — a name board for every booking (not only GNet) that can be pushed to a tablet. New capability, own phase.
- **Invoices** — generating and issuing invoices and tax documents (faktury). New capability, own phase; raised twice by the owner as a next priority.
- **Vehicle as its own record, separate from the driver** — a car is either tied to one driver or used in turn by several drivers. Belongs to Phase 98 (fleet directory); carry this requirement into the Phase 98 discussion.
- **Client email when the driver accepts** — for site (non-GNet) clients: once the assigned driver accepts, the client automatically gets an email with the booking, driver and car details. The template already exists (`scripts/email-templates/driver-assigned.mjs`, untracked in the main checkout, not yet in the repo). New capability, own phase; raised twice by the owner as a next priority.
- **Charging the partner for actual time at stops** — the charge line itself is Phase 98 (see D-13).

</deferred>

---

*Phase: 96-Reservation Content — Passengers, Addresses, Stops & Notes*
*Context gathered: 2026-12-16*
