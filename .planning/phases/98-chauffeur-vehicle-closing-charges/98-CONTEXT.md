# Phase 98: Chauffeur, Vehicle & Closing Charges - Context

**Gathered:** 2026-12-19
**Status:** Ready for planning

<domain>
## Phase Boundary

GNet sees who is driving, in which car and what the trip cost, all from real records. The office keeps a fleet directory (make, model, colour, plate, year, class) and every assignment carries one vehicle from it; what GNet receives about the vehicle comes only from that record. ASSIGNED carries the chauffeur's name and phone and is observable before EN_ROUTE. CLOSE carries charge lines (base fare plus waiting) that add up to the total, and the office can correct the lines and send CLOSE again. A change of vehicle after assignment reaches GNet in the same update that already carries a driver change (97 D-08).

Requirements: STAT-04, STAT-05, STAT-06, STAT-07 (vehicle-change half). Robot checks: FI-13, FI-14, FI-15, FI-16.

Owner widened one point during discussion: the driver/vehicle split is not GNet-only. The vehicle is its own record for ALL bookings, so every reader of today's free-text `drivers.vehicle_info` moves to the fleet record in this phase (D-02).

Not in this phase: partner UPDATE/CANCEL handling (99), evidence view and exchange log screens (100), continuous GPS tracking (101), charge lines other than waiting, vehicle and driver compliance checks, affiliate companies, self-registration.

</domain>

<decisions>
## Implementation Decisions

### Fleet directory and its link to drivers (STAT-05)
- **D-01:** Driver and vehicle are two separate records. A driver card holds one optional default vehicle picked from the fleet. The same vehicle may be the default of several drivers (a car used in turn). The default is pre-filled at assignment and the office can replace it.
- **D-02:** The split applies to all bookings, not only GNet. The free-text vehicle field leaves the driver card; every place that shows a car reads the fleet vehicle of the assignment instead: GNet push, client reminder emails (24 h and 2 h), the driver trip sheet and cabinet, the office calendar event, the cancel email path. — **Reversibility:** costly — it rewires every reader of `drivers.vehicle_info` / `drivers.vehicle_plate` (emails, cabinet, calendar, push); undoing it means touching all of them again.
- **D-03:** The fleet lives in its own sidebar section "Fleet", next to "Drivers" — not inside the GNet section (this supersedes the Phase 95 D-10 note that the fleet directory would be added under GNet). A vehicle can be linked to a driver from the Fleet section and from the driver card.
- **D-04:** The office fills the fleet by hand the first time. No automatic migration from the old free text. Until a driver has a default vehicle the old text may be shown next to the picker as a hint only.
- **D-05:** A vehicle is switched off, not deleted (`fleet_vehicles.active`). Switching off a vehicle that sits on future trips: the office first sees the list of those trips and confirms. On confirm, the default is cleared on every driver that had it, and each not-yet-started trip with that vehicle loses its whole assignment — vehicle AND driver — and goes back to the office for a fresh assignment; the removed driver is notified. For a partner trip nothing is sent to GNet on that step back (97 D-05: the GNet block shows "Partner has ASSIGNED, we show Confirmed"); the new assignment then sends the new chauffeur and vehicle.

### Vehicle on the trip (STAT-05, STAT-07)
- **D-06:** A partner (GNet) booking cannot be assigned without a vehicle. A site booking can; it then carries a "vehicle not chosen" mark until the office picks one.
- **D-07:** Class rule: only an upgrade is allowed, never a downgrade. A Business (E-Class) booking may run on a First Class (S-Class) or Business Van (V-Class) vehicle. A First Class booking takes only First Class. A Business Van booking takes only Business Van. The picker offers only vehicles the rule allows, matching class first; the server enforces the same rule.
- **D-08:** Only the office changes the vehicle of an assigned trip, at any step until the trip has ended. The driver sees the vehicle and cannot change it.
- **D-09:** The change-driver dialog always asks about the vehicle too: keep the current one, take the new driver's default, or pick another. Driver and vehicle can each be changed on their own.
- **D-10:** A vehicle change on a partner trip after ASSIGNED was delivered is sent to GNet right away, through the same update row that carries a driver change (97 D-08, the one exception to the once-only rule). Before ASSIGNED is delivered nothing extra is sent; ASSIGNED itself carries the vehicle.
- **D-11:** The driver sees the trip's vehicle in the cabinet and on the trip sheet, and gets a push notification when the office changes it.
- **D-12:** Client reminder emails for site bookings show make, model, colour and plate. No vehicle line when the trip has no vehicle.

### Chauffeur details (STAT-04)
- **D-13:** The partner receives the driver's own phone number from the driver card, as today. No office number, no separate "partner number" field.

