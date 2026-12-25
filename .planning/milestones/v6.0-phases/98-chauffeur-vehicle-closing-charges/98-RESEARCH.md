# Phase 98: Chauffeur, Vehicle & Closing Charges - Research

**Researched:** 2026-12-19
**Domain:** GNet provider status updates (chauffeur, vehicle, CLOSE charge lines), a fleet directory that replaces free-text vehicle data for ALL bookings, driver stop marks with positions, a corrected CLOSE on the Phase 97 push ledger. Stack: Next.js 16 + Supabase (Postgres RPCs) + QStash outbox, all already in the repo.
**Confidence:** MEDIUM-HIGH (repo facts HIGH, read this session; GNet wire facts HIGH where the docs state them, LOW for how the robot grades FI-13..FI-16, which no public page defines)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Fleet directory and its link to drivers (STAT-05)**
- **D-01:** Driver and vehicle are two separate records. A driver card holds one optional default vehicle picked from the fleet. The same vehicle may be the default of several drivers (a car used in turn). The default is pre-filled at assignment and the office can replace it.
- **D-02:** The split applies to all bookings, not only GNet. The free-text vehicle field leaves the driver card; every place that shows a car reads the fleet vehicle of the assignment instead: GNet push, client reminder emails (24 h and 2 h), the driver trip sheet and cabinet, the office calendar event, the cancel email path. — **Reversibility:** costly — it rewires every reader of `drivers.vehicle_info` / `drivers.vehicle_plate` (emails, cabinet, calendar, push); undoing it means touching all of them again.
- **D-03:** The fleet lives in its own sidebar section "Fleet", next to "Drivers" — not inside the GNet section (this supersedes the Phase 95 D-10 note that the fleet directory would be added under GNet). A vehicle can be linked to a driver from the Fleet section and from the driver card.
- **D-04:** The office fills the fleet by hand the first time. No automatic migration from the old free text. Until a driver has a default vehicle the old text may be shown next to the picker as a hint only.
- **D-05:** A vehicle is switched off, not deleted (`fleet_vehicles.active`). Switching off a vehicle that sits on future trips: the office first sees the list of those trips and confirms. On confirm, the default is cleared on every driver that had it, and each not-yet-started trip with that vehicle loses its whole assignment — vehicle AND driver — and goes back to the office for a fresh assignment; the removed driver is notified. For a partner trip nothing is sent to GNet on that step back (97 D-05: the GNet block shows "Partner has ASSIGNED, we show Confirmed"); the new assignment then sends the new chauffeur and vehicle.

**Vehicle on the trip (STAT-05, STAT-07)**
- **D-06:** A partner (GNet) booking cannot be assigned without a vehicle. A site booking can; it then carries a "vehicle not chosen" mark until the office picks one.
- **D-07:** Class rule: only an upgrade is allowed, never a downgrade. A Business (E-Class) booking may run on a First Class (S-Class) or Business Van (V-Class) vehicle. A First Class booking takes only First Class. A Business Van booking takes only Business Van. The picker offers only vehicles the rule allows, matching class first; the server enforces the same rule.
- **D-08:** Only the office changes the vehicle of an assigned trip, at any step until the trip has ended. The driver sees the vehicle and cannot change it.
- **D-09:** The change-driver dialog always asks about the vehicle too: keep the current one, take the new driver's default, or pick another. Driver and vehicle can each be changed on their own.
- **D-10:** A vehicle change on a partner trip after ASSIGNED was delivered is sent to GNet right away, through the same update row that carries a driver change (97 D-08, the one exception to the once-only rule). Before ASSIGNED is delivered nothing extra is sent; ASSIGNED itself carries the vehicle.
- **D-11:** The driver sees the trip's vehicle in the cabinet and on the trip sheet, and gets a push notification when the office changes it.
- **D-12:** Client reminder emails for site bookings show make, model, colour and plate. No vehicle line when the trip has no vehicle.

**Chauffeur details (STAT-04)**
- **D-13:** The partner receives the driver's own phone number from the driver card, as today. No office number, no separate "partner number" field.

**Waiting and charge lines (STAT-06)**
- **D-14:** In this phase the only extra charge line is waiting. CLOSE carries the base fare line plus waiting lines. Parking, tolls and free "other" lines are deferred.
- **D-15:** Waiting at an intermediate stop is measured from the driver's own marks in the app: "at the stop" and "left the stop" for each stop. The buttons appear on every booking that has stops, site bookings included; the time becomes a charge line only on partner trips (on site bookings the office just sees the actual time).
- **D-16:** With each mark the app stores the time and the phone's position at that moment, and the office sees both when closing the trip — proof of where and when the driver was. A mark is still saved when the phone gives no position. Continuous tracking stays in Phase 101.
- **D-17:** Stop waiting is charged at the class waiting rate from the admin (`pricing_config.waiting_rate_per_15min`, the same rate site bookings use), every started 15 minutes, with no free minutes at a stop.
- **D-18:** Waiting at the pickup is charged too: the time from the scheduled pickup time until "passenger on board", minus free minutes — 15 for a normal pickup, 60 for an airport meet. Both numbers are editable in the admin. Same rate and 15-minute blocks as D-17.
- **D-19:** In the close dialog the office sees the minutes per stop and at the pickup, can correct them or type them in when the driver made no marks; the amount is recomputed from the rate. The office can also change the base fare. The total is always the sum of the lines and is never typed in, so lines and total cannot disagree. This replaces the editable total of 97 D-14; the result is still stored in `gnet_bookings.closed_total_eur` (97 D-22) and `agreed_amount_eur` is not overwritten.
- **D-20:** Amounts are EUR (97 D-18). The wire codes for the base and waiting lines must be GNet-documented fee types — research confirms them before they are fixed (roadmap planning note).

**Corrected close (STAT-06)**
- **D-21:** After CLOSE was delivered the office can correct base fare and minutes and send CLOSE again, any number of times, for 30 days after the first delivered CLOSE. After that the action disappears and the exchange is closed for good. A corrected CLOSE is the one allowed message after the exchange has ended (exception to 97 D-17); nothing else is sent. — **Reversibility:** costly — it opens the terminal rule of the Phase 97 ledger (migrations 111/112, live) for one code and needs a new migration plus the test double.
- **D-22:** The GNet block of the booking lists every CLOSE that was sent: date, who sent it, the lines and the total. The latest one is marked as the one in force.

**Carried forward (locked earlier — not re-discussed)**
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

### Deferred Ideas (OUT OF SCOPE)
- **Vehicle compliance checks** — insurance, STK (roadworthiness) and TZD expiry dates on the vehicle; a vehicle can become unfit for a booking. New capability, own phase.
- **Driver compliance checks** — expired licence and similar; a driver can become unfit for a booking. New capability, own phase.
- **Affiliate (subcontractor) companies** — affiliate records and linking fleet vehicles to an affiliate from the Fleet section. No affiliate entity exists today. Own phase.
- **Self-registration** — a company or a solo driver registers and enters all driver and vehicle data. Own phase; replaces the manual fleet entry of D-04.
- **Other charge lines** — parking, tolls, night surcharge, free "other" line on CLOSE. Not wanted now ("only waiting for now").
- **Continuous position tracking** — full route trail of the driver; Phase 101 (STAT-08). This phase stores a position only with each stop mark.
- **Driver changes the vehicle in the cabinet** — not chosen; office only.
</user_constraints>

## Project Constraints (from CLAUDE.md)

Read from `/Users/romanustyugov/Desktop/Prestigo/CLAUDE.md` (the worktree has no copy). Directives that bind this phase:
- Type check `npx tsc --noEmit` (baseline: old errors in `tests/` only); lint `npx eslint --quiet <files>`; tests `npx vitest run [files]`; **`vitest related` crashes here, grep `tests/` instead**; full gate = the `verify` skill; dev server only via `preview_start`, never `npm run dev` in Bash.
- No hard-coded `€` prices in `app/` or `components/` (pre-commit enforces). The close dialog, the fleet screens and the waiting hint must take every amount from the API; the rate comes from `pricing_config`. The wire currency constant lives in `lib/gnet-push-state.ts` (`GNET_PRICE_CURRENCY = 'EUR'`, line 73).
- No secrets or `.env*` in commits; never read `.env.local`.
- New EN strings in `messages/en.json` need real translations in all locales (never run `scripts/i18n-translate.mjs --dry-run`). The admin, driver and email screens touched here are English-only inline strings today, so no `messages/` change is expected; do not add public-site strings.
- Security work (auth, CSRF, validation, rate limits): run tests and commit with the `security:` prefix (applies to the stop-mark route and the Permissions-Policy change).
- Admin UI uses theme tokens only; `tests/admin-no-hardcoded-colors.test.ts` pins it.
- Project rules from memory that bind the SQL: TEXT + CHECK never ENUM; after `DROP`+`CREATE` of a SECURITY DEFINER function re-`REVOKE ... FROM PUBLIC, anon, authenticated`; executors have no Supabase MCP (orchestrator applies migrations and runs the smoke); never edit live migrations 111/112; stage explicit paths (another session edits the main checkout).

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| STAT-04 | ASSIGNED carries the chauffeur's name and phone and is observable before EN_ROUTE (FI-13) | `Chauffeur` wire fields confirmed (R1); phone can be the empty string today (R14) so partner assign must refuse a driver without a phone; FI-13 grading is not public (Open Question 6); spacing lever = `GNET_PUSH_SEND_GAP_MS` (lib/gnet-push-state.ts:63) |
| STAT-05 | Vehicle make, model, colour, plate, year from a record linked to the assignment (FI-14) | `fleet_vehicles` + `driver_assignments.vehicle_id` exist (107:23-35, 107:69-70); wire fields `make, model, year, plateNo, vColor, vehicleId, vehicleType` (R1); one new loader replaces `MODEL_BY_CLASS / FLEET_COLOUR / PLATE_RE` (gnet-push.ts:30-40) |
| STAT-06 | CLOSE carries base + waiting lines that add up to the total; corrected CLOSE (FI-15) | Fee schema + types (R2); repeated CLOSE is documented as allowed (R3); close-lines maths in integer cents; ledger carve-out for a corrected CLOSE (R4, Architecture 3) |
| STAT-07 (vehicle half) | Changing the vehicle at any step sends the new chauffeur and vehicle (FI-16) | Phase 97 `update` rows already repeat the furthest code (112:82-104); the vehicle change only needs a writer route + a fresh vehicle read in the loader (Architecture 4) |
</phase_requirements>