### Waiting and charge lines (STAT-06)
- **D-14:** In this phase the only extra charge line is waiting. CLOSE carries the base fare line plus waiting lines. Parking, tolls and free "other" lines are deferred.
- **D-15:** Waiting at an intermediate stop is measured from the driver's own marks in the app: "at the stop" and "left the stop" for each stop. The buttons appear on every booking that has stops, site bookings included; the time becomes a charge line only on partner trips (on site bookings the office just sees the actual time).
- **D-16:** With each mark the app stores the time and the phone's position at that moment, and the office sees both when closing the trip — proof of where and when the driver was. A mark is still saved when the phone gives no position. Continuous tracking stays in Phase 101.
- **D-17:** Stop waiting is charged at the class waiting rate from the admin (`pricing_config.waiting_rate_per_15min`, the same rate site bookings use), every started 15 minutes, with no free minutes at a stop.
- **D-18:** Waiting at the pickup is charged too: the time from the scheduled pickup time until "passenger on board", minus free minutes — 15 for a normal pickup, 60 for an airport meet. Both numbers are editable in the admin. Same rate and 15-minute blocks as D-17.
- **D-19:** In the close dialog the office sees the minutes per stop and at the pickup, can correct them or type them in when the driver made no marks; the amount is recomputed from the rate. The office can also change the base fare. The total is always the sum of the lines and is never typed in, so lines and total cannot disagree. This replaces the editable total of 97 D-14; the result is still stored in `gnet_bookings.closed_total_eur` (97 D-22) and `agreed_amount_eur` is not overwritten.
- **D-20:** Amounts are EUR (97 D-18). The wire codes for the base and waiting lines must be GNet-documented fee types — research confirms them before they are fixed (roadmap planning note).

### Corrected close (STAT-06)
- **D-21:** After CLOSE was delivered the office can correct base fare and minutes and send CLOSE again, any number of times, for 30 days after the first delivered CLOSE. After that the action disappears and the exchange is closed for good. A corrected CLOSE is the one allowed message after the exchange has ended (exception to 97 D-17); nothing else is sent. — **Reversibility:** costly — it opens the terminal rule of the Phase 97 ledger (migrations 111/112, live) for one code and needs a new migration plus the test double.
- **D-22:** The GNet block of the booking lists every CLOSE that was sent: date, who sent it, the lines and the total. The latest one is marked as the one in force.

### Owner answers after research (2026-12-19)
- **D-23:** Client reminder emails (24 h and 2 h) are sent for bookings in status `confirmed` AND `assigned`, so the vehicle line of D-12 reaches the client. More clients get reminders than today; that is intended.
- **D-24:** Pickup waiting (D-18) is counted from the scheduled pickup time only, never from the driver's arrival. Owner: the driver has no right to be late and must be on site 5–10 minutes before the start. A late "on location" mark does not move the start of the count.
- **D-25:** On an upgrade the waiting rate is the rate of the class the partner booked, not the class of the vehicle that drove.
- **D-26:** Stop-mark positions are stored for all bookings with stops, with no automatic purge. They are erased only by a client erasure request (the erasure function nulls the coordinates).
- **D-27:** The new free-minute settings (15 normal / 60 airport, D-18) are their own pair of admin settings, separate from the existing no-show waiting pair (30 / 60).
- **D-05 as applied in the UI-SPEC:** every not-yet-started trip with the switched-off vehicle loses driver AND vehicle, with no exception. A trip that was `assigned` goes back to `confirmed`; a trip that is still pending or unpaid keeps its status. Trips already en route or later are left untouched and flagged.
- **D-28:** Migration numbers: prod and `origin/main` end at 112 (two files share 112) as of 2026-12-19; this phase starts at 113. Re-check prod `list_migrations` right before applying.
- **D-20 as refined by research:** GNet documents no fee code for waiting. The lines use `type: EXTRA_SERVICE`, `code: waiting` held in constants, the base line keeps `CHARGE` / `base`; the owner asks support@grdd.net which type and code GNet expects, and the constants change if the answer differs.

### Carried forward (locked earlier — not re-discussed)
- The driver change after ASSIGNED already reaches GNet (97 D-08); CLOSE is an office action, never automatic (97 D-13); "awaiting close" marker (97 D-15); no CLOSE after NO_SHOW (97 D-16).
- Each code reaches GNet once, in order; failed pushes retry and can be re-sent by hand (97 D-07, D-10, D-12).
- Partner bookings skip every money path (hold, capture, no-show fee, extra charge). Charge lines are a statement to the partner, not a card charge.
- Drivers see passenger phone numbers only from 1 hour before pickup (96 D-05); driver emails carry date and route only (96 D-06) — a vehicle line does not go into driver emails.
- `bookings.status` is written only through `advance_booking_status`. A push never blocks the admin or driver action that caused it.
- Partner- and office-typed text is plain text. No hard-coded prices in `app/` or `components/`. New EN strings need real translations in all locales.
- GNet credentials stay in env; never read `.env.local`; live GNet calls only from owner-run scripts.
- Migrations 111 and 112 are live and never edited; new work goes to the next free number — check prod `list_migrations` and `origin/main` before picking it (112 is double-used).

### Claude's Discretion
- How ASSIGNED is kept observable before EN_ROUTE for the robot (FI-13 baseline "needs review") — ordering, spacing or the test procedure; for research against docs.grdd.dev.
- Where the default vehicle is stored on the driver, what happens to the `vehicle_info` / `vehicle_plate` columns (keep read-only, drop later), and the `year` field GNet may or may not accept on the wire.
- Table shape for stop marks and their positions, for closing lines and for the CLOSE versions; whether pickup waiting needs its own marks or reuses the existing trip steps.
- Trips already in progress when their vehicle is switched off (D-05 covers not-yet-started trips): suggested rule is to leave them untouched and flag them.
- Vehicle shown on the dispatch board card and in the bookings list; wording of all marks, dialogs, the push notification and the email line.
- Rounding of minutes at the block boundary, the cap on typed minutes, and what the close dialog shows when the class has no waiting rate set (suggested: block the waiting line with a plain hint to set the rate).
- Whether a site booking's existing prepaid stop waiting (`booking_stops.wait_minutes`) is shown next to the actual time.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope and requirements
- `.planning/ROADMAP.md` § "Phase 98: Chauffeur, Vehicle & Closing Charges" — goal, 4 success criteria, planning notes (fee types to check; owner input on the vehicle record and stop time)
- `.planning/REQUIREMENTS.md` — STAT-04, STAT-05, STAT-06, STAT-07 and the "Robot check coverage" table (FI-13, FI-14, FI-15, FI-16)
- `.planning/PROJECT.md` — "GNet (2026-12)" context paragraph
- `.planning/phases/97-reliable-status-delivery/97-CONTEXT.md` — D-05, D-07, D-08, D-13..D-18, D-21, D-22 (ledger rules this phase builds on and the two exceptions it adds)
- `.planning/phases/97-reliable-status-delivery/97-RESEARCH.md` — `ProviderStatusUpdate`, `Fee`, `Chauffeur`, `Vehicle` shapes; assumptions A2 (fee lines) and A3 (repeat of the furthest code for a change)
- `.planning/phases/97-reliable-status-delivery/97-UAT.md`, `97-REVIEW-DISPOSITION.md` — deferred live checks and open review findings on the push engine
- `.planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-CONTEXT.md` — D-05, D-06 (driver visibility rules), D-12, D-13 (stops; stop time charged at close)
- `.planning/phases/95-reliable-intake-partner-mapping/95-CONTEXT.md` — D-08, D-09 (Requested vs Dispatched class), D-10 (GNet admin section; fleet placement superseded by D-03 here)

### GNet external docs (not in repo)
- docs.grdd.dev `platform-api/openapi.json` — `ProviderStatusUpdate`, `Fee` (documented fee types and codes), `Chauffeur`, `Vehicle`
- docs.grdd.dev/gnet-platform/certification — what FI-13, FI-14, FI-15, FI-16 grade
- Baseline robot report `0494892c-43b5-469e-a06a-87c3073e9e72` (dashboard.grdd.net → Integration robot → Certification)

### Schema
- `supabase/migrations/107_gnet_fleet_exchange_log.sql` — `fleet_vehicles` (make, model, color, plate unique, year, vehicle_class, active) and `driver_assignments.vehicle_id`; no reader or writer yet
- `supabase/migrations/100_driver_cabinet.sql` — `drivers.vehicle_plate`
- `supabase/migrations/089_stops_landing_extra_charges.sql` — `booking_stops`, `pricing_config.waiting_rate_per_15min`
- `supabase/migrations/111_gnet_status_pushes.sql`, `supabase/migrations/112_gnet_push_review_fixes.sql` — push ledger and its plan/claim/record RPCs (live; do not edit)
- `supabase/migrations/103_gnet_agreed_amount.sql` — `gnet_bookings.agreed_amount_eur`