## Summary

The GNet side is small: the documented provider-update body already has everything needed (`chauffeur`, `vehicle`, `fees[]`, `totalAmount`), the docs explicitly say a provider may resend CLOSE with revised amounts, and Phase 97's ledger already produces `update` rows for a driver change. What is NOT documented anywhere public is (a) any fee code for waiting or parking, (b) how the Integration Robot grades FI-13..FI-16, and (c) a plate or colour field on the provider-update vehicle schema (the callback side documents `vehicle.plateNo` and `vehicle.vColor`, which the repo already sends and which passed FI-14 in the baseline). Those three are Assumptions with a one-constant swap, not blockers.

The bulk of the work is internal and wide: D-02 rewires every reader of `drivers.vehicle_info` (13 production files, 19 test files), the fleet gets its own admin section, the assign route learns about vehicles, the driver trip sheet gets stop marks with browser geolocation, and the close dialog becomes a line editor with versions. Eight repo facts found while reading change the plan and must be in the tasks: the 24h/2h client reminders skip every booking whose status is `assigned` (R6); the whole site sends `Permissions-Policy: geolocation=()`, which blocks stop positions (R7); the partner UPDATE writer deletes and re-inserts all `booking_stops` (R8); the live erasure function must learn the new position data (R9); the calendar trigger ignores a vehicle-only change (R10); `getAcceptedDriver` returns the first accepted row, not the newest (R11); the driver cabinet and offer lists do not look at `bookings.driver_id`, so a released assignment must be marked declined to disappear (R12); and the corrected CLOSE needs `gnet_push_claim` and `gnet_push_manual_resend` replaced, because both refuse a closed exchange (R4).

**Primary recommendation:** Add two new migrations (numbers to be confirmed, see Open Question 9): one for fleet/assignment/settings/release (default vehicle on `drivers`, `released_at` on assignments, free-minute settings, calendar trigger, release RPC) and one for stop marks, close versions and the corrected-CLOSE ledger carve-out (the corrected CLOSE is a `kind='update', code='CLOSE'` ledger row inserted by its own RPC, with `gnet_push_claim` / `gnet_push_manual_resend` replaced to let exactly that row through a closed exchange). Keep the push engine and the 111/112 rules untouched otherwise: the vehicle is one fresh read inside `loadPushDetails`, a vehicle change reuses `pushGnetForTransition({kind:'update'})`, and CLOSE lines are built from a pinned `gnet_close_versions` row by pure integer-cent maths.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Fleet directory CRUD, deactivate with trip list | API / Backend (admin routes + RPC) | Browser (Fleet page, modals) | Writes behind `getAdminUser`; deactivate-with-release must be one transaction (Database RPC) |
| Class rule (upgrade only), partner "vehicle required" | API / Backend (one shared pure module) | Browser (picker filters with the same module) | Server is the authority (D-07); the picker only mirrors it |
| Vehicle + chauffeur on the wire | API / Backend (`loadPushDetails`) | Database (assignment + fleet read) | Single place both blocks are built (CONTEXT integration points) |
| Vehicle change → GNet update | API (new vehicle route) → push engine | Database (`gnet_push_plan` update row) | Reuses Phase 97 `update` rows |
| Corrected CLOSE rules (30 days, one allowed code) | Database (RPC + claim carve-out) | API route, test double | Only Postgres can serialise instances; same reasoning as Phase 97 |
| Stop marks (time + position) | Browser (geolocation) → API token route | Database (marks table via RPC) | Position exists only in the phone; server stamps the time |
| Waiting maths, close lines | API (pure lib, integer cents) | Browser (shows, edits minutes only) | Total never typed in (D-19): the client sends minutes and base, never amounts |
| Pickup waiting inputs | Database (`booking_status_log`, `bookings`, settings) | API loader | Timestamps already exist; no new marks needed |
| Release of trips when a vehicle is switched off | Database (RPC, one transaction) | API (notify drivers after commit) | Backward status step must bypass the TS transition table |
| Driver/office notifications | API (`sendDriverPush`, email) | — | Existing push + plain-email helpers |

## Standard Stack

### Core (all already in the repo, no new package)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| next | ^16.2.3 | route handlers, `after()` for pushes, Permissions-Policy header | already used by all push callers [VERIFIED: lib/gnet-push.ts imports, package.json via 97-RESEARCH] |
| @supabase/supabase-js | ^2.101.0 | service client, `.rpc()` | repo RPC pattern (111/112) |
| zod | 4.3.6 | strict body schemas | repo convention |
| web-push | in repo | cabinet push (`sendDriverPush`) | [VERIFIED: lib/driver-cabinet/push.ts:11 `import webpush from 'web-push'`] |
| vitest | ^4.1.5 (ran this session) | tests | baseline run: 6 files, 196 tests pass |

### Supporting (repo modules to reuse)
| Module | Purpose | When to Use |
|--------|---------|-------------|
| `lib/gnet-push.ts` `pushGnetForTransition({kind:'update'})` | vehicle change and re-assign push | after any driver/vehicle write |
| `lib/stops.ts` `extraWaitingBlocks`, `WAIT_BLOCK_MIN`, `MAX_EXTRA_WAIT_MIN` | every started 15 min, cap 480 | stop waiting (D-17) and pickup waiting after the free minutes |
| `lib/pricing-config.ts` `getPricingConfig().waitingRate` | per-class rate, absent when NULL or 0 | the rate source; absent = block the waiting line with a hint |
| `lib/no-show-wait.ts` `isAirportPickup` | coordinates/address airport test | airport meet fallback (see Architecture 7) |
| `lib/driver-cabinet/push.ts` `sendDriverPush` | push to every stored browser of a driver, silent no-op without VAPID | "vehicle changed" and "trip removed" notices |
| `lib/driver-cabinet/assignments.ts` `newestAssignmentByBooking` | newest assignment per booking | which assignment row is "the" assignment |
| `components/admin/Modal`, `adminFieldStyles`, GNet panels | admin UI | Fleet page and dialogs |
| `tests/helpers/latest-migration.ts` | text contract tests answer from the LAST definition of a function | every new migration test |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `driver_assignments.vehicle_id` as the vehicle of a trip | a new `bookings.vehicle_id` | column already exists (107) and the CONTEXT names it; a booking column would also need an `advance_booking_status` patch key. Chosen: assignment column, read through one helper that keys on the NEWEST assignment of the booking |
| Corrected CLOSE as a `kind='update'`, `code='CLOSE'` row | a second `kind='status'` CLOSE row | the unique index `gnet_status_pushes_once ON (booking_id, code) WHERE kind = 'status' AND state <> 'superseded'` (111:98-100) forbids a second live status CLOSE; an `update` row needs no CHECK or index change |
| `status='declined'` + `released_at` for a released assignment | a new `released` status value | the CHECK of `driver_assignments.status` is not in the repo (table predates the migrations folder); every cabinet reader already treats `declined` as dead |

**Installation:** none. **Version verification:** nothing is installed; vitest 4.1.5 was observed running this session.

## Package Legitimacy Audit

No external packages are installed by this phase. Audit not applicable. **Packages removed due to [SLOP] verdict:** none. **Packages flagged [SUS]:** none.

## Critical Findings (verified this session)