### Code to change
- `lib/gnet-push.ts` — `loadPushDetails` (`MODEL_BY_CLASS`, `FLEET_COLOUR`, `PLATE_RE`, `drivers.vehicle_info`): replace with the fleet record of the assignment; update row for driver/vehicle change; CLOSE context
- `lib/gnet-client.ts` — `GnetVehicle`, `GnetFee`, `gnetBaseFee`, `buildStatusBody` (lines must add up to `totalAmount`)
- `tests/helpers/gnet-ledger-double.ts` — in-memory ledger that must follow any ledger rule change
- `app/api/admin/bookings/[id]/assign/route.ts` — assignment and re-assignment; vehicle choice, class rule, partner "no vehicle" block
- `app/api/admin/bookings/[id]/gnet-close/route.ts`, `components/admin/gnet/GnetCloseTripDialog.tsx` — close action and dialog (single total today)
- `components/admin/gnet/GnetPushBlock.tsx`, `components/admin/gnet/GnetBookingBits.tsx`, `lib/gnet-booking-info.ts` — GNet block and its read model (CLOSE versions, vehicle)
- `components/admin/DriverForm.tsx`, `components/admin/DriversTable.tsx`, `app/api/admin/drivers/route.ts`, `app/api/admin/drivers/[id]/route.ts` — driver card: free text out, default vehicle in
- `app/api/cron/reminder-24h/route.ts`, `app/api/cron/reminder-2h/route.ts`, `lib/email.ts` (~3027–3098), `lib/payments/cancel.ts` (~282), `lib/google-calendar.ts` (~318) — readers of `vehicle_info`
- `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx`, `lib/driver-cabinet/profile.ts`, `lib/driver-trip-step.ts` — driver surfaces: vehicle shown, stop marks added
- `lib/stops.ts`, `lib/booking-stops.ts`, `lib/airport-pickup.ts` — existing stop and free-wait helpers (site stops use 15 free minutes; partner stops use none, D-17)

### Stale — do not use
- `.planning/research/*.md` — v5.0 research; not about GNet. Phase research must be fresh.

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `fleet_vehicles` and `driver_assignments.vehicle_id` exist since migration 107 (deny-all RLS, service role only); `vehicle_class` uses the same three values as bookings.
- Admin CRUD pattern of the GNet section (`GnetPartnersPanel`, `GnetVehicleTypesPanel`, forms, `/api/admin/gnet/*`) and of `drivers` — template for the Fleet section.
- The Phase 97 push engine: `update` ledger rows already re-send the furthest delivered code with fresh chauffeur, vehicle and price data; `fees` on `GnetPushDetails` are sent as given.
- Driver trip steps (`lib/driver-trip-step.ts`) and the cabinet push notifications — pattern for stop marks and the "vehicle changed" push.
- `pricing_config.waiting_rate_per_15min` and `lib/stops.ts` block maths — rate and 15-minute block logic.

### Established Patterns
- Business state lives in Supabase migrations with TEXT + CHECK columns; SECURITY DEFINER RPCs need REVOKE from PUBLIC, anon, authenticated after DROP+CREATE.
- Pushes run inside `after()` with the service client and never throw into the request.
- New content tables are deny-all RLS; reads go through server loaders; one driver loader serves the trip sheet and the cabinet.
- Admin UI uses theme tokens, no hex literals; `components/admin/Modal`; 400 vs 422 two-step parse in admin routes.

### Integration Points
- `loadPushDetails` is the single place the vehicle and chauffeur blocks are built.
- The assign route is the single writer of the assignment; it already handles re-assignment at en_route / on_location / on_board.
- The close route and dialog are the single writer of `closed_total_eur` and the CLOSE ledger row; D-21 needs the ledger to accept a repeated CLOSE after the exchange ended.
- Admin sidebar — new "Fleet" entry.

</code_context>

<specifics>
## Specific Ideas

- Owner: "driver and vehicle are two different subjects — the driver can always be changed, and the vehicle separately", for all bookings, not only GNet.
- Owner: "only an upgrade is allowed, never a downgrade".
- Owner on waiting: it is calculated from the time the driver presses in the app that he is standing at an intermediate stop; plus the real position "to avoid misunderstandings and to confirm where and when the driver was".
- Owner on a switched-off vehicle: trips already assigned go back to the office for re-assignment (driver and vehicle both removed).
- Owner on changing the driver: the same request also asks which vehicle.

</specifics>

<deferred>
## Deferred Ideas

- **Vehicle compliance checks** — insurance, STK (roadworthiness) and TZD expiry dates on the vehicle; a vehicle can become unfit for a booking. New capability, own phase.
- **Driver compliance checks** — expired licence and similar; a driver can become unfit for a booking. New capability, own phase.
- **Affiliate (subcontractor) companies** — affiliate records and linking fleet vehicles to an affiliate from the Fleet section. No affiliate entity exists today. Own phase.
- **Self-registration** — a company or a solo driver registers and enters all driver and vehicle data. Own phase; replaces the manual fleet entry of D-04.
- **Other charge lines** — parking, tolls, night surcharge, free "other" line on CLOSE. Not wanted now ("only waiting for now").
- **Continuous position tracking** — full route trail of the driver; Phase 101 (STAT-08). This phase stores a position only with each stop mark.
- **Driver changes the vehicle in the cabinet** — not chosen; office only.

</deferred>

---

*Phase: 98-Chauffeur, Vehicle & Closing Charges*
*Context gathered: 2026-12-19*