| # | Finding | Evidence | Planner impact |
|---|---------|----------|----------------|
| R1 | **Wire `Vehicle` and `Chauffeur`.** Provider-update schema: `Vehicle` = `vehicleId, vehicleType, make, model, year, vin, mileage, passengerCount` (all strings); `Chauffeur` = `chauffeurId, firstName, lastName, email, phoneNumber, picURL`. The provider-update schema has NO plate and NO colour field; the callback-side vehicle table (what the sender receives) lists `vehicle.plateNo` ("Plate # of the vehicle."), `vehicle.vColor` ("Color of the vehicle.") and `vehicle.year` ("Year of the vehicle."). The repo already sends `plateNo` and `vColor`; FI-14 passed in the baseline. | [CITED: docs.grdd.dev/platform-api/openapi.json components.schemas.Vehicle, Chauffeur]; [CITED: docs.grdd.dev/platform-api/reference/webhook-callbacks.md vehicle table]; [VERIFIED: lib/gnet-client.ts:74-80] `export type GnetVehicle = { make?: string; model?: string; plateNo?: string; vColor?: string; vehicleType?: string }`; [VERIFIED: REQUIREMENTS.md:92] `FI-14 Vehicle detail | Blocking | Pass` | Keep `plateNo` + `vColor` (proven), ADD `year` (string) and `vehicleId` (fleet id as string, lets GNet see a vehicle change). Extend `GnetVehicle` with `year?`, `vehicleId?`. Never send `vin`, `mileage`, chauffeur `email` or `picURL` (D-13 asks name + phone only) |
| R2 | **`Fee` types and codes.** `Fee.type` has no enum; description: "Fee type, e.g. CHARGE, EXPENSE, EXTRA_SERVICE, OTHER." `Fee.code` example is only `base`. No waiting, parking or stop code is documented anywhere (object-model, openapi, FAQ, build-with-ai). GNet's own sample callback uses `{ "type": "EXPENSE", ..., "code": "fixedcharge", "description": "Meet & Greet" }` and `"code": "percentagecharge", "description": "Driver Gratuity"`. The current base line is `type CHARGE, code base`. | [CITED: docs.grdd.dev/platform-api/openapi.json Fee]; [CITED: docs.grdd.dev/platform-api/reference/object-model.md `fees.code` "Fee code. On a quote option, the provider's booking class ID."]; [CITED: docs.grdd.dev/gnet-platform/build-with-ai.md sample callback]; [VERIFIED: lib/gnet-client.ts:119-127] `type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive'` | D-20 cannot be met literally: there is no GNet-documented code for waiting. Use `type: 'EXTRA_SERVICE'`, `code: 'waiting'`, free-text description, behind two named constants (Assumption A2), and ask support@grdd.net. Keep base as `CHARGE/base` (FI-15 Pass baseline) |
| R3 | **A repeated CLOSE is documented.** FAQ "Are amounts final at CLOSE?": "Treat them as final at CLOSE, but be able to accept a correction"; "a provider can resend CLOSE with revised amounts." `totalAmount` is "an estimate" until CLOSE. The docs say nothing about a repeated CLOSE on the provider-update endpoint itself and the robot flows never exercise it. | [CITED: docs.grdd.dev/gnet-platform/integration-faq.md "CLOSE, amounts, and fees"]; [CITED: webhook-callbacks.md `totalAmount`] | D-21 is protocol-legal. Risk: FI-11 ("No updates after the trip ends", Warning) could flag a message after CLOSE if a robot run is still open; a correction is a manual office action, never part of a robot run (Assumption A5) |
| R4 | **Both `gnet_push_claim` and `gnet_push_manual_resend` refuse a closed exchange, and `gnet_push_plan` too.** | [VERIFIED: 112:230-232] `IF v_closed_at IS NOT NULL THEN RETURN jsonb_build_object('row', NULL, 'reason', 'exchange_closed', ...`; [VERIFIED: 112:64-66] plan returns `'exchange_closed'`; [VERIFIED: 111:701-703] `IF v_closed_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'closed', ...`; [VERIFIED: 111:393-403 as copied in 112] record closes the exchange only for `v_row.kind = 'status' AND v_row.code IN ('CANCEL', 'REJECT', 'NO_SHOW', 'CLOSE')` | Corrected CLOSE must NOT go through plan (own RPC inserts the row). Claim and manual_resend get a narrow carve-out (Architecture 3). Record needs no change: an `update` row never re-closes |
| R5 | **Phase 97 vehicle data is a constant + a guess.** `MODEL_BY_CLASS` (E-Class/S-Class/V-Class), `FLEET_COLOUR = 'Black'`, `PLATE_RE`, `drivers.vehicle_info` as plate; the vehicle goes out only when a driver row exists. | [VERIFIED: lib/gnet-push.ts:30-40, 82-101] | Replaced wholesale by one fleet read (Architecture 4). The vehicle block must go out whenever an assignment has a vehicle, but the chauffeur and the vehicle still ship together (assign requires both on a partner trip) |
| R6 | **Client reminders skip every `assigned` booking.** Both crons select only `confirmed`; assigning a driver moves the booking to `assigned` (assign route `canTransitionToAssigned`, `VALID_TRANSITIONS.confirmed` includes `assigned`). So a reminder with a driver or vehicle line is, in practice, never sent. | [VERIFIED: app/api/cron/reminder-24h/route.ts:61] `.in('status', ['confirmed'])`; [VERIFIED: app/api/cron/reminder-2h/route.ts:74] `if (booking.status !== 'confirmed') {`; [VERIFIED: lib/booking-transitions.ts:20] `confirmed:   ['assigned', 'completed', 'cancelled'],` | D-12 is unreachable unless the status filters widen to `confirmed` + `assigned`. This changes who gets a client reminder (Open Question 1). Verify with a prod count first (orchestrator, Supabase MCP) |
| R7 | **Geolocation is blocked site-wide.** `Permissions-Policy: camera=(), microphone=(), geolocation=()` is in the shared headers of every path. | [VERIFIED: next.config.ts:163-164] `key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()"`; header test [VERIFIED: tests/next-config-headers.test.ts:73] pins `/embed` equal to the global value | D-16 needs a `/driver/:path*` entry (listed after the global one, like the existing Referrer-Policy override) with `geolocation=(self)`. Add a header test. Without it `navigator.geolocation` always errors and every mark is saved without a position |
| R8 | **The partner UPDATE writer wipes stops.** `gnet_write_content` runs `DELETE FROM public.booking_stops WHERE booking_id = p_booking_id;` then re-inserts. A stop-marks table with a FK to `booking_stops.id` would lose its marks (CASCADE) or block the writer. | [VERIFIED: supabase/migrations/109_gnet_reservation_content_writers.sql:124] | Key marks by `(booking_id, stop_position)` with NO FK to `booking_stops`. Phase 99 owns what happens to marks when the partner changes the stop list; note it in the migration header |
| R9 | **The live erasure function must learn the positions.** `erasure_anonymise_person` was last redefined in 109 (`CREATE OR REPLACE FUNCTION public.erasure_anonymise_person(p_request_id uuid)` at line 366) and nulls stop addresses and coordinates at 521-524. Mark positions are location data of the same trip. | [VERIFIED: 109:366, 109:519-524] `UPDATE public.booking_stops bs SET address = NULL, lat = NULL, lng = NULL` | New migration copies the 109 body character for character (as 109 did for 096) plus one statement nulling mark coordinates; the existing text tests read the LAST definition. Alternative if the owner prefers: marks keep no coordinates for site bookings (Open Question 10) |
| R10 | **A vehicle-only change does not re-sync the calendar.** | [VERIFIED: 063:101-105] `AFTER INSERT OR UPDATE OF status ON public.driver_assignments` | New migration re-creates the trigger as `UPDATE OF status, vehicle_id` (and `released_at`) |
| R11 | **`getAcceptedDriver` returns the FIRST accepted row, not the newest.** After a re-assign A(accepted) → B(pending) the email and calendar still name A. | [VERIFIED: lib/email.ts:3037] `.find(da => da.status === 'accepted')`; reassign inserts a new row each time (assign route:83-86) | Do not bolt the vehicle onto this helper. New helper picks the booking's newest assignment whose `driver_id = bookings.driver_id` and reads vehicle and driver from it |
| R12 | **Cabinet lists ignore `bookings.driver_id`.** Offers and rides use assignment status + "newest assignment" + booking status only. The trip link is dead only through `hasTripIdentity` (driver_id match). A trip taken away from a driver (D-05) would stay in his cabinet unless the assignment is marked. | [VERIFIED: lib/driver-cabinet/offers.ts header] "An offer is live only when the assignment is pending, is the newest assignment of its booking, and the booking is neither terminal nor already started."; [VERIFIED: lib/driver-trip-step.ts:132-138] `hasTripIdentity` | Release sets the newest assignment `status='declined'` + `released_at`, and `bookings.driver_id = NULL`. Stats (`offersAcceptedPercent`) must exclude `released_at IS NOT NULL` |
| R13 | **No-show waiting is NOT the paid free minutes.** `DEFAULT_CITY_MIN = 30`, `DEFAULT_AIRPORT_MIN = 60` in `pricing_globals.noshow_wait_city_min / noshow_wait_airport_min`; D-18 wants 15 / 60 for paid waiting. | [VERIFIED: lib/no-show-wait.ts:12-13] `export const DEFAULT_CITY_MIN = 30` / `export const DEFAULT_AIRPORT_MIN = 60` | Two NEW `pricing_globals` columns (default 15 and 60) + the existing settings route/form; do not reuse the no-show pair |
| R14 | **A driver can have an empty phone.** `phone` is NOT NULL and the create route stores `''` when omitted; `loadPushDetails` omits `phoneNumber` when falsy. | [VERIFIED: app/api/admin/drivers/route.ts:53] `phone: parsed.data.phone ?? '',   // NOT NULL in schema`; [VERIFIED: lib/gnet-push.ts:94] `if (driver.phone) chauffeur.phoneNumber = String(driver.phone)` | STAT-04: assign route refuses a driver without a phone on a partner booking (`driver_phone_missing`, 422). Likely contributor to the FI-13 "needs review" if the robot driver had no phone (Assumption A1) |
| R15 | **`fleet_vehicles.vehicle_class` is nullable and unique plate is not normalised.** | [VERIFIED: 107:30] `vehicle_class text CHECK (vehicle_class IS NULL OR vehicle_class IN ('business', 'first_class', 'business_van')),`; [VERIFIED: 107:34] `CONSTRAINT fleet_vehicles_plate_key UNIQUE (plate)` | No writer exists yet (107 header), so the new migration can `SET NOT NULL` on class (check the live row count is 0 in the smoke) and add a unique index on the normalised plate; routes normalise (trim, collapse spaces, upper-case) |
| R16 | **`driver_assignments.status` CHECK is not in the repo.** The table predates the migrations folder; only its later columns (060, 061, 107) are there. Code writes `pending`, `accepted`, `declined`. | [VERIFIED: grep of supabase/migrations: no `CREATE TABLE` for `driver_assignments`]; [VERIFIED: app/api/driver/respond/route.ts:13] `action: z.enum(['accepted', 'declined'])` | Orchestrator reads the live CHECK (`pg_get_constraintdef`) before the release RPC is written; the plan uses only the three known values |

## Architecture Patterns

### System Architecture Diagram

```
 OFFICE (admin)                                         DRIVER (token sheet / cabinet)            GNET
 Fleet page ──POST/PATCH──► /api/admin/fleet ─────┐        ▲ trip sheet shows vehicle              ▲
 Driver card (default vehicle)                    │        │ stop buttons ─► POST /api/driver/trip/[token]/progress
 Assign dialog {driver, vehicle?} ─► assign route ┤        │      {action:'stop_mark',stop,event,geo?}  (token + rate limit)
 Change vehicle ─► /api/admin/bookings/[id]/vehicle┤        │                         │ RPC driver_mark_stop (server time)
 Deactivate vehicle ─► preview list ─► confirm ───┤        │                         ▼
 Close dialog {base, minutes per stop/pickup} ─┐  │        │                booking_stop_marks (booking_id, position)
 Correct CLOSE (≤30 d) ────────────────────────┤  │        │
                                               ▼  ▼        │
   class rule (lib/fleet.ts, pure)  ──►  Postgres RPCs (113/114)  ◄── booking_status_log (on_location / on_board times)
   waiting maths (lib/gnet-close-lines.ts, integer cents)    │
                                               │             │ writes: driver_assignments.vehicle_id, bookings.driver_id,
                                               │             │ gnet_close_versions, gnet_status_pushes (CLOSE | update rows)
                                               ▼             │
                        pushGnetForTransition({kind:'update'}) / deliverPlannedGnetPushes     (Phase 97 engine, unchanged)
                                               │ plan ► claim ► loadPushDetails (FLEET READ) ► buildGnetPushRequest ► pushGnetStatus
                                               └──────────────────────────────────────────────────────────────────────────────► GNet
   Readers moved to the fleet vehicle of the NEWEST assignment: GNet push, reminder crons (24h, 2h), calendar event,
   driver trip sheet + cabinet (rides, You tab), cancel email path; (vehicle_info/vehicle_plate columns stay, read-only)
```

### Recommended Project Structure
```
supabase/migrations/113_fleet_vehicle_assignment.sql   # number to be confirmed (Open Question 9)
supabase/migrations/114_gnet_close_lines_stop_marks.sql # number to be confirmed
lib/fleet.ts                      # pure: class rule, plate normalisation, wire mapping, label (client-safe)
lib/fleet-vehicle.ts              # server: loadTripVehicle(bookingId) over the newest assignment; list helpers
lib/gnet-close-lines.ts           # pure: minutes -> blocks -> cents -> lines -> total; wire fee lines
lib/stop-marks.ts                 # server: mark RPC wrapper, read for the close dialog
app/api/admin/fleet/route.ts, fleet/[id]/route.ts, fleet/[id]/trips/route.ts
app/api/admin/bookings/[id]/vehicle/route.ts
app/api/admin/bookings/[id]/gnet-close/route.ts   # GET prefill (+versions), POST first close with lines
app/api/admin/bookings/[id]/gnet-close-correct/route.ts
app/(internal)/admin/(dashboard)/fleet/page.tsx + components/admin/fleet/*
```

### Pattern 1: The vehicle of a trip is read from the newest assignment (D-02, R11)
**What:** one server helper returns `{ assignmentId, driver, vehicle } | null` for a booking: newest `driver_assignments` row (created_at desc, id desc as in `newestAssignmentByBooking`) whose `driver_id = bookings.driver_id`, with `fleet_vehicles(make, model, color, plate, year, vehicle_class, id)` embedded. Readers: `loadPushDetails`, the two crons, the calendar sync, the trip sheet loader, the cabinet rides, the You tab, `notifyAssignedDriver`.
**Why not `getAcceptedDriver`:** R11. The crons keep `getAcceptedDriver` for the driver's name/email if the owner wants accepted-only behaviour, but the vehicle comes from the helper.
**Wire mapping (pure, `lib/fleet.ts`):**
```ts
// every key is a documented provider-update Vehicle key (R1) or the repo-proven plateNo / vColor
export function fleetVehicleToGnet(v: { id: string; make: string; model: string; color: string | null; plate: string; year: number | null }): GnetVehicle {
  return {
    vehicleId: v.id, make: v.make, model: v.model, plateNo: v.plate,
    ...(v.color ? { vColor: v.color } : {}), ...(v.year !== null ? { year: String(v.year) } : {}),
  }
}
```
`vehicleType` keeps coming from the partner's request (`raw_payload.preferredVehicleType`, gnet-push.ts:73-74), because FI-6 maps that type; for an upgrade the make/model differ from the requested type by design (Open Question 8).

### Pattern 2: Assign route, vehicle, class rule (D-01, D-06, D-07, D-09)
- Schema (strict, 422 on shape per the GNet admin routes; keep the file's existing 400 style for this legacy route): `{ driver_id: uuid, vehicle_id?: uuid | null }`. Absent `vehicle_id` = take `drivers.default_vehicle_id`; explicit `null` = no vehicle (site booking only).
- Checks before the insert at assign/route.ts:83-86: partner booking (`booking_source === 'gnet'`) → vehicle required (422 `vehicle_required`) and driver phone required (422 `driver_phone_missing`, R14); vehicle must exist and be `active` (422 `vehicle_inactive`); class rule from `lib/fleet.ts`:
```ts
const ALLOWED: Record<string, readonly string[]> = {   // D-07
  business: ['business', 'first_class', 'business_van'],
  first_class: ['first_class'],
  business_van: ['business_van'],
}
```
  Booking class = `bookings.vehicle_class` (the dispatched class, 95 D-08). Picker order: exact class first, then upgrades.
- Insert `driver_assignments` with `vehicle_id` in the same insert (the push reads it after the response, inside `after()`).
- On the first-assign path (`canTransitionToAssigned`) a GNet booking ALSO needs `pushGnetForTransition({kind:'update'})` after the status advance: when the booking comes back from a D-05 release, ASSIGNED is already delivered, so the status path plans nothing (`v_rank <= v_max` → `already_planned`, 112:147-150) and the new chauffeur and vehicle would never reach GNet. The update is idempotent: it returns `covered_by_open` when a pending ASSIGNED row exists (112:95-101).
- Re-assign branch (assign/route.ts:134-163) already pushes `kind:'update'`; leave as is. Driver change with the vehicle dialog (D-09) is one POST.

### Pattern 3: Corrected CLOSE on the ledger without editing 111/112 (D-21, R3, R4)
**New objects (migration 114):**
1. `gnet_close_versions(id, booking_id, version int, base_eur numeric(10,2), lines jsonb, total_eur numeric(10,2), created_at, created_by text, ledger_row_id uuid NULL)`; `UNIQUE (booking_id, version)`; deny-all RLS + `REVOKE ALL ... FROM anon, authenticated` (039/107 pattern). `lines` holds `[{kind:'stop'|'pickup', position?, minutes, blocks, rate_eur, amount_eur}]` (a snapshot of the rate, so a later rate change never rewrites a sent version).
2. `gnet_close_trip(uuid, numeric, jsonb ...)`: keep the live two-argument `gnet_close_trip(uuid, numeric)` untouched (Phase 97 code may deploy before 98); add `gnet_close_trip_lines(p_booking_id, p_base_eur, p_lines jsonb, p_actor text)`: same gates as 111:625-662 (exchange open, `completed`, no live CLOSE row), recomputes `total = base + sum(lines)` in cents inside SQL and refuses a mismatch (defence for D-19), inserts version 1, plans CLOSE via `gnet_push_plan(... extras {version:1})`, sets `closed_total_eur`.
3. `gnet_close_correct(p_booking_id, p_base_eur, p_lines jsonb, p_actor text)`: `FOR UPDATE` the `gnet_bookings` row; require `exchange_closed_code = 'CLOSE'` and `now() <= exchange_closed_at + interval '30 days'` (else `{status:'refused', reason:'window_over'}`); supersede any not-yet-delivered correction row (`state IN ('pending','failed','exhausted','refused')`, kind `update`, code `CLOSE`); insert version n+1; insert ledger row `(code 'CLOSE', kind 'update', extras {version:n+1})`; update `closed_total_eur`; enqueue the `gnet.push` watchdog exactly as plan does (112:175-181 key format `'gnet.push:' || id || ':s' || epoch`). It does NOT call `gnet_push_plan` (plan refuses a closed exchange).
4. `gnet_push_claim` re-created (copy of 112 plus the carve-out): while the exchange is closed with `exchange_closed_code = 'CLOSE'`, the head is chosen among rows `kind='update' AND code='CLOSE'` in open states; every other path still returns `exchange_closed`. `gnet_push_manual_resend` re-created (copy of 111) with the same carve-out so "Send again" works for a failed correction. `gnet_push_record` stays (an `update` row never ends the exchange: 112:393 requires `kind = 'status'`). Re-REVOKE all re-created functions (project gotcha).
5. Window: stored nowhere, derived: `exchange_closed_at + 30 days` where `exchange_closed_code = 'CLOSE'`. Legacy rows (backfill stamped `CLOSE` for old COMPLETE rows, 111:845-858) are correctable too; they have no version rows, so the dialog starts from `closed_total_eur` or the agreed price as base with no lines.
**Engine change (TS):** `GnetSendContext` gains `closeVersion: {version, base, lines, total} | null`; `loadSendContext` reads the version named by `row.extras.version` (else the latest, else the old single total); `buildGnetPushRequest` for `CLOSE` returns `totalAmount` = version total and `details.fees` = base + lines (the existing seam: "`fees` ... given lines are sent as they are", gnet-client.ts:103-107, and `buildStatusBody` uses `details.fees?.length ? details.fees : [gnetBaseFee(amount)]`, gnet-client.ts:177). Pin the wire total to `sum(fees)` in a unit test.
**Read model:** `summarizeGnetPush` gets `correctableUntil` (ISO) and `canResend` true for a failed correction on a closed exchange (today `canResend: waiting > 0 && exchangeOpen`, gnet-booking-info.ts:`canResend`); versions are fetched lazily by the GNet block (GET on the close route), not in the list query.
**Test double:** `tests/helpers/gnet-ledger-double.ts` must mirror: the claim carve-out (closed exchange still hands out an open `update`/`CLOSE` head), `correctClose` (window check with the injectable clock `setNow/advance`, supersede-unsent, version counter), `manual_resend` carve-out, and the fact that `record` of a CLOSE `update` row leaves `exchangeClosedAt` unchanged. Its header currently lists exactly the rules of 111+112; extend the header comment with the new migration.

### Pattern 4: Vehicle change = Phase 97 `update` row (D-10, STAT-07)
Phase 97 produces the row like this: assign route re-assign branch → `after(() => pushGnetForTransition({bookingId, bookingSource:'gnet', status: previousStatus, amountEur, logTag:'[assign:gnet-reassign]', kind:'update'}))` [VERIFIED: assign/route.ts:152-160] → `ledger.plan({target:null, kind:'update'})` → `gnet_push_plan` step (f) repeats the furthest `delivered`/`sending` chain code rank 1..6 and refuses with `nothing_delivered`, `covered_by_open` (pending/failed/exhausted rows), `booking_completed`, `exchange_closed` [VERIFIED: 112:82-104, 112:78-80]. The message content is built at send time by `loadPushDetails`, so the row needs no payload.
**What changes for a vehicle-only change:**
1. New route `PATCH /api/admin/bookings/[id]/vehicle` `{vehicle_id}`: guards (size → auth → uuid 400 → JSON 400 → zod 422), booking must not be terminal (D-08 "until the trip has ended"), booking must have a current assignment, class rule, vehicle active, then `UPDATE driver_assignments SET vehicle_id` on the newest assignment of the current driver (NOT a new assignment row: a new row would reset the driver's offer to pending and re-send the offer email); then `after(() => pushGnetForTransition({kind:'update', status: booking.status, ...}))` for partner bookings and `sendDriverPush` "Vehicle changed" for the driver (D-11).
2. `loadPushDetails` reads the vehicle from the helper of Pattern 1 (R5). Nothing in plan/claim/record changes.
3. After COMPLETE the update is refused by design (112:78-80); the vehicle route therefore refuses terminal bookings AND the GNet block shows nothing extra; the corrected CLOSE carries the final chauffeur and vehicle blocks as it does today (`details: { ...ctx.details }`, gnet-push.ts buildGnetPushRequest).

### Pattern 5: Stop marks and the driver trip sheet (D-15, D-16)
- **Transport:** extend the existing union `driverTripRequestSchema` (lib/driver-trip-step.ts:41-48) with one strict variant, e.g. `{ action: 'stop_mark', stop: 1..20, event: 'arrive' | 'leave', geo?: { lat, lng, accuracy } }`. The route (`app/api/driver/trip/[token]/progress/route.ts`) already enforces body size, the literal rate-limit key `'/api/driver/trip/progress'` (20 per window, lib/rate-limit.ts:45) and the CSRF prefix `'/api/driver/trip'` (middleware.ts:18). No new route, no new rate-limit key, no middleware change. The cabinet needs nothing extra: `app/(internal)/driver/(cabinet)/rides/[assignmentId]/page.tsx:37` renders `TripScreenForToken` with the assignment's own token.
- **Server rules:** identity via `hasTripIdentity`; only while `booking.status === 'on_board'`; time is the SERVER's `now()` (never the phone's clock); `arrive` is idempotent (second tap = 200 replay), `leave` needs an arrive; `geo` is validated (lat -90..90, lng -180..180, accuracy 0..100000) and a bad `geo` is DROPPED, not a 400, because "A mark is still saved when the phone gives no position" (D-16). One SECURITY DEFINER RPC `driver_mark_stop` does the upsert under the booking row lock. Never touches `bookings` (the file's invariant, driver-trip-step.ts header).
- **Table:** `booking_stop_marks(id, booking_id → bookings ON DELETE CASCADE, stop_position smallint 1..20, assignment_id uuid NULL → driver_assignments ON DELETE SET NULL, arrived_at timestamptz NOT NULL, arrived_lat/lng double precision, arrived_accuracy_m real, left_at, left_lat, left_lng, left_accuracy_m, UNIQUE (booking_id, stop_position))`, deny-all RLS. No FK to `booking_stops` (R8).
- **Browser:** `navigator.geolocation.getCurrentPosition(ok, fail, { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 })` on the tap; on error or timeout send the mark without `geo`. Needs R7. iOS standalone web apps may re-ask for permission (Assumption A8); the "saved without position" path covers it. Buttons live in the stops list of `TripScreen` (stops prop at TripScreen.tsx:63, rendered through `TripDetails`/map); both surfaces get it because one component serves both.
- **Privacy:** positions are location data (R9); do not log them (the repo rule for stop addresses, booking-stops.ts header: "errors and logs carry booking ids and fixed codes only"); the office sees them only inside the close dialog and the booking view.

### Pattern 6: Waiting maths and the close dialog (D-17, D-18, D-19)
All money in **integer cents**; the client sends minutes and the base, never an amount.
```ts
// lib/gnet-close-lines.ts (pure)
// stop waiting: every started 15 min, no free minutes (D-17)  -> extraWaitingBlocks(minutes)  [lib/stops.ts:98]
// pickup waiting: blocks = extraWaitingBlocks(max(0, waitedMin - freeMin))                   (D-18)
// line cents = blocks * rateCents; total cents = baseCents + sum(line cents)
// fee strings = (cents / 100).toFixed(2); totalAmount = (totalCents / 100).toFixed(2)
```
- Rate: `getPricingConfig().waitingRate[booking.vehicle_class]` (class of the BOOKING, Open Question 7). Missing rate → the dialog disables waiting lines and says "Set the waiting rate for this class in Pricing" (plain hint); the server returns `waiting_rate_missing` if minutes > 0.
- Minute inputs: per stop = `left_at - arrived_at` from the marks, floored to whole minutes; pickup = from the scheduled pickup instant (`pickupInstantMs`) to the FIRST `on_board` row of `booking_status_log` (`event='status_change' AND to_status='on_board'`, ascending), minus the free minutes. Existing code already reads the latest `on_location` row this way (lib/no-show.ts `readOnLocationMs`); copy its shape. No pickup marks are needed.
- Free minutes: two new `pricing_globals` columns (defaults 15 / 60), edited through `app/api/admin/settings/route.ts` and its settings card (the no-show pair sits there at lines 17-18, 44-45, 86). Airport meet: GNet booking → `booking_location_parts` row `role='pickup'` with `airport_iata IS NOT NULL` (106:66-80); fallback `isAirportPickup(booking)` (coordinates/address) from `lib/no-show-wait.ts`; site booking → `landing_date IS NOT NULL` (089: landing columns) or the same fallback.
- Caps: minutes per line 0..`MAX_EXTRA_WAIT_MIN` (480, lib/stops.ts:19); base 0.01..100000 with two decimals (existing close schema); total ≤ 100000 (`closed_total_eur` CHECK, 111:58-61).
- Wire lines: base line stays `CHARGE/base` with description `Transfer, all inclusive` when there are no waiting lines (the FI-15 Pass shape) and `Transfer` when there are; each waiting line `type 'EXTRA_SERVICE', code 'waiting', description 'Waiting at stop 2 (45 min)'` / `'Waiting at pickup (30 min)'`, `fee` string, `currency 'EUR'`. Zero-amount lines are never sent.
- Dialog (replaces `GnetCloseTripDialog`, 183 lines): base field; one row per stop (marks: arrived/left time, position link, minutes editable) and a pickup row; recomputed amounts and total read-only; "No marks - type the minutes" empty state; same `inFlight` ref and `Modal` pattern as today. Correction reuses the same dialog with the previous version as the start.
- Site bookings: marks and actual times are shown (D-15), nothing is charged; optionally show `booking_stops.wait_minutes` (prepaid) beside the actual time (discretion).

### Pattern 7: Deactivating a vehicle (D-05)
- `GET /api/admin/fleet/[id]/trips`: lists future trips that carry the vehicle (newest assignment per booking with `vehicle_id = X`, booking status NOT in `en_route, on_location, on_board` and not terminal) and, separately, trips already started (flagged only, per the discretion suggestion).
- `PATCH /api/admin/fleet/[id]` with `{active:false, confirm:true}` calls one RPC `fleet_deactivate_vehicle(p_vehicle_id, p_actor_id)` in one transaction: `UPDATE drivers SET default_vehicle_id = NULL`; for each listed trip: `advance_booking_status(booking, 'assigned', 'confirmed', 'admin', actor, 'fleet_vehicle_off', jsonb '{"driver_id": null}')` (the RPC's patch allowlist accepts `driver_id` and `(p_patch->>'driver_id')::uuid` turns a JSON null into NULL: 084:167-168); set the newest assignment `status='declined', released_at=now()`; then `fleet_vehicles.active=false`. It must be SQL, not `advanceBookingStatus`: the TS table has no `assigned → confirmed` edge (lib/booking-transitions.ts:20-21) and `advance_booking_status` checks only the `p_from` compare-and-set (084:159-177), exactly as `gnet_decline_reservation` calls it (111:581).
- Nothing goes to GNet: the rank rule makes a later CONFIRMED a no-op and `partnerVersusOursLine` already renders "Partner has ASSIGNED, we show Confirmed" (gnet-push-state.ts). The NEW assignment then sends an `update` (Pattern 2, first-assign path).
- After commit (outside the transaction): `sendDriverPush` + a short plain email to each removed driver (reference + pickup time, as `sendDriverCancelledEmail` does; no passenger data, no vehicle line: 96 D-06). Calendar re-syncs through the bookings trigger (it fires on `status, driver_id`, 063:94-99).
- Trips with a `pending`/`unpaid` booking status keep their assignment row but have no status step back: release only clears `vehicle_id` on the assignment for those (planner decision, flag in the plan).

### Anti-Patterns to Avoid
- **A new assignment row for a vehicle-only change:** resets the offer to pending, re-sends the offer email and creates a second "newest" row.
- **Client-computed amounts:** the dialog sends minutes and base; the server rebuilds the lines (D-19, T-tampering).
- **Reusing `noshow_wait_*` for paid free minutes (R13).**
- **Editing 111/112** or a second `kind='status'` CLOSE row (the unique index forbids it).
- **FK from marks to `booking_stops`** (R8).
- **Reading the vehicle through `getAcceptedDriver`** (R11).
- **Sending zero-amount waiting lines or letting `sum(fees) != totalAmount`.**
- **Logging coordinates or addresses.**

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Per-booking serialisation for the corrected CLOSE | TS check-then-insert | `SELECT ... FOR UPDATE` on the `gnet_bookings` row inside the RPC (same mutex as 111/112) | Many Vercel instances |
| Retry and crash recovery of a correction | new scheduler | the existing `gnet.push` watchdog + `gnet_push_claim` head-of-line + `deliverGnetPush` | Already leased, retried (5 x 60 s), alerting |
| Status step back (D-05) | direct `bookings.update` | `advance_booking_status` inside a SQL RPC | Project rule; status log trigger records the actor |
| Block maths | new rounding code | `extraWaitingBlocks` (lib/stops.ts:98) + integer cents | Same "every started 15 minutes" rule as site extra charges |
| Push to the driver | new transport | `sendDriverPush` (silent no-op without VAPID, prunes dead endpoints) | Existing; non-cabinet drivers have no subscription and simply get nothing (they see the vehicle on the sheet) |
| Plate uniqueness | app-side check only | unique index on the normalised plate + 23505 → 409 (pattern of `gnet-vehicle-types` POST) | Races |
| Admin CRUD shell | custom layout | `GnetPartnersPanel`/`GnetVehicleTypesPanel` + `Modal` + `adminFieldStyles` | tokens test, focus rules |

**Key insight:** every hard part (mutex, retry, lease, status log, push) exists. The phase is new tables, one carve-out in the ledger, one fresh read in the loader, and many small reader rewires.

## Runtime State Inventory (free-text vehicle -> fleet record; partial migration, D-02/D-04)

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | `drivers.vehicle_info` (free text) and `drivers.vehicle_plate` (CHECK length 1..16, 100:23-27) hold today's car text on every driver row; `fleet_vehicles` has no writer yet (107 header) so presumably 0 rows (Assumption A10); `driver_assignments.vehicle_id` NULL everywhere | No migration of text (D-04). Columns stay, become read-only hints. Owner enters the fleet by hand. Existing trips already assigned have `vehicle_id` NULL: readers must render "no vehicle" gracefully, and a partner trip assigned before the release simply keeps what GNet already has |
| Live service config | GNet holds the vehicle block we sent earlier (constant model, `Black`, guessed plate). Vercel crons call the two reminder routes; QStash drives `gnet.push` | After deploy a partner trip already ASSIGNED keeps its old GNet vehicle until the office re-assigns or changes the vehicle (update row). No config change |
| OS-registered state | None - verified: nothing in the repo registers OS tasks for vehicles | None |
| Secrets/env vars | None new. VAPID keys already drive cabinet push | None |
| Build artifacts | None. New migrations must be applied by the orchestrator BEFORE the code deploys (readers select new columns) | Deploy order: migrations first, then code |

## Common Pitfalls

### Pitfall 1: Existing tests encode the old model
`tests/gnet-push.test.ts:310-340` wires `loadPushDetails` as a fixed sequence of `from(table).select().eq().maybeSingle()` answers (the second bookings call, then the drivers read); a fleet read changes the call shape. Also pinned: `tests/gnet-client.test.ts:73,81` (vehicle body with `plateNo`, `vehicleType`), `tests/cron-reminder-24h.test.ts` / `-2h` (select strings, `status`), `tests/driver-cabinet-rides.test.ts` and `-you.test.ts` (column-gate select strings `RIDE_SELECT`, `PROFILE_SELECT`), `tests/admin-drivers.test.ts` (vehicle_info/plate in the driver API), `tests/AdminSidebar.test.tsx` (nav list), `tests/admin-gnet-close.test.ts` (171 lines, single total), `tests/gnet-push-dialogs.test.tsx`, `tests/gnet-push-status-block.test.tsx`, `tests/migration-111/112.test.ts` (read the LAST definition of plan/claim/record via `latestFunctionBody`, so a re-created `gnet_push_claim` is tested against the OLD assertions too). Budget a Wave 0 test-migration task; keep the old claim assertions true by making the carve-out narrow.

### Pitfall 2: Deploy order
New code selects columns that do not exist until the migrations are applied (`drivers.default_vehicle_id`, `released_at`, pricing columns, tables). Apply migrations first (orchestrator, Supabase MCP, rolled-back smoke first), then deploy. The old two-argument `gnet_close_trip` stays so a mixed deploy window of Phase 97 code is harmless.

### Pitfall 3: Class rule edge cases
`fleet_vehicles.vehicle_class` NULL (R15) must never pass the rule; a vehicle that was valid when assigned can become invalid when its class is edited later (block class edits while the vehicle sits on future trips, or re-validate and flag). A booking with a NULL `vehicle_class` (should not exist) is refused for partner trips.

### Pitfall 4: Marks and the booking life cycle
Marks only while `on_board`; admin can move the status straight to `completed` (UI hides it, API allows it, lib/booking-transitions.ts:20), so a trip can have stops and no marks: the dialog must allow typed minutes (D-19). A GNet UPDATE that changes stops (Phase 99) deletes the stop rows (R8) but not the marks: positions may then refer to a stop that moved; Phase 99 must decide. Record this in the migration header.

### Pitfall 5: Rounding and drift
Floats in the amount path break "lines add up". Use cents everywhere; `totalAmount` = `(Σ line cents)/100` `.toFixed(2)`. Rate may be fractional (`numeric`, e.g. 12.5): `Math.round(rate*100)`. A unit test pins `sum(fees) === totalAmount` for random inputs.

### Pitfall 6: Corrected CLOSE queued twice
A double click creates two versions. The RPC supersedes the unsent older correction (state `pending/failed/exhausted/refused`) and the dialog uses the `inFlight` ref; a `sending` older correction finishes first (head-of-line by `seq`), and the newer one follows, so GNet ends on the latest.

### Pitfall 7: Partner trip with no vehicle after the deploy
Existing ASSIGNED partner trips have no `vehicle_id`. The next update (e.g. a price change update row) would build a message with no vehicle block. `loadPushDetails` must then OMIT the vehicle block rather than fall back to the constant (never send a guess, STAT-05). Document in the UI: the GNet block shows "Vehicle: not chosen" and the office picks one.

### Pitfall 8: Permissions-Policy header ordering
Next merges `headers()` entries; the last matching entry wins for a repeated key per the file's own comment ("Listed after the global entry, so this Referrer-Policy wins for /driver/*", next.config.ts). Put the new `Permissions-Policy` in the existing `/driver/:path*` entry, and assert the winning value through the same `matching()/headerOf()` helpers used in `tests/next-config-headers.test.ts:40-45`.

### Pitfall 9: Cabinet "released" rows
After release the assignment is `declined`; `getDriverStats` counts `declined` rows (profile.ts `.in('status', ['accepted','declined'])`) and would lower the acceptance percent. Add `.is('released_at', null)`.

### Pitfall 10: Partner/office text
Vehicle fields are office-typed; render as React text; in HTML emails use `escapeHtml` (the existing reminder row does, lib/email.ts:3098). The plate and colour go to GNet as plain strings (strip control characters in `lib/fleet.ts` normalisers).

## Code Examples

### Today's vehicle block that is replaced (verbatim)
```ts
// lib/gnet-push.ts:29-40
// Fleet model per own vehicle class; which GNet types map to which class lives in the gnet_vehicle_types table.
const MODEL_BY_CLASS: Record<string, string> = {
  business: 'E-Class',
  first_class: 'S-Class',
  business_van: 'V-Class',
}
// The whole fleet is black.
const FLEET_COLOUR = 'Black'
// drivers.vehicle_info is free text; it is sent as the plate only when it looks like one.
const PLATE_RE = /^[A-Z0-9][A-Z0-9 -]{3,11}$/i
```

### The update call a vehicle change reuses (verbatim)
```ts
// app/api/admin/bookings/[id]/assign/route.ts:152-160
after(() =>
  pushGnetForTransition({
    bookingId,
    bookingSource: 'gnet',
    status: previousStatus,
    amountEur: booking.amount_eur,
    logTag: '[assign:gnet-reassign]',
    kind: 'update',
  }),
)
```

### Where CLOSE fee lines already ride (verbatim contract)
```ts
// lib/gnet-client.ts:177  (given lines are sent as they are)
body.fees = details.fees?.length ? details.fees : [gnetBaseFee(amount)]
```

### Browser position with a safe fallback (proposed, not in repo)
```ts
function currentPosition(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    )
  })
}
```

### Header override (proposed)
```ts
// next.config.ts, inside the existing { source: "/driver/:path*" } entry (listed after the global entry)
{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
```

## Every reader and writer of `drivers.vehicle_info` / `drivers.vehicle_plate` (Question 4)

| # | File:line | Kind | What it does today | Change |
|---|-----------|------|--------------------|--------|
| 1 | lib/gnet-push.ts:85,96-97 | read | select `vehicle_info`, send as `plateNo` if it matches `PLATE_RE` | replace with fleet read (Pattern 1) |
| 2 | app/api/cron/reminder-24h/route.ts:58,89 | read | `drivers!inner(name, email, vehicle_info)` -> `driver_vehicle_info` | newest-assignment vehicle; widen status filter (R6) |
| 3 | app/api/cron/reminder-2h/route.ts:62,105 | read | same | same; also line 74 `not_confirmed` skip |
| 4 | lib/email.ts:3027, 3052, 3095-3098 | type + client email row | `DriverInfo.vehicle_info`, `ReminderEmailBooking.driver_vehicle_info`, "Vehicle" row | structured vehicle -> "Make Model, colour, plate"; `escapeHtml`; no row when absent; driver reminder stays without it (96 D-06) |
| 5 | lib/payments/cancel.ts:282 | read | `drivers!inner(name, email, vehicle_info)` only to satisfy `getAcceptedDriver`'s type | drop `vehicle_info` from the select (cancel email does not print it) |
| 6 | lib/google-calendar.ts:318 | read | selects `vehicle_info`, never prints it; description has `Vehicle: <class label>` (line 272) | join newest-assignment vehicle; add a car line; re-sync trigger (R10) |
| 7 | app/(internal)/driver/trip/[token]/TripScreenForToken.tsx:71,94,269 | read | `drivers(name, vehicle_info)` -> `vehicleInfo` prop | select the assignment's `fleet_vehicles(...)` through `vehicle_id`; `TRIP_SELECT` is a pinned string |
| 8 | app/(internal)/driver/trip/[token]/TripDetails.tsx:22,94,173-175 | display | "Free text from the driver profile; usually holds the plate" | show make/model/colour/plate or "Vehicle not chosen" |
| 9 | app/(internal)/driver/trip/[token]/TripScreen.tsx:54,795 | prop | `vehicleInfo: string \| null` | structured prop |
| 10 | lib/driver-cabinet/profile.ts:18,28,44-52 | read | `PROFILE_SELECT = 'name, phone, email, vehicle_info, vehicle_plate'` -> You tab | default vehicle (`drivers.default_vehicle_id` -> fleet) |
| 11 | app/(internal)/driver/(cabinet)/(tabs)/you/page.tsx:119-120 | display | "Vehicle" and "Plate" rows (read only; the cabinet has NO plate editor, only admin routes write the column) | default vehicle label |
| 12 | lib/driver-cabinet/rides.ts:108-109, 126-151, 200, 214 | read | one plate per driver (`vehicle_plate`) printed on every ride row ("plate pending") | per-ride plate from each assignment's vehicle; `RIDE_SELECT` (line 22) gains `vehicle_id`/`fleet_vehicles(plate)`; `components/driver/RideList.tsx:52-54` renders it |
| 13 | app/api/admin/drivers/route.ts:11-12,54-55 | WRITE | POST accepts `vehicle_info`, `vehicle_plate` | drop both; accept `default_vehicle_id` |
| 14 | app/api/admin/drivers/[id]/route.ts:11-12,42-43 | WRITE | PATCH writes both | same |
| 15 | components/admin/DriverForm.tsx:43-44,60-61,79-80,117-118,198,211 | WRITE UI | two inputs | replace with a default-vehicle select + the old text as a hint (D-04) |
| 16 | components/admin/DriversTable.tsx:162,167 | display | two columns | default vehicle column + old text hint |
| tests/fixtures | tests/driver-cabinet-rides.test.ts, -push-ui, -migration, -you, -you-ui, -offers-ui, -rides-ui, -ride-detail, admin-driver-cabinet-ui, admin-drivers, driver-accept-email, driver-trip, -screen, -cash, cron-reminder-24h/-2h, payments-cancel-notices, admin-booking-tour-display, tests/helpers/fake-driver-cabinet-db.ts | fixtures | rows with the two fields | update with the readers |

`driver-accept-email` (lib/driver-accept-email.ts) was in the grep for tests only; check it does not print a vehicle before changing it. The columns are NOT dropped in this phase.

## Admin patterns (Question 8)
- **Sidebar:** `components/admin/AdminSidebar.tsx` array `navItems` (line ~35-51): `{ href: '/admin/drivers', label: 'Drivers', icon: Car }` then GNet; add `{ href: '/admin/fleet', label: 'Fleet', icon: <lucide icon> }` right after Drivers. `tests/AdminSidebar.test.tsx` pins the list.
- **CRUD analog:** `app/api/admin/gnet/vehicle-types/route.ts` (`guard()` returns 401/403, `enforceMaxBody(request, 5_000)`, invalid JSON 400, schema failure 422 with `details`, 23505 -> 409 `duplicate_type`, `runtime='nodejs'`, `dynamic='force-dynamic'`, explicit column list); UI analog `components/admin/gnet/GnetVehicleTypesPanel.tsx` + `GnetVehicleTypeForm.tsx`; page analog `app/(internal)/admin/(dashboard)/drivers/page.tsx` (client list + `Modal` form). Zod schemas for the fleet go next to `lib/gnet-admin-schemas.ts` style (strict).
- **Guard order** (as in the close route): `enforceMaxBody` -> `getAdminUser` 401/403 -> uuid 400 -> JSON 400 -> zod 422 -> 404 -> 422 business refusal.
- **Close dialog / GNet block:** `components/admin/gnet/GnetCloseTripDialog.tsx` is rewritten; `GnetPushBlock.tsx` shows versions (D-22) and the "Correct CLOSE" button while `correctableUntil` is in the future; both are presentational over `booking.gnet.push` plus a lazy GET.
- **UI-SPEC:** the roadmap marks this phase "UI hint: yes" and the owner chose to write the UI-SPEC first; screens to cover: Fleet list + form + deactivate confirm (trip list), driver card default vehicle, assign dialog (vehicle picker, class order, "vehicle not chosen" mark), change-vehicle control, close dialog with lines, corrected close, GNet block versions, trip sheet vehicle + stop buttons + cabinet, dispatch board/bookings list vehicle chip, push and email wording.

## Migration numbering (Question 9)
- Worktree `supabase/migrations` ends at `111_gnet_status_pushes.sql`, `112_gnet_push_review_fixes.sql` (live per project memory).
- `git fetch origin` was run this session. `origin/main:supabase/migrations` ends at `110_gnet_content_review_fixes.sql` plus `112_booking_change_requests.sql` (the second 112); it has NO 111 gnet file (Phase 97 is unmerged). No remote branch (`git branch -r`, all ~30 inspected for `11[3-9]` and `12x`) carries a `113`+ file.
- Prod `list_migrations` could NOT be queried here (no Supabase tool in this session). Project memory says "next free number = 113", and 112 exists twice on prod.
- **Rule for the planner:** the first task of the migration plan must re-run `git fetch origin && git ls-tree --name-only origin/main supabase/migrations/` and the orchestrator must run `list_migrations` on prod right before the file is named; use the next free number for the first file and the following number for the second. Both files are written by executors and applied by the orchestrator (executors have no Supabase MCP).

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Vehicle from class constant + black + driver free text | Vehicle record linked to the assignment | this phase (D-02) | FI-14 stays Pass and becomes real data |
| One all-inclusive CLOSE line equal to an office-typed total | Base + waiting lines, total = sum | this phase (D-19) | 97 D-14 editable total retired; `closed_total_eur` kept as the stored result |
| Exchange closed for good at CLOSE | CLOSE correctable for 30 days | this phase (D-21) | one narrow carve-out in the ledger |

**Deprecated/outdated:** `drivers.vehicle_info` / `vehicle_plate` as data sources (kept as read-only hints); the Phase 97 Close dialog with a single total.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | FI-13 "needs review" in the baseline was caused by missing driver phone/vehicle at ASSIGNED and/or ASSIGNED and EN_ROUTE arriving seconds apart (the run was driven fast through the admin API), not by a wire-format problem; no public page defines FI-13..FI-16 | R14, Open Question 6 | FI-13 stays "needs review"; mitigation is an owner-run robot pass with a pause, then ask support@grdd.net what FI-13 checks |
| A2 | Waiting lines as `type EXTRA_SERVICE`, `code waiting` are accepted by GNet and not penalised by FI-15; GNet documents no waiting/parking code and `type` is "e.g." only | R2, Pattern 6 | robot shows an unexpected type; swap two constants; confirm with support |
| A3 | `year` (string), `vehicleId`, and the repo-proven `plateNo`/`vColor` are accepted in the provider-update `vehicle` body (`year`, `vehicleId` are in the OpenAPI schema; `plateNo`/`vColor` are not, yet FI-14 passed with them) | R1 | a 400 on the vehicle block would fail every push; mitigated by keeping the exact proven keys and adding only schema-documented ones; owner-run check of one push before go-live |
| A4 | The Platform endpoint accepts a second `CLOSE` for the same transaction (FAQ says a provider can resend CLOSE) | R3 | the correction shows as a failed push (4xx) with the GNet text; "Send again" cannot fix it; ask support |
| A5 | A corrected CLOSE never happens inside a robot run, so FI-11 is not hit | R3 | FI-11 (Warning) flags it |
| A6 | Pickup waiting starts at the SCHEDULED pickup time (D-18 literal). A driver who arrives late would then be paid for waiting he caused; the existing no-show clock uses the LATER of pickup and arrival (lib/no-show.ts `noShowAvailableAtMs`) | Pattern 6, Open Question 2 | partner disputes a charge; recommended default: start = later of pickup and `on_location` (needs owner OK, it deviates from the literal text) |
| A7 | Waiting rate class = the booked class `bookings.vehicle_class`, not the class of an upgraded vehicle | Pattern 6, Open Question 7 | office overcharges/undercharges on upgrades |
| A8 | Browser geolocation works in the installed driver PWA on iOS and Android after the header fix; iOS may re-prompt per launch | Pattern 5 | marks saved without positions; the fallback covers it |
| A9 | `driver_assignments.status` CHECK accepts `declined` for a released row (code already writes it) and nothing else is needed | R12, R16 | orchestrator reads the live CHECK before writing the release RPC |
| A10 | `fleet_vehicles` has 0 rows in prod, so `vehicle_class SET NOT NULL` and a normalised-plate unique index are safe | R15 | smoke aborts; make the class check `NOT VALID` instead |
| A11 | Prod's next free migration number is 113 (project memory) | Migration numbering | collision at apply time |
| A12 | The reminder crons really skip `assigned` bookings in production (code read; no prod data seen) | R6 | if wrong, D-12 already works; verify with a count |
| A13 | Minutes from marks are floored to whole minutes, blocks are `ceil(minutes/15)` | Pattern 6 | a partner can argue a minute; the office edits minutes anyway |
| A14 | Typed minutes per line are capped at 480 (`MAX_EXTRA_WAIT_MIN`) | Pattern 6 | too low for a long wait; one constant |

## Open Questions

1. **Reminder status filter (R6).** Both crons only handle `confirmed`; an `assigned` booking gets no 24h/2h client email, so D-12's vehicle line never appears.
   - What we know: assign moves confirmed -> assigned; the crons were written for Phase 41.
   - What's unclear: whether clients with an assigned driver should start receiving reminders.
   - Recommendation: widen both to `confirmed` + `assigned` (and the 2h skip at line 74); count affected bookings first; owner confirms.
2. **Pickup waiting start (A6).** Literal D-18 vs later-of(pickup, arrival). Recommendation: later-of, owner to confirm.
3. **Free-minute settings.** New pair (15 / 60) beside, not instead of, the no-show pair (30 / 60). Recommendation: as stated; show both in the same settings card with distinct labels.
4. **Waiting fee type/code (R2/A2).** Ask support@grdd.net: "Which `Fee.type` and `Fee.code` do you expect for waiting time and parking on CLOSE?" Default until answered: `EXTRA_SERVICE` / `waiting`.
5. **Released assignment representation (R12).** Recommended `status='declined'` + `released_at`; alternative new status value needs the live CHECK.
6. **FI-13.** What the robot observes is not public. Recommended procedure for the owner-run pass: assign, wait at least 30 seconds, then EN_ROUTE; confirm FI-13; if still "needs review" send the report id to support. Code-side levers: phone mandatory on partner assign, chauffeur block complete, and (optional) a per-code minimum spacing larger than `GNET_PUSH_SEND_GAP_MS` (1000 ms) between ASSIGNED and the next code when both are planned in one drain.
7. **Rate class on an upgrade (A7).** Booked class recommended.
8. **`vehicleType` on the wire for an upgrade.** Today it is the partner's requested type (gnet-push.ts:73-74). Recommendation: keep (FI-6/FI-27 mapping), make/model carry the real car.
9. **Migration numbers.** See Migration numbering; confirm on prod before naming files.
10. **Position retention and erasure (R9).** Recommended: erasure nulls coordinates; no automatic purge. Alternative: do not store coordinates for site bookings. Owner decides.
11. **Drivers without a cabinet** get no "vehicle changed" push (no subscription). Recommendation: they see it on the trip sheet; a driver email must stay date + route only (96 D-06), so no email.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js / npm | tests, tsc | yes | node v24.14.1 | - |
| `node_modules` in the worktree | vitest | yes (present this session; project memory said it may be missing) | vitest 4.1.5 | orchestrator runs `npm ci` |
| Supabase MCP (apply migrations, smoke, `list_migrations`, read live CHECKs) | live apply | orchestrator only; NOT available to this research | - | executors write SQL + smoke files only |
| GNet live API | acceptance | owner-run scripts only | - | fetch doubles in tests |
| Browser geolocation + HTTPS | stop positions | production HTTPS; blocked by header until R7 is fixed | - | mark saved without position |
| VAPID env for push | vehicle-changed push | prod already (Phase 94) | - | silent no-op |

**Missing dependencies with no fallback:** none. **With fallback:** prod migration list (orchestrator).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest ^4.1.1 (4.1.5 ran), jsdom default, `// @vitest-environment node` per route/pure/migration file |
| Config file | `vitest.config.ts` (setup `tests/setup.ts`, alias `@` -> repo root) |
| Quick run command | `npx vitest run tests/<file>` (never `vitest related`; baseline this session: `npx vitest run tests/gnet-client.test.ts tests/gnet-push.test.ts tests/admin-assign-gnet.test.ts tests/admin-gnet-close.test.ts tests/migration-111.test.ts tests/migration-112.test.ts` = 6 files, 196 tests pass, 3.7 s) |
| Full suite command | `npx vitest run` (~8 min under load per Phase 97 notes; orchestrator only) |
| Type check | `npx tsc --noEmit` |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| STAT-05 | `fleetVehicleToGnet` emits only documented/proven keys; no constant colour; year string; no vehicle when no record | unit | `npx vitest run tests/fleet-wire.test.ts` | Wave 0 |
| STAT-05 | `loadPushDetails` reads the fleet vehicle of the newest assignment; no guess when absent | unit | `npx vitest run tests/gnet-push.test.ts` | extend (wiring changes) |
| D-07/D-06 | class rule table; partner without vehicle 422; inactive vehicle 422; phone missing 422 | route | `npx vitest run tests/admin-assign-vehicle.test.ts` | Wave 0 (or extend `tests/admin-assign-gnet.test.ts`) |
| STAT-04 | ASSIGNED body carries chauffeur firstName/lastName/phoneNumber and the vehicle | unit | `npx vitest run tests/gnet-push-engine.test.ts` | extend |
| STAT-07 | vehicle-only change plans exactly one `update` row, not a new assignment; refused on terminal | route + ledger double | `npx vitest run tests/admin-vehicle-change.test.ts tests/gnet-push-engine.test.ts` | Wave 0 / extend |
| D-05 | deactivate preview + release RPC contract (text), driver notice, no GNet push | route + migration text | `npx vitest run tests/admin-fleet-deactivate.test.ts tests/migration-fleet-113.test.ts` | Wave 0 |
| STAT-06 | pure maths: blocks, cents, `sum(fees) === totalAmount`, no zero lines, base description rule, cap | unit | `npx vitest run tests/gnet-close-lines.test.ts` | Wave 0 |
| STAT-06 | close route: minutes in, lines computed server-side, rate missing -> 422, total never accepted from client | route | `npx vitest run tests/admin-gnet-close.test.ts` | rewrite |
| D-21 | correction within 30 days, refused after (injectable clock), unsent correction superseded, claim carve-out only for CLOSE `update` rows, manual resend carve-out, exchange stays closed | ledger double + migration text | `npx vitest run tests/gnet-push-engine.test.ts tests/migration-gnet-close-114.test.ts` | extend / Wave 0 |
| D-15/D-16 | stop mark: only `on_board`, idempotent arrive, leave needs arrive, bad geo dropped not 400, server time | route | `npx vitest run tests/driver-stop-marks.test.ts` | Wave 0 |
| R7 | `/driver/*` Permissions-Policy allows geolocation, other paths do not | unit | `npx vitest run tests/next-config-headers.test.ts` | extend |
| D-12/R6 | reminder crons: vehicle line, no line when none, assigned bookings included | route | `npx vitest run tests/cron-reminder-24h.test.ts tests/cron-reminder-2h.test.ts` | extend |
| D-02 | cabinet rides/You/trip sheet/calendar/cancel read the fleet vehicle | unit | `npx vitest run tests/driver-cabinet-rides.test.ts tests/driver-cabinet-you.test.ts tests/driver-trip.test.ts tests/google-calendar-sync.test.ts tests/payments-cancel-notices.test.ts` | extend |
| UI | Fleet page, driver form, assign dialog, close dialog, GNet block versions, sidebar | component | `npx vitest run tests/AdminSidebar.test.tsx tests/gnet-push-dialogs.test.tsx tests/gnet-push-status-block.test.tsx tests/admin-fleet-page.test.tsx` | extend / Wave 0 |
| Live | rolled-back smoke of the new migrations (release, correct window, claim carve-out, marks) | SQL via Supabase MCP, orchestrator | `98-NN-smoke-113.sql` / `-114.sql` ending in `RAISE EXCEPTION 'SMOKE_OK_113'` / `'SMOKE_OK_114'` (convention of `97-13-smoke-112.sql`) | Wave 0 |

### Sampling Rate
- **Per task commit:** the task's focused test files + `npx tsc --noEmit`
- **Per wave merge:** `npx vitest run tests/gnet-*.test.ts tests/admin-gnet-*.test.ts tests/admin-assign*.test.ts tests/driver-trip*.test.ts tests/driver-cabinet-*.test.ts tests/cron-reminder-*.test.ts tests/migration-11*.test.ts tests/next-config-headers.test.ts tests/AdminSidebar.test.tsx`
- **Phase gate:** full suite green (orchestrator; compare failures with a base worktree: known base failures are in project memory), live smokes, then owner-run robot pass (FI-13, FI-14, FI-15, FI-16) and one deliberate corrected CLOSE on a `gnettest` booking.

### Wave 0 Gaps
- [ ] `tests/helpers/gnet-ledger-double.ts` extended (claim carve-out, `correctClose`, resend carve-out, window with `setNow`)
- [ ] `tests/fleet-wire.test.ts`, `tests/gnet-close-lines.test.ts`, `tests/driver-stop-marks.test.ts`, `tests/admin-fleet*.test.ts`, `tests/admin-vehicle-change.test.ts`, `tests/migration-fleet-113.test.ts`, `tests/migration-gnet-close-114.test.ts` (use `latestFunctionBody`/`loadMigration`)
- [ ] Rewrite of the `wire()` helper in `tests/gnet-push.test.ts:310-340` and the close route tests
- [ ] Smoke scripts for both migrations
- [ ] UI-SPEC (`98-UI-SPEC.md`) before plans, per the owner's choice

## Security Domain

`security_enforcement` is absent from `.planning/config.json` (only `workflow.use_worktrees` and `_auto_chain_active` are set), so this section applies.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | admin routes `getAdminUser()` 401/403; driver stop marks bearer trip token + `hasTripIdentity`, driver cabinet cookie session unchanged |
| V3 Session Management | no change | existing |
| V4 Access Control | yes | all new RPCs `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated`, `GRANT ... TO service_role`; new tables deny-all RLS + `REVOKE ALL FROM anon, authenticated`; driver can write only marks of his own current assignment |
| V5 Input Validation | yes | strict zod: minutes ints 0..480, base 2-decimal cap, uuid ids, plate/colour trimmed and length-checked (CHECKs in 107), geo range-checked and dropped when bad; server recomputes every amount |
| V6 Cryptography | no | none |
| V8 Data protection | yes | positions are location data: no logging, erasure statement (R9), not returned by any list query |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Client forges amounts or minutes to inflate the partner bill | Tampering | client sends minutes + base only; server rebuilds lines; SQL re-checks `total = base + sum(lines)` |
| Driver token replays marks / fabricates positions | Tampering/Spoofing | server time only, arrive idempotent, status gate `on_board`, rate limit 20/window, identity check; positions are evidence, the office can correct minutes |
| Correction used after the window or on a cancelled exchange | Tampering | window and `exchange_closed_code = 'CLOSE'` checked in SQL under the row lock |
| Double click creates two corrections | Repudiation | supersede unsent correction, `inFlight` ref |
| Stored XSS via vehicle fields, line descriptions | Tampering | React text rendering, `escapeHtml` in email HTML, descriptions are generated from numbers not typed |
| CSRF on new admin routes | Tampering | middleware strict Origin check under `/api/admin` (existing); driver route already under `'/api/driver/trip'` (middleware.ts:18) |
| Position leakage in logs, emails or lists | Information disclosure | no coordinate in any log line or email; close-dialog read only behind admin auth |
| Released driver keeps a live trip link | Elevation | `bookings.driver_id = NULL` kills `hasTripIdentity`; assignment `declined` kills cabinet lists |

## Sources

### Primary (HIGH confidence)
- Repo files opened this session: `98-CONTEXT.md`, `97-RESEARCH.md`, `REQUIREMENTS.md`, `lib/gnet-push.ts`, `lib/gnet-client.ts`, `lib/gnet-push-state.ts`, `lib/gnet-push-deliver.ts`, `lib/gnet-booking-info.ts`, `lib/driver-trip-step.ts`, `lib/trip-token.ts`, `lib/no-show.ts`, `lib/no-show-wait.ts`, `lib/stops.ts`, `lib/airport-pickup.ts`, `lib/pricing-config.ts`, `lib/booking-stops.ts`, `lib/booking-transitions.ts`, `lib/booking-status-service.ts` (assign-route profile), `lib/email.ts` (3015-3110), `lib/google-calendar.ts`, `lib/payments/cancel.ts`, `lib/driver-cabinet/{profile,rides,ride-detail,offers,assignments,push,offer-notify}.ts`, `app/api/admin/bookings/[id]/{assign,assignment,gnet-close}/route.ts`, `app/api/admin/drivers/route.ts`, `app/api/admin/gnet/vehicle-types/route.ts`, `app/api/cron/reminder-24h|2h/route.ts`, `app/api/driver/trip/[token]/progress/route.ts`, `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx`, `components/admin/{DriverAssignmentSection,AdminSidebar}.tsx`, `components/admin/gnet/{GnetPushBlock,GnetCloseTripDialog}.tsx`, `next.config.ts`, `middleware.ts`, `tests/helpers/gnet-ledger-double.ts`, `tests/gnet-push.test.ts`, `tests/next-config-headers.test.ts`, migrations `061, 063, 084, 089, 100, 106, 107, 109, 111, 112`.
- GNet docs fetched this session: docs.grdd.dev `platform-api/openapi.json` (ProviderStatusUpdate, Fee, Chauffeur, Vehicle), `platform-api/reference/{object-model,status-codes,webhook-callbacks}.md`, `platform-api/provider-updates/{update-by-transaction-id,update-by-resno}.md`, `platform-api/receiving-reservations.md`, `gnet-platform/{certification,integration-faq,build-with-ai}.md`, `gnet-connect/sending-trips.md`, `changelog/gnet-connect/2026-11-september-october-release.md`, `llms.txt`.
- Vitest baseline run (6 files, 196 passed) in the worktree.

### Secondary (MEDIUM confidence)
- The web fetch tool summarised the docs pages (quotes limited); statements are cross-checked between pages where possible (vehicle fields: OpenAPI vs webhook-callbacks).

### Tertiary (LOW confidence)
- FI-13..FI-16 grading: no public page; only the baseline report (not in the repo) and `PROJECT.md` / `REQUIREMENTS.md` summaries.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH - nothing new
- Architecture: HIGH for ledger carve-out, vehicle read, update rows, reader list (all read in code); MEDIUM for GNet-side acceptance of repeated CLOSE, waiting fee codes, `year`/`vehicleId` (Assumptions A2-A4)
- Pitfalls: HIGH repo-side (R6-R16 each tied to a read file), MEDIUM GNet-side

**Research date:** 2026-12-19
**Valid until:** 2027-01-18 (GNet docs are versioned V1; re-check the FAQ and fee examples if GNet publishes robot check descriptions)
