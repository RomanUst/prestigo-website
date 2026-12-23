# Roadmap: Prestigo

## Milestones

- ✅ **v1.0 SEO Blog** — Phases 54-56 (shipped 2026-05-15)
- ✅ **v2.0 Blacklane-style Booking + Customer Accounts** — Phases 57-61 (shipped 2026-06-18)
- ✅ **v2.1 Admin Booking Management & Payment Recovery** — Phases 62-64 (shipped 2026-08-26)
- ✅ **v2.2 Dispatch & Driver Trip Portal** — Phases 65-67 (shipped 2026-09-02)
- ✅ **v3.0 Site Internationalization (i18n)** — Phases 68-75 (shipped 2026-09-27)
- ✅ **v4.0 Helpdesk + CRM** — Phases 76-85 (shipped 2026-11-02; 78/79 parked in backlog)
- ✅ **v5.0 Payments, Quotes & Day Trips** — Phases 86-94 (shipped 2026-12-03)
- 🚧 **v6.0 GNet Farm In Certification** — Phases 95-102 (in progress)

## Phases

### 🚧 v6.0 GNet Farm In Certification (In Progress)

**Milestone Goal:** GNet signs off the Farm In direction — the Integration Robot report carries no failure, warning or "needs review" item that is ours to fix, and a real partner trip is graded.

**Phase Numbering:** Integer phases continue from v5.0 (last phase 94). Decimal phases (e.g. 97.1) are urgent insertions. Next DB migration is 104. Phases 78 and 79 stay parked in the Backlog.

- [x] **Phase 95: Reliable Intake & Partner Mapping** - A reservation is accepted exactly once, answered inside 3 seconds, kept at the pickup's local time and tied to the right vehicle class and partner account, all managed from the admin; ships the milestone's database change set (completed 2026-12-16)
- [x] **Phase 96: Reservation Content — Passengers, Addresses, Stops & Notes** - Dispatch and the driver see every passenger, structured addresses, ordered stops, the hourly duration and each partner note in its own field (completed 2026-12-18)
- [x] **Phase 97: Reliable Status Delivery** - Every dispatch step reaches GNet once, in order, with the agreed price on confirm; dispatch can reject a reservation; failed pushes are visible, retried and re-sendable (completed 2026-12-18)
- [x] **Phase 98: Chauffeur, Vehicle & Closing Charges** - ASSIGNED carries the chauffeur, the vehicle comes from a fleet directory, CLOSE carries charge lines that add up, and a change of driver or vehicle reaches GNet (completed 2026-12-20)
- [ ] **Phase 99: Partner Updates & Cancellations** - A partner UPDATE is applied to every field and a CANCEL gets an honest answer; the driver and the calendar follow
- [ ] **Phase 100: Certification Tooling & Evidence** - Test reservations are flagged and kept out of stats, calendar and driver alerts; every booking shows the evidence GNet asks for and a log of the exchange with GNet
- [ ] **Phase 101: Driver GPS to GNet** - The chauffeur's position reaches GNet from EN_ROUTE until PASSENGER_ON_BOARD (warning-only check, can be cut without touching the others)
- [ ] **Phase 102: Certification Run & Pilot** - Written run procedure, robot re-run with nothing left that is ours to fix, GNet's second test sender, the pilot trip and GNet's sign-off

**Milestone-wide guardrails (apply to every phase):**
- **"Done" is the GNet Integration Robot report, not our tests alone.** Each requirement names the robot checks it closes (REQUIREMENTS.md → Robot check coverage); baseline report `0494892c` (2026-12-14): 79 blocking checks passed, 0 failed, 11 need review, 14 not run.
- **Existing `gnettest` robot bookings stay in production data until certification passes** (owner decision 2026-12-14). The purge command arrives in Phase 100 and is not run against them before sign-off.
- **Partner (GNet) bookings skip every money path** — no hold, capture, no-show or extra charge (carried from v5.0). The agreed partner price lives in `gnet_bookings.agreed_amount_eur`; no hard-coded prices in `app/` or `components/`.
- **Status changes stay on the single writer** (`advance_booking_status`); partner UPDATE/CANCEL and driver steps must not bring back direct status writes.
- **GNet credentials stay in env only**; live calls to GNet run from owner-run scripts, never by reading `.env.local`.
- **Security-relevant phases (commit with `security:` prefix per CLAUDE.md):** 95 (public webhook: idempotency, validation, partner accounts), 99 (partner-driven state changes), 100 (partner personal data in the exchange log, purge command), 101 (driver position endpoint).
- **External dependencies (requested from GNet support@grdd.net on 2026-12-14):** FI-8 needs GNet to set up a second test sender and LV-1 needs the pilot trip. Both are graded only in Phase 102 so Phases 95-101 are never blocked on GNet.

**Execution order:** 95 → 96 → 97 → 98 → 99 → 100 → 101 → 102. Phases 96 and 97 depend only on 95 and may overlap. Phase 101 is the only phase graded as a warning (FI-17) and may be cut; Phase 102 then accepts FI-17 as a known warning.

<details>
<summary>✅ v5.0 Payments, Quotes & Day Trips (Phases 86-94) — SHIPPED 2026-12-03</summary>

**Milestone Goal:** Stop losing Stripe fees on cancellations, offer flexible payment (card hold, cash with card guarantee, quote deposits), speed up dispatch in the admin, and launch bookable day trips as a new product.

- [x] **Phase 86: Admin Shell** - Collapsible sidebar and persistent light theme; every admin screen on theme tokens (completed 2026-11-03)
- [x] **Phase 87: Status Service & Driver Step Flow** - One trusted status writer; driver moves a trip one strict step at a time and admin sees it immediately (completed 2026-11-03)
- [x] **Phase 88: Card on File & Scheduled Holds** - Save-card booking, automatic hold, capture on completion with fallback, failure recovery, admin payment panel, owner-controlled rollout
- [x] **Phase 89: Cancellation Policy, Cash Guarantee & No-Show** - Policy-driven free cancellation, cash with card guarantee, operator-confirmed no-show charge, owner-accepted wording, public go-live
- [x] **Phase 90: Dispatch Views** - Kanban by status and day/week/month calendar in Prague time with auto-refresh (completed 2026-11-11)
- [x] **Phase 91: Multi-Stop Transfers, Airport Pickup & Waiting Fees** - Stops priced server-side, per-stop waiting, airport pickup after landing, extra charge to the saved card (completed 2026-11-14)
- [x] **Phase 92: Quotes** - Multi-trip quotes with secret link, deposit, remainder method, versions and PDF (completed 2026-11-18)
- [x] **Phase 93: Day Trips & Custom Tours** - Bookable day-trip catalogue in 7 locales and custom-tour request answered with a quote (completed 2026-11-30)
- [x] **Phase 94: Driver Cabinet** - Driver login, ride list (upcoming/past), offers instead of email links, profile; ride detail = Phase 87 trip screen (completed 2026-11-26)

**Audit:** tech_debt — 65/65 requirements, 9/9 phases, 8/8 seams, 7/7 flows. See [milestones/v5.0-MILESTONE-AUDIT.md](milestones/v5.0-MILESTONE-AUDIT.md).
See [milestones/v5.0-ROADMAP.md](milestones/v5.0-ROADMAP.md) for full phase details.

</details>

<details>
<summary>✅ v4.0 Helpdesk + CRM (Phases 76-85) — SHIPPED 2026-11-02 (78/79 parked)</summary>

- [x] Phase 76: VPS Infrastructure (9/9 plans) — completed 2026-09-28
- [x] Phase 77: Chatwoot Deployment + Core Channels (13/13 plans) — completed 2026-09-29
- [ ] Phase 78: WhatsApp Cloud API Channel (Dedicated Number) (10/17 plans) — PARKED in Backlog 999.9
- [ ] Phase 79: Instagram + Facebook Channels (not started) — PARKED in Backlog 999.12
- [x] Phase 80: EspoCRM Deployment + Core Entities (13/13 plans) — completed 2026-10-17
- [x] Phase 81: Lead Capture (Site Forms → Supabase + EspoCRM) (11/11 plans) — completed 2026-10-18
- [x] Phase 82: Site ↔ CRM/Chatwoot Sync Foundation (16/16 plans) — completed 2026-10-26
- [x] Phase 83: CRM/Chatwoot → Site Webhooks (16/16 plans) — completed 2026-10-26
- [x] Phase 84: Chatwoot Dashboard App (9/9 plans) — completed 2026-10-30
- [x] Phase 85: Statistics (6/6 plans) — completed 2026-11-01

**Closeout:** override — 40/46 requirements; WA-01..04 and SOC-01/02 parked by owner; no milestone audit.

See [milestones/v4.0-ROADMAP.md](milestones/v4.0-ROADMAP.md) for full phase details.

</details>
<details>
<summary>✅ v3.0 Site Internationalization (Phases 68-75) — SHIPPED 2026-09-27</summary>

- [x] Phase 68: i18n Foundation & Routing (2/2 plans) — completed 2026-09-03
- [x] Phase 69: String Externalization — UI Chrome (5/5 plans) — completed 2026-09-04
- [x] Phase 70: String Externalization — Booking & Account (8/8 plans) — completed 2026-09-05
- [x] Phase 71: Content Externalization — Marketing & SEO Pages (9/9 plans) — completed 2026-09-11
- [x] Phase 72: AI Translation Pipeline & Catalogs (5/5 plans) — completed 2026-09-17
- [x] Phase 73: Non-Latin & RTL Infra (AR, HI, ZH) (14/14 plans) — completed 2026-09-20
- [x] Phase 74: SEO — hreflang, Metadata, Sitemap, Switcher (6/6 plans) — completed 2026-09-24
- [x] Phase 75: E2E Verification & Launch (36/36 plans) — completed 2026-09-27

See [milestones/v3.0-ROADMAP.md](milestones/v3.0-ROADMAP.md) for full phase details.

</details>

<details>
<summary>✅ v1.0 SEO Blog (Phases 54-56) — SHIPPED 2026-05-15</summary>

**Milestone Goal:** Scalable MDX blog at `/blog` with full SEO wiring, unified listing, and migrated legacy articles accessible at canonical `/blog/*` paths.

- [x] **Phase 54: MDX Infrastructure** — @next/mdx pipeline, lib/blog.ts aggregator, content/blog/ (2/2 plans, completed 2026-05-14)
- [x] **Phase 55: Blog UI — Listing + Article Pages** — /blog card grid + /blog/[slug] MDX renderer, full SEO (3/3 plans, completed 2026-05-14)
- [x] **Phase 56: Article Migration + SEO Wiring** — git mv 3 JSX articles, 301 redirects, sitemap reconciliation (4/4 plans, completed 2026-05-15)

See [milestones/v1.0-ROADMAP.md](milestones/v1.0-ROADMAP.md) for full phase details.

</details>

<details>
<summary>✅ v2.0 Blacklane-style Booking + Customer Accounts (Phases 57-61) — SHIPPED 2026-06-18</summary>

**Milestone Goal:** Customers can sign in (email + Google + Apple), manage a personal or corporate account with a "My trips" dashboard, and complete a redesigned Blacklane-style booking flow — with optional in-checkout sign-in, bookings linked to `user_id`, guest checkout always available, and zero analytics regression.

- [x] **Phase 57: Customer Auth Foundation** — Supabase Auth (email + Google + Apple), customer_profiles, nullable user_id FK, session split (3/3 plans, completed 2026-06-11)
- [x] **Phase 58: Sign-in UI + Account Dashboard** — Auth-aware Nav, login/signup pages, My trips shell, profile editing, corporate fields (5/5 plans, completed 2026-06-12)
- [x] **Phase 59: Booking Flow Redesign (Blacklane)** — Unified EntryBar, time-slot picker, inline flight field, RouteMap, VehicleCard + VehicleSlideshow, analytics preserved (5/5 plans, completed 2026-06-17)
- [x] **Phase 60: Auth-in-Checkout + Guest Path** — user_id linking, passenger pre-fill, guest checkout always available (1/1 plan, completed 2026-06-17)
- [x] **Phase 61: Analytics Preservation & E2E Verify** — E2E verification of GA4/Meta/CAPI events across guest + account paths (1/1 plan, completed 2026-06-17)

**Known deferred items:** BOOK-06 (corporate "book for a guest" step) deferred to v2.1. AUTH-02/03 (Google/Apple OAuth) code-complete — awaiting Supabase Dashboard credential config.

See [milestones/v2.0-ROADMAP.md](milestones/v2.0-ROADMAP.md) for full phase details.

</details>

<details>
<summary>✅ v2.1 Admin Booking Management & Payment Recovery (Phases 62-64) — SHIPPED 2026-08-26</summary>

**Milestone Goal:** Give the operator full control of the booking lifecycle inside the admin panel — edit bookings with automatic client notification, capture abandoned/unpaid bookings for follow-up, and create bookings with an attachable payment link and client email.

- [x] **Phase 62: Abandoned & Unpaid Booking Capture** — Checkout attempts persisted before payment completes, surfaced as a followable unpaid queue in admin, reconciled without duplicates on payment success (4/4 plans, completed 2026-08-20)
- [x] **Phase 63: Admin Booking Editing + Change Notification** — Operator edits schedule/vehicle/route/passenger, server-authoritative price-change review, optional branded change-notification email, per-field edit audit log (5/5 plans, completed 2026-08-21)
- [x] **Phase 64: Admin-Created Bookings with Payment Link** — Admin-originated bookings with optional Stripe payment link + client email, auto no-duplicate reconcile (incl. round-trip both legs), or no-link cash/invoice save (4/4 plans, completed 2026-08-25)

**Audit:** passed — 19/19 requirements satisfied, cross-phase integration sound, all E2E flows complete. See [milestones/v2.1-MILESTONE-AUDIT.md](milestones/v2.1-MILESTONE-AUDIT.md).

See [milestones/v2.1-ROADMAP.md](milestones/v2.1-ROADMAP.md) for full phase details.

</details>

<details>
<summary>✅ v2.2 Dispatch & Driver Trip Portal (Phases 65-67) — SHIPPED 2026-09-02</summary>

**Milestone Goal:** Speed up dispatcher work with a future-first admin bookings list (persistent default + in-session filters), and give each driver a permanent working link to their trip — a trip sheet they can show to police control, with live status marking and an optional note that stay separate from the client-facing booking status.

- [x] **Phase 65: Dispatch — Future-First Bookings List** — Future-first admin bookings list with a persistent default-horizon setting + in-session past/all filters; KPI counters stay accurate (4/4 plans, completed 2026-08-31)
- [x] **Phase 66: Driver Trip Portal — Permanent Link & Trip Sheet** — Permanent, unguessable per-assignment link to a noindex trip sheet, coexisting with the existing accept/decline flow (2/2 plans, completed 2026-09-01)
- [x] **Phase 67: Driver Trip Portal — Status Marking, Notes & Admin Visibility** — Driver marks live trip-progress and leaves an optional note; admin sees it in the bookings admin, with no effect on `booking.status` or GNet (2/2 plans, completed 2026-09-02)

**Audit:** passed — 12/12 requirements satisfied, cross-phase integration INTEGRATED, all E2E flows wired. See [milestones/v2.2-MILESTONE-AUDIT.md](milestones/v2.2-MILESTONE-AUDIT.md).

See [milestones/v2.2-ROADMAP.md](milestones/v2.2-ROADMAP.md) for full phase details.

</details>

## Phase Details

Detail sections for the active milestone v6.0 (Phases 95-102). Parser note: the `### Phase N:` headers below are read by downstream tools.

### Phase 95: Reliable Intake & Partner Mapping

**Goal**: A GNet reservation is accepted exactly once, answered inside 3 seconds, kept at the pickup's local time and tied to the right vehicle class and partner account — with the vehicle mapping and the partner accounts managed from the admin.
**Depends on**: Nothing (first phase of v6.0; builds on the shipped Farm In endpoint, the status push and the v5.0 driver cabinet)
**Requirements**: RECV-01, RECV-02, RECV-03, MAP-01, MAP-02
**Success Criteria** (what must be TRUE):
  1. Sending the same NEW twice with the same transaction ID returns the same reservation number both times and the admin shows exactly one booking (none appears and vanishes); a CANCEL sent after a lost reply finds that booking (robot FI-30 and FI-2 Pass).
  2. The endpoint answers GNet in under 3 seconds every time, including the first request after a deploy and when Google's distance service is slow or down (robot FI-1 Pass with no timeout).
  3. A pickup the partner sends as 14:30 at a place outside Prague shows as 14:30 in the admin, the driver cabinet, the trip sheet and emails with no conversion; a pickup already past at its own location is refused with a reason, and one still ahead there is accepted even when Prague's clock says otherwise (robot FI-3 and FI-26 Pass).
  4. Operator edits the GNet-type → class mapping in the admin without a deploy; each booking shows both the type GNet asked for and the class dispatched; a type with no mapping is refused with a clear reason (robot FI-6 and FI-27 Pass).
  5. Operator adds a partner account in the admin and the next NEW carrying that `accountNumber` lands on it; NEWs with two different account numbers land on two different partner records (the FI-8 capability — the robot grades it in Phase 102 once GNet opens the second test sender).

**Plans**: 14/14 plans complete

Plans:
**Wave 1**
- [x] 95-01-PLAN.md — Migrations 104/105: partners, vehicle-type table + seed, gnet_bookings snapshot, backfill, gnet_intake_new / gnet_find_booking / gnet_apply_price RPCs
- [x] 95-02-PLAN.md — Migrations 106/107: passengers, address parts, notes, stop parts, fleet directory, exchange log, test flag
- [x] 95-04-PLAN.md — Admin APIs for GNet partners and vehicle types
- [x] 95-05-PLAN.md — Confirm gate: no CONFIRMED without a price (D-16) + inline message
- [x] 95-06-PLAN.md — Booking enrichment + detail panel: Requested/Dispatched, partner, price marker
- [x] 95-14-PLAN.md — [BLOCKING] Install @photostructure/tz-lookup 11.8.0 (exact pin) and the airport-timezone generator input before 95-03 (orchestrator)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 95-03-PLAN.md — Offline pickup timezone (coordinates, airport code, country, Prague fallback) and local past check
- [x] 95-07-PLAN.md — [BLOCKING] Apply migrations 104-107 to production and run the smokes (orchestrator)
- [x] 95-09-PLAN.md — GNet admin section + Partners tab
- [x] 95-10-PLAN.md — Vehicle types tab
- [x] 95-11-PLAN.md — GNet flags in the bookings list and dispatch board

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 95-08-PLAN.md — Deferred distance and price via the outbox (gnet.price job, bounded Google client)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 95-12-PLAN.md — Farm In NEW rewrite: replay-first, table mapping, local past check, one RPC, new-partner email

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 95-13-PLAN.md — QUOTE budget, non-blocking UPDATE, locked CANCEL lookup, retire constant map, latency script

**UI hint**: yes
**Security-relevant**: yes — commit with `security:` prefix. The public Farm In webhook changes how it deduplicates, validates and attributes partner input; partner accounts decide whose trip an incoming NEW is.
**Database change set (migrations 104+)**: This phase ships the whole data model of the milestone so later phases only add writers, readers and screens: passengers (several per booking), structured address parts for pickup, drop-off and stops, per-field notes, a vehicles directory linked to driver assignments, partner accounts, the vehicle-type mapping, a test flag, the exchange log, and a pickup timezone. Later phases add a migration only if planning finds a gap.
**Research before planning**: How to derive the pickup location's timezone (coordinates, airport code or city) without a call that can stall the 3-second answer; what to answer and what to finish after the answer (distance and starting price) so the reply never waits on Google.
**Owner decisions before planning**: What happens to a NEW whose `accountNumber` has no partner record yet (refuse with a reason vs create a pending record for the office to confirm) — matters for the robot's "newly connected partner" scenario.
**Planning notes**: Today a NEW inserts the booking, upserts `gnet_bookings` on `transaction_id` and deletes the booking again when the transaction already exists (insert-then-delete), calls Google Routes inside the request, judges "pickup in the past" against Prague time and maps vehicle types from a code constant (`lib/gnet-vehicle-map.ts`); `accountNumber` only ends up inside the notes text.

### Phase 96: Reservation Content — Passengers, Addresses, Stops & Notes

**Goal**: Dispatch and the driver see everything the partner sent — every passenger, structured addresses, ordered stops, the booked duration of an hourly trip and each note in its own field.
**Depends on**: Phase 95 (database change set, intake)
**Requirements**: RECV-04, RECV-05, RECV-06, RECV-07, NOTE-01, NOTE-02
**Success Criteria** (what must be TRUE):
  1. A reservation with several passengers shows every passenger (first name, last name, each phone number), the passenger count and the name sign in the admin booking view and to the assigned driver in the cabinet and on the trip sheet (robot FI-5 evidence).
  2. Pickup, drop-off and each stop show their address in separate parts (line, city, state, postcode, country); an airport leg also shows the airport code, airline and flight number (FI-4 evidence).
  3. A reservation with intermediate stops shows them in the order sent, to dispatch and to the driver, and the stored distance and starting price include them (FI-4).
  4. An hourly reservation shows its booked duration to dispatch and to the driver (supports FI-9).
  5. Trip, pickup, drop-off and each stop note appear each in its own field; the driver note is visible to the driver in the cabinet and on the trip sheet, and the affiliate note only to the office (FI-7).

**Plans**: 24/24 plans complete

Plans:
- [x] 96-19-PLAN.md
- [x] 96-20-PLAN.md
- [x] 96-21-PLAN.md
- [x] 96-22-PLAN.md
- [x] 96-23-PLAN.md
- [x] 96-24-PLAN.md

**Wave 1**
- [x] 96-01-PLAN.md — Migration 109: gnet_write_content, note visibility and context, booked_minutes, intake calls the writer, erasure extended, smoke
- [x] 96-02-PLAN.md — Farm In schema moved to lib and widened; pure reservation-content mapper (passengers, parts, stops, notes, minutes)
- [x] 96-03-PLAN.md — Display rules: 1-hour phone window, honest placeholders, seat limit, booked duration, airport line, note captions
- [x] 96-04-PLAN.md — Distance and starting price through stops (gnet.price job, Google Routes intermediates)
- [x] 96-05-PLAN.md — Driver emails carry only date, time, route, fee and reference (D-06, all five emails)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 96-06-PLAN.md — [BLOCKING] Apply migration 109 to production and run the smoke (orchestrator)
- [x] 96-07-PLAN.md — Farm In NEW/UPDATE write reservation content; QUOTE through stops; TypeScript/SQL contract test
- [x] 96-08-PLAN.md — Server loaders: gated driver view (phones from pickup - 1 h, driver-visible notes only), office view, stop parts
- [x] 96-09-PLAN.md — D-11 backfill statement generator (same mapper, guarded SQL, no secrets)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 96-10-PLAN.md — Admin booking view: every passenger, name sign, seat marker, honest placeholders, booked duration
- [x] 96-11-PLAN.md — Driver trip sheet and cabinet: every passenger, phones only from one hour before pickup
- [x] 96-12-PLAN.md — Legacy driver accept page through the gated loader; cabinet lists without placeholders
- [x] 96-13-PLAN.md — Office calendar: passengers, name sign, duration and each note on labelled lines (D-07)
- [x] 96-14-PLAN.md — [BLOCKING] Re-parse unfinished GNet bookings live (D-11, orchestrator) and post-deploy checklist

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 96-15-PLAN.md — Dispatch board and bookings list: lead passenger +N, Over seat limit flag
- [x] 96-16-PLAN.md — Partner notes block with per-note Show to driver switch and audited PATCH route
- [x] 96-17-PLAN.md — Driver: partner notes, stops in order without waiting text, hourly duration, airport line

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 96-18-PLAN.md — Admin address parts disclosure, airport line and partner stops without waiting columns

**UI hint**: yes
**Security-relevant**: no — but partner-supplied text is untrusted: render it as plain text only, as the driver note already is.
**Planning notes**: Today only the first passenger is stored (`client_*` columns), addresses are one text line, stops and the three note kinds are folded into one `special_requests` text capped at 1000 characters. Stops should reuse `booking_stops` (v5.0 migration 089) rather than a second table; partner trips take no per-stop waiting fee (they skip every money path).

### Phase 97: Reliable Status Delivery

**Goal**: Every dispatch step reaches GNet exactly once, in order and with documented codes only; the agreed price travels with CONFIRMED; dispatch can reject a reservation; and a failed push is visible, retried and re-sendable.
**Depends on**: Phase 95 (booking and partner-account shape)
**Requirements**: STAT-01, STAT-02, STAT-03, STAT-09, STAT-10, STAT-07 (driver change only — moved from Phase 98 by 97 D-08)
**Success Criteria** (what must be TRUE):
  1. A trip taken through the steps reaches GNet as CONFIRMED, ASSIGNED, EN_ROUTE, ON_LOCATION, PASSENGER_ON_BOARD, COMPLETE, CLOSE in that order using documented codes only; a step moved back in dispatch or a fast double click never sends an earlier or a duplicate code (robot FI-9, FI-10, FI-18 Pass).
  2. Once a trip is cancelled, rejected or closed nothing more is sent to GNet for it, whoever changes it afterwards (FI-11 and FI-24 Pass).
  3. CONFIRMED carries the agreed price with a currency GNet reads unambiguously (FI-12 Pass).
  4. Dispatch declines a received reservation from the admin and gives a reason; GNet receives REJECT with that reason (the declined outcome of FI-18).
  5. A failed push shows on the booking in the admin (what failed and when), is retried automatically and can be re-sent by hand; a GNet sign-in failure raises an alert to the operator (FI-9 keeps passing under failures).
  6. Changing the driver at any step after ASSIGNED was delivered sends the new chauffeur's name and phone to GNet at once (driver part of FI-16, D-08).

**Plans**: 17/17 plans complete (12 executed; 5 gap-closure plans 97-13..97-17 after verification gaps_found 4/6)

Plans:

**Wave 1**
- [x] 97-01-PLAN.md — Migration 111: per-code delivery ledger `gnet_status_pushes`, plan/claim/record and decline/close/resend functions, backfill, text test, smoke script
- [x] 97-02-PLAN.md — Wire format: EUR fee line on every priced message, REJECT with the reason in `providerNote`, timeout on every GNet call
- [x] 97-12-PLAN.md — Caller contract (`force` becomes `kind: 'update'`) and caller tests moved to the push seam, before the engine rewrite

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 97-03-PLAN.md — [BLOCKING, not autonomous] Apply migration 111 live: decision checkpoint, rolled-back smoke, backfill evidence, post-deploy checklist with the owner-run robot pass
- [x] 97-04-PLAN.md — Delivery engine in `lib/gnet-push.ts` over the ledger: plan, claim, send, record; in order, once; no automatic CLOSE
- [x] 97-05-PLAN.md — Cancellation: the admin cancel dialog sends CANCEL, a refused cancel is shown, a partner CANCEL closes the exchange

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 97-06-PLAN.md — Automatic retry through the `gnet.push` outbox job: one minute apart, first attempt plus five retries
- [x] 97-07-PLAN.md — Driver change and price change reach the partner under the once-only rule; STAT-07 traceability split
- [x] 97-08-PLAN.md — Admin routes Send again, Decline and Close trip; `push` summary on list and board rows
- [x] 97-11-PLAN.md — Operator alerts: retries exhausted, GNet sign-in refused (at most hourly)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 97-09-PLAN.md — Booking view: GNet exchange block, Send again, Decline reservation dialog, Close trip dialog
- [x] 97-10-PLAN.md — Markers in the bookings list and on the dispatch board; partner-price save note

**Gap closure** *(97-VERIFICATION.md gaps and 97-REVIEW.md CR-01, WR-01..WR-03, WR-05, WR-06, WR-08, WR-09)*

**Wave 1**
- [x] 97-13-PLAN.md — Migration 112 (part 1): a row being sent takes part in the ordering (CR-01), a failed send never retries ahead of CANCEL/REJECT (WR-01), a cancelled booking hands out only CANCEL/REJECT (WR-02); double, engine tests, 112 smoke

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 97-14-PLAN.md — Migration 112 (part 2): record fenced by the claim's lease, five-argument record dropped, lease 150 s over a bounded worst-case send (WR-03)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 97-15-PLAN.md — [BLOCKING, not autonomous] Apply migration 112 live: decision checkpoint, grants, md5 parity, 112 smoke, 111 smoke re-run, deploy order
- [x] 97-16-PLAN.md — A failed plan call is retried and re-planned through the gnet.push carrier (WR-05); a failed read never sends a code without the chauffeur (WR-06)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 97-17-PLAN.md — Operator alerts tell the truth and never vanish: Core outage is not a refusal, missing settings have their own wording (WR-08); unsent alerts release the window and leave a log line (WR-09)

**Security-relevant**: no — no new public surface; the GNet token and credentials stay in env.
**Planning notes**: `lib/gnet-push.ts` claims a status then pushes (at-most-once per status) and records `last_push_error`, which the code comment says is never surfaced to the admin and never retried; the sign-in path is `lib/gnet-token.ts` (getToken2, then the Core login `legacy` token). Decide whether retries ride the existing scheduler (QStash / cron) or a new one.

### Phase 98: Chauffeur, Vehicle & Closing Charges

**Goal**: GNet sees who is driving, in which car and what the trip cost, all from real records, and a change of driver or vehicle or a corrected closing reaches GNet.
**Depends on**: Phase 97 (status delivery), Phase 95 (vehicles directory table)
**Requirements**: STAT-04, STAT-05, STAT-06, STAT-07 (vehicle change; the driver change shipped in Phase 97, D-08)
**Success Criteria** (what must be TRUE):
  1. Operator keeps a fleet directory in the admin (make, model, colour, plate, year) and links one vehicle to each assignment; what GNet receives about the vehicle comes only from that record, never from a constant or free text (robot FI-14 Pass).
  2. Assigning a chauffeur sends ASSIGNED with the chauffeur's name and phone, and GNet can observe ASSIGNED as its own state before EN_ROUTE (FI-13 Pass).
  3. Closing a trip sends CLOSE with charge lines (base fare and any extras such as waiting or parking) that add up to the total; the operator can correct the lines and send CLOSE again (FI-15 Pass).
  4. Changing the driver or the vehicle at any step after assignment sends the new chauffeur and vehicle to GNet (the FI-16 warning, seen three times in the baseline, is cleared). The driver-change part ships in Phase 97 (97 D-08); this phase adds the vehicle record to the same update.

**Plans**: 22/22 plans complete (18/18 executed; 4 gap-closure plans 98-19..98-22 from 98-VERIFICATION.md, not yet executed)

Plans:
**Wave 1**
- [x] 98-01-PLAN.md — Migration 113: default vehicle, released_at, pickup free-minute pair, fleet hardening, calendar trigger, switch-off preview + release RPCs
- [x] 98-02-PLAN.md — Migration 114: CLOSE versions, SQL line recompute, first close with lines, 30-day corrected CLOSE, claim/resend carve-out
- [x] 98-03-PLAN.md — Migration 115: stop marks table, driver_mark_stop RPC, erasure of mark positions
- [x] 98-04-PLAN.md — Pure rules: class rule, labels, GNet vehicle mapping, current-assignment loader, integer-cent close maths

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 98-05-PLAN.md — Push engine: fleet vehicle + card phone on the wire, CLOSE from stored versions, ASSIGNED observe gap, ledger double
- [x] 98-06-PLAN.md — Fleet admin API: list/add/edit/default drivers, switch-off preview and confirm, removed-driver notices
- [x] 98-07-PLAN.md — Assignment API: assign with vehicle and partner rules, in-place vehicle change, driver default vehicle
- [x] 98-08-PLAN.md — Close API: close context, close with lines, corrected close, correction window, free-minute settings
- [x] 98-09-PLAN.md — Stop marks server: progress route variant, RPC wrapper, geolocation header for /driver
- [x] 98-15-PLAN.md — Driver cabinet: per-ride plate, default vehicle, released rows out of stats
- [x] 98-16-PLAN.md — Board, bookings list and detail: vehicle, No vehicle mark, actual stop times

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 98-10-PLAN.md — Fleet screens and driver card default vehicle
- [x] 98-11-PLAN.md — Assignment dialog (assign / change driver / change vehicle) and booking vehicle row
- [x] 98-12-PLAN.md — Close dialog with lines, corrected close, versions in the GNet block, free-minutes settings card
- [x] 98-13-PLAN.md — Driver trip sheet: fleet vehicle and stop-marks block
- [x] 98-14-PLAN.md — Client reminders (confirmed + assigned), calendar Car line, cancel path on the fleet record
- [x] 98-17-PLAN.md — [BLOCKING] Live apply of 113-115 with smokes (owner decision)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 98-18-PLAN.md — Owner actions: GNet support question, robot pass FI-13..FI-16, deploy-day checks

**Gap closure** *(all four in one wave, disjoint files)*
- [x] 98-19-PLAN.md — CR-01: reminder crons send no client mail to GNet partner passengers (driver reminder kept)
- [x] 98-20-PLAN.md — WR-03 + WR-01: released driver's offer link refused (security), switched-off trip reads Not assigned, Keep only for an active vehicle
- [x] 98-21-PLAN.md — WR-02 + WR-04: one current-assignment rule (Change vehicle on pending/unpaid bookings), calendar driver and car from the same row
- [x] 98-22-PLAN.md — IN-04: corrected CLOSE refused when the waiting rate is unset and charged waiting lines would be dropped

**UI hint**: yes
**Planning notes**: Today the vehicle sent to GNet is built from a model-by-class constant, a fixed colour and `drivers.vehicle_info` free text matched against a plate pattern; CLOSE carries one all-inclusive line. Assignment goes through `app/api/admin/bookings/[id]/assign/route.ts`. Check GNet's documented fee types for waiting and parking before fixing the line codes. Owner input 2026-12-16 (Phase 96 discussion): the vehicle is its own record, separate from the driver — a car is either tied to one driver or used in turn by several drivers; and time actually spent at partner stops is charged as a closing line (96 D-13).

### Phase 99: Partner Updates & Cancellations

**Goal**: A partner UPDATE is applied to every field and a CANCEL gets an explicit answer that matches the booking's state in dispatch, and the driver and the calendar follow both.
**Depends on**: Phase 96 (fields to update), Phase 97 (status delivery), Phase 95 (mapping)
**Requirements**: CHG-01, CHG-02, CHG-03
**Success Criteria** (what must be TRUE):
  1. A partner UPDATE that changes time, addresses, stops, passengers, notes or vehicle type is applied to every one of those fields, answered with success, and written to the booking history with what changed (robot FI-19 and FI-20 Pass).
  2. The assigned driver is told about the change and sees the new details on the trip sheet.
  3. A CANCEL is answered explicitly — cancelled, or refused with a reason — and the answer always matches the booking's state in dispatch; a trip already in progress is never cancelled silently (FI-22 and FI-23 Pass).
  4. On an accepted cancel the assigned driver is notified and the ops calendar event is removed (FI-23).

**Plans**: 19/20 plans executed (11/12 executed, 99-11 live apply open by owner decision; 8 gap-closure plans 99-13..99-20 from 99-REVIEW.md and 99-REVIEW-UI.md executed)

Plans:
**Wave 1**
- [x] 99-01-PLAN.md — Migration 116: partner event table, audit source, reference-figure column, 1-hour / driver-left threshold helper, gnet_apply_cancel, class-rule mirror, Reviewed RPC, smoke
- [x] 99-02-PLAN.md — Pure rules: refusal texts, RPC answer parsers, changed-field vocabulary, driver allowlist, labels, office markers
- [x] 99-03-PLAN.md — D-18 reference figure: c-tagged gnet.price run writing reference_amount_eur only

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 99-04-PLAN.md — Migration 117: gnet_apply_update v2 (threshold refusal with nothing kept, per-field history, event row, D-09 release, D-18 price lock), smoke
- [x] 99-05-PLAN.md — Partner CANCEL end to end: route through gnet_apply_cancel, driver push + Trip cancelled email, office emails
- [x] 99-06-PLAN.md — Office markers in the bookings list and on the dispatch board
- [x] 99-07-PLAN.md — Change history: Partner (GNet) author and partner field labels
- [x] 99-08-PLAN.md — Driver "Changed by partner" block and Seen (trip sheet and cabinet)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 99-09-PLAN.md — Partner UPDATE end to end: route on the v2 answer, price job, driver change notice, office emails, D-09 removed-driver notice
- [x] 99-10-PLAN.md — Booking view "Partner changes" block and the audited Reviewed action

**Wave 4** *(blocked on Wave 3 completion; 99-11 now runs after the gap-closure plans, wave 7)*
- [ ] 99-11-PLAN.md — [BLOCKING, not autonomous] Live apply of 116 and 117: decision checkpoint, grants, RLS, smokes 116/117 + 110 re-run, deploy order (depends on gap plans 99-13..99-20)

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 99-12-PLAN.md — Owner actions: GNet support question (FI-20/FI-23, refused UPDATE reply), robot pass FI-19..FI-24, reminder decision, deploy-day checks

**Gap closure** *(from code review, see 99-REVIEW-DISPOSITION.md; one executor at a time; SQL fixes go into the unapplied 116 and 117, no migration 118; none depends on 99-11)*
- [x] 99-13-PLAN.md — Migration 116 (wave 1): Reviewed by event ids, notified_at, reference state columns, one event per repeated refused cancel, cheap zone check, smoke cases (WR-05, WR-06, IN-05, IN-06)
- [x] 99-18-PLAN.md — Driver side (wave 1, no SQL): Seen stamps only what was shown, dead link refreshes, truthful "Trip removed" e-mail, no "(Prague)" label on partner trips (UWR-03, UIN-03, UIN-06)
- [x] 99-14-PLAN.md — Migration 117, price (wave 2): price job queued in the transaction, price locked once the office confirmed, gnet_apply_price re-created, smoke cases (CR-01, WR-02, WR-03, IN-02, IN-04, IN-06)
- [x] 99-20-PLAN.md — Migration 117, decisions (wave 3, split from 99-14): past answer, one event per repeated refused update, pickup zone in the history, timestamp pins, smoke cases (WR-01, WR-06, IN-01, IN-06)
- [x] 99-15-PLAN.md — Farm In route and price job on the new answers (wave 4): publish the returned price key also on a retry, UPDATE with a past pickup judged by the database, locked and reference state (CR-01, WR-01, WR-03, IN-02, IN-04, UWR-05)
- [x] 99-16-PLAN.md — Notices survive a lost answer (wave 5): notified_at stamp, catch-up on replay and unchanged, removed-driver e-mail counted (CR-01)
- [x] 99-17-PLAN.md — Office state (wave 5): Reviewed confirms only what was on screen, driver mark follows the booking's current state, unknown state shown, truthful reference line, code-only logs (UWR-01, UWR-02, UWR-04, UWR-05, WR-04, WR-05, IN-03, UIN-07)
- [x] 99-19-PLAN.md — List, board and history (wave 6): short wrapping chips, history badge and labels, Prague time, checked history id, owner's list updated with the apply-day corrections (UWR-06, UIN-01, UIN-05, UIN-06, IN-03)

**Security-relevant**: yes — commit with `security:` prefix. A partner can now change or cancel trips that are already dispatched; the answer must never claim a state dispatch does not have.
**Owner decisions before planning**: From which status a partner CANCEL is refused as "trip in progress" (for example from EN_ROUTE onward) and what dispatch sees when it is refused.
**Planning notes**: The CANCEL branch of the Farm In route writes `bookings.status` directly and the UPDATE branch overwrites flat columns and the single `client_*` passenger; check whether both can go through `advance_booking_status` and the Phase 96 stores. History may reuse the per-field booking edit log (v2.1).

### Phase 100: Certification Tooling & Evidence

**Goal**: Robot runs are safe to repeat and every piece of evidence GNet asks for is one view away: test reservations are flagged and contained, and each booking shows its fields and its exchange with GNet.
**Depends on**: Phase 99 (the fields and results the evidence view shows), Phase 95 (test flag and exchange-log tables)
**Requirements**: CERT-01, CERT-02
**Success Criteria** (what must be TRUE):
  1. A reservation from a sender flagged as test is marked as test in the admin and stays out of revenue statistics, the ops calendar and driver notifications (robot CX-1 and CX-3 stay Pass).
  2. One documented command lists and then removes every test reservation with its dependent rows; real bookings are never matched, and it is not run against the existing `gnettest` bookings before sign-off.
  3. The booking view shows in one place every field GNet asks to see as evidence: pickup time, addresses and stops, passengers, requested type and class dispatched, notes, the applied UPDATE and the cancel answer (FI-3, FI-4, FI-5, FI-6, FI-7, FI-20, FI-23).
  4. The booking view shows the exchange with GNet in time order — what arrived, what we answered, what we sent — for the admin only and without credentials or tokens.

**Plans**: 42/43 plans executed (27/29 of the first round: 27 autonomous in 7 waves, one executor at a time; 100-26 live apply and 100-27 owner actions are not autonomous and nothing autonomous depends on them; 14 gap-closure plans 100-30..100-43 from 100-REVIEW.md, 100-REVIEW-SERVER.md and 100-REVIEW-UI.md, all executed 2026-12-22/23; 100-26 live apply open by owner decision, decision=hold). Revised after the plan check of 2026-12-22: 100-19 and 100-23 were split, the new plans are 100-28 and 100-29.

Plans:
**Wave 1**
- [x] 100-01-PLAN.md — Migration 118, part 1: driver test flag, evidence hold, intake stamp trigger, sender switch RPC with preview, assignment guard trigger
- [x] 100-03-PLAN.md — Migration 119, part 1: exchange-log size caps and time index, erasure reaches the log, erasure counter in TypeScript
- [x] 100-06-PLAN.md — Pure modules: test-flag rules and vocabulary; exchange-log kinds, credential redaction, no-booking scrub (one keep-list per side), size cap, row builders
- [x] 100-07-PLAN.md — Skip guards: a test reservation creates no CRM lead, no identity link, no chat contact (A-05)
- [x] 100-08-PLAN.md — Main statistics route (eight queries) and the office calendar exclude test reservations; optional test calendar

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 100-02-PLAN.md — Migration 118, part 2: stats_trips and admin_search_bookings (p_test) re-created, rolled-back smoke 118
- [x] 100-04-PLAN.md — Migration 119, part 2: purge run table, the scan (five-part match, hold, money trace, catalogue checks, fingerprint) and the listing
- [x] 100-09-PLAN.md — Assignment rule in the assign route (both ways), tolerant flag readers, send-time guard for the offer
- [x] 100-10-PLAN.md — "Test driver" switch: driver routes with the A-06 rule, driver form, Drivers table chip
- [x] 100-13-PLAN.md — Exchange log, inbound: Farm In wrapper and the writer that records after the answer
- [x] 100-16-PLAN.md — "Test sender" switch: guarded route over the 118 RPCs, Partners chip, confirm step in the partner form
- [x] 100-20-PLAN.md — Driver cabinet: TEST mark on offers, rides and the closed ride summary
- [x] 100-22-PLAN.md — Admin read APIs: booking evidence, paged exchange log, one exchange with bodies

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 100-05-PLAN.md — Migration 119, part 3: the guarded, ordered purge delete and the rolled-back smoke 119
- [x] 100-11-PLAN.md — Send-time guard: vehicle change, vehicle switched off, accepted offer
- [x] 100-12-PLAN.md — Send-time guard: 24-hour and 2-hour reminders, office cancel
- [x] 100-14-PLAN.md — Exchange log, outbound: client observer per HTTP attempt, write after the ledger record
- [x] 100-17-PLAN.md — Bookings list: TEST chip, "With test / Hide test / Only test" filter in SQL (one retry without it before 118), KPI cards without test
- [x] 100-21-PLAN.md — Driver trip sheet and token response page: TEST mark; static scan that keeps evidence out of driver code
- [x] 100-23-PLAN.md — Exchange list viewer: one entry per exchange, JSON on demand, Copy JSON, bodies as text only

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 100-15-PLAN.md — Send-time guard for partner notices, "[TEST]" office subjects, static coverage of every driver sender
- [x] 100-18-PLAN.md — TEST mark on the dispatch board, in the in-app calendar and in the booking view header
- [x] 100-24-PLAN.md — "Exchange log" tab of the GNet section: search by transaction id, requests without a booking, paging
- [x] 100-25-PLAN.md — Owner-run purge script: lists by default, deletes only behind a flag and a typed phrase with the count; static guard that application code never names the purge or the hold

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 100-19-PLAN.md — Booking view: test note, "Test sender" chip, "GNet status delivery" label

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 100-28-PLAN.md — Assignment dialog offers only drivers that fit the test-driver rule; mismatch line in the assignment section (split from 100-19)

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 100-29-PLAN.md — "GNet evidence" section (eight items, closed by default) and its mount in the booking view (split from 100-23)

**Wave 9** *(100-26 now runs after the gap-closure plans, whose last wave is 8)*
- [ ] 100-26-PLAN.md — [BLOCKING, not autonomous] Live apply of 121 and 122 (renumbered from 118 and 119) after 116 / 117: decision checkpoint, comparison of the live admin_search_bookings with file 120, catalogue pre-check, grants (eleven functions), RLS, smokes 121 / 122 + 116 / 117 re-run, purge listing only, schema cache reload, deploy order 116, 117, 121, 122 (depends on gap plans 100-30..100-43)

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 100-27-PLAN.md — [not autonomous] Owner actions: every provisional choice (the gap-closure round included), the added GNet support question, deploy-day order, purge dry run, browser, device and robot checks

**Gap closure** *(from code review, see 100-REVIEW-DISPOSITION.md; one executor at a time; this phase's migrations are renumbered 118 to 121 and 119 to 122 so that they sort after main's live migration 120; SQL fixes go into the unapplied 121 and 122; none depends on 100-26 or 100-27)*
- [x] 100-30-PLAN.md — Renumbering (wave 1, first and alone, mechanical): migrations, tests and smokes moved to 121 / 122, every reference updated; no new test, section 8 still on its old base until 100-43 (CR-01)
- [x] 100-43-PLAN.md — Base of the list function (wave 2, split from 100-30 after the plan check): admin_search_bookings rebuilt from the 120 body, verbatim test re-pointed, guard against later re-definitions, smoke step for the pickup-time order (CR-01)
- [x] 100-31-PLAN.md — Migration 121 (wave 3): restore of a sender marked test by mistake, ordered locks and source filter of the switch, true total on a repeat, smoke steps with a second actor (WR-02, IN-05, SIN-09)
- [x] 100-32-PLAN.md — Migration 122 (wave 3): allow-list guard over every migration from 116 on, count of reservations under switched-off senders, size checks that cannot abort the file, smoke steps for the two-sender rule and references, no lock on bookings (WR-01, WR-03, IN-01, IN-04, IN-07)
- [x] 100-33-PLAN.md — Owner purge script (wave 4): delete only from a terminal, 5xx and 408 are "outcome unknown", count of switched-off senders printed (IN-02, IN-03, IN-04)
- [x] 100-34-PLAN.md — Exchange log, requests without a booking (wave 4): strict allow-list by path and value shape, unknown keys and key names replaced, safe transaction id (SWR-01, SIN-05)
- [x] 100-37-PLAN.md — Admin routes (wave 4): truthful fallback of the test filter, restore route and true totals, second read in the Test driver switch (SWR-04, WR-02, SIN-08, SIN-09, SIN-11)
- [x] 100-35-PLAN.md — Exchange log, redaction (wave 5): GNet answers parsed before they are cut and redacted as text, wider credential names, ordinary words spared, reserved too-large marker, one definition of erased (SWR-03, SIN-01, SIN-02, SIN-04, SIN-06, SIN-07, SIN-13, UIN-06)
- [x] 100-36-PLAN.md — Exchange log, writers (wave 6): rows of an erased booking stored without personal data (a failed check is logged), bounded inbound write, our own credential values never stored, transaction id of an invalid payload (SWR-02, SIN-01, SIN-03, SIN-05)
- [x] 100-38-PLAN.md — Exchange list and Exchange log tab (wave 7): list answers checked element by element, section error boundary, truthful combined empty state, stable panel tests (UWR-03, UWR-06, UWR-08, UIN-07)
- [x] 100-40-PLAN.md — Test sender switch on screen (wave 7): "could not confirm" instead of "nothing was changed", the restore question after switching off with a typed account number, true totals, cut list named (UWR-04, WR-02, SIN-09, UIN-04)
- [x] 100-41-PLAN.md — Assignment dialog (wave 7): "drivers could not be loaded" told apart from "no test driver", fresh driver list after a rule refusal (UWR-07, UIN-05)
- [x] 100-39-PLAN.md — GNet evidence section (wave 8): "could not read" told apart from "the partner sent none", notes of older reservations, load time with reload, checked lists inside a boundary, Refused chip per contract (UWR-01, UWR-02, UWR-03, UIN-01, UIN-02, UIN-03)
- [x] 100-42-PLAN.md — Bookings list and static scan (wave 8): "Test filter unavailable" sign, admin-only scan over the import graph of the driver roots with name pins (SWR-04, UWR-05)

**UI hint**: yes
**Security-relevant**: yes — commit with `security:` prefix. The exchange log holds partner passengers' names and phone numbers: admin-only, no secrets stored, with a check whether the erasure process must reach it; the purge command must be impossible to point at real bookings.
**Planning notes**: The Farm In route and `lib/gnet-client.ts` are the two places where exchanges are captured. Stats, the ops calendar sync (database trigger + webhook, `lib/google-calendar.ts`) and driver notifications each need the test flag respected; `/admin/stats` already reads through SQL RPCs.

### Phase 101: Driver GPS to GNet

**Goal**: GNet follows the chauffeur's position from the moment the trip is EN_ROUTE until the passenger is on board.
**Depends on**: Phase 98 (chauffeur and assignment records), Phase 97 (status delivery and the nothing-after-the-end rule), v5.0 Phase 94 (driver cabinet)
**Requirements**: STAT-08
**Success Criteria** (what must be TRUE):
  1. While a GNet trip is EN_ROUTE, and until PASSENGER_ON_BOARD, the chauffeur's position reaches GNet at most once per second and with no gap longer than two minutes while the driver has the trip open (robot FI-17 Pass).
  2. Nothing is sent before EN_ROUTE or after PASSENGER_ON_BOARD, and nothing after cancel, reject or close.
  3. When the phone cannot give a position (permission refused, no signal, screen asleep) the driver sees a clear prompt, the trip steps keep working, and dispatch can see whether positions are arriving.

**Plans**: 22/23 plans executed (12 autonomous in 6 waves, one executor at a time; 101-11 live apply and 101-12 owner actions are not autonomous and no plan depends on either - 101-12 depends on the autonomous plans only, so the owner page is written while 101-11 stays open under a hold). Minimal version per D-01; every owner choice is provisional. Revised after the plan check of 2026-12-23: the old 101-03 was split (the slot and the failure paths are 101-13), the old 101-05 was split (the relay is 101-14), and positions can cause at most one GNet sign-in per 15 minutes for the whole account (A-15). Gap closure after the code review of 2026-12-23 (101-REVIEW-DISPOSITION.md): nine plans, 101-15 to 101-23, one executor at a time in number order; migration 123 is changed in its file because it was never applied; 101-23 (documents) runs last.

Plans:
**Wave 1**
- [x] 101-01-PLAN.md — Migration 123, part 1: nine gps_ delivery-fact columns on the assignment and the gate function driver_position_report (trip token, current driver, GNet source, exactly one open GNet row, EN_ROUTE-to-on-board window closed for good, 10-second floor)
- [x] 101-03-PLAN.md — Pure rules module (switch `on`, strict body, bounds, wire body), a cache-only token read, and the sender to GNet's location service with the account-wide sign-in guard (A-15): no sign-in without the guard, cache re-read before a renewal, no repeat with a refused token, 8-second deadline; proven with the real token module
- [x] 101-04-PLAN.md — Exchange log: kind position_push, a row builder that cannot store a coordinate, keep-list for GNet's answer, bounded writer; the two pinned assertions updated

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 101-02-PLAN.md — Migration 123, part 2: outcome function driver_position_result (first delivery, first refusal, a 15-minute renewal pause that no other failure code erases) and the rolled-back smoke 123 (thirty-six steps)
- [x] 101-10-PLAN.md — Owner-run script scripts/gnet-position-check.sh: typed confirmation, one sign-in, one fixed public position, read-back, named verdicts; tested against a fake curl only
- [x] 101-13-PLAN.md — Sender, second part (split from 101-03): the one-per-second account slot that fails closed towards GNet, every answer of GNet without a retry, and no send after a 4-second wait

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 101-08-PLAN.md — Dispatch data: position summary computed at read time (arriving, none for N min, not shared, waiting, not started, ended, could not be read) through a separate tolerant read inside attachGnetInfo
- [x] 101-14-PLAN.md — Relay (split from 101-05): send, record the outcome as a code, at most two masked exchange-log rows per assignment; bounded, never throws, nothing retried

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 101-05-PLAN.md — Route POST /api/driver/trip/[token]/position: guards, one SQL decision, one-word answers, relay scheduled after the answer; own limiter key; static scan of the driver closure rewritten in the same task
- [x] 101-09-PLAN.md — Dispatch screen: the line "Driver position" in the booking view and the chip "No position" on the board card

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 101-06-PLAN.md — Client hook useDriverPosition: one watch, fresh fix after 20 s, send every 30 s, foreground only with a wake lock, error states and reports, clean stop

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 101-07-PLAN.md — Trip screen: hook mounted for partner trips while the switch is on, status line with its sentences, the notice in the "On my way" dialog; steps never wait for a position

**Wave 7** *(blocked on Wave 6 completion; the two plans do not depend on each other)*
- [ ] 101-11-PLAN.md — [BLOCKING, not autonomous] Live apply of 123 after 116, 117, 121, 122: decision checkpoint (expected today: hold, and the plan then stays open without a summary), numbering and catalogue pre-checks, apply under a lock timeout, schema cache reload, grants, smoke 123 and smoke 122 re-run, deploy order with position sharing switched off
- [x] 101-12-PLAN.md — [not autonomous] Owner actions: every provisional choice and sentence, the position check (Check A, B, C), six questions added to the GNet support e-mail, deploy-day order, phone checks, Upstash and legal checks, note for Phase 102

**Gap closure after the code review** *(waves 8 to 16: one plan at a time, in number order; findings and decisions in 101-REVIEW-DISPOSITION.md)*
- [x] 101-15-PLAN.md — [gap] Migration 123 changed in place: a tenth column for the renewal pause (fixed 15 minutes, not extended), the newest failure code always stored, the smoke with 37 steps and an asserted on_board (S-WR-03, S-WR-04, C-IN-06, S-IN-04)
- [x] 101-16-PLAN.md — [gap] Sender: the account slot right before every request to GNet, a repeat after a refused token only with a slot of its own, no redirect followed and the code redirect (S-WR-02, S-WR-05)
- [x] 101-17-PLAN.md — [gap] Position route: a request without a declared length is read like any other under a cap of 1000 bytes and 2 seconds (not refused), the body is counted while it is read, the gate's ids are checked before a relay (S-WR-01, S-IN-03)
- [x] 101-18-PLAN.md — [gap] Phone hook, part 1: a phone without a usable fix gives up as "no position" after a minute and reports it, a hidden page is not counted against the phone, "paused" only after sharing, a report is repeated until it is taken (C-CR-01, C-WR-06, C-IN-01, C-WR-01)
- [x] 101-19-PLAN.md — [gap] Phone hook, part 2: the state waiting with its sentence, a run of refused sends leaves "Sharing", a recovered phone loses its problem sentence, the stop belongs to its token, token change and strict mode pinned (C-WR-03, C-WR-02, C-IN-02, C-IN-09)
- [x] 101-20-PLAN.md — [gap] Dispatch data: "not shared" by the phone's last word, silence counted from the assignment's start too, the push block's prop type names the booking source (C-WR-05, C-WR-04, C-IN-05)
- [x] 101-21-PLAN.md — [gap] Driver status line: the live region is mounted before its first sentence on partner trips, empty and without a footprint (C-IN-07, live region only)
- [x] 101-22-PLAN.md — [gap] Owner script: GNet's save answer judged like the server, secrets blanked in any letter case, the true rule about arguments and the address in its header (S-IN-05, S-IN-06)
- [x] 101-23-PLAN.md — [gap, last] Documents: the owner page after the review (changed and new provisional choices, the new sentence, the accepted findings as notes, the question about Precise Location, new deploy-day checks), ten columns and 37 smoke steps in the hold file and in the apply plan 101-11

**Security-relevant**: yes — commit with `security:` prefix. A new authenticated write path from the driver's phone that forwards to a partner; it must be bound to the driver's own assignment, rate-limited and unusable outside the EN_ROUTE-to-on-board window.
**Cut rule**: The only check graded as a warning (FI-17) and the largest single item. If it is cut, no other phase changes and Phase 102 accepts FI-17 as a known warning.
**Research before planning**: What a PWA can keep sending when the screen sleeps or the app is in the background (wake lock, foreground-only limits), and how GNet's position endpoint paces updates.

### Phase 102: Certification Run & Pilot

**Goal**: GNet signs off the Farm In direction: the robot report has nothing left that is ours to fix, the second test sender and the pilot trip with a partner on another platform are graded, and the owner can repeat the whole procedure alone.
**Depends on**: Phase 100 (tooling and evidence), Phases 95-99 (all behaviours), Phase 101 (unless cut); external — GNet must set up the second test sender and open the pilot
**Requirements**: CERT-03
**Success Criteria** (what must be TRUE):
  1. A written run procedure covers every robot scenario, the "newly connected partner" scenario and the pilot trip step by step — what to do in the admin, what to look at, how to remove test data afterwards — and the owner can follow it without a developer.
  2. After the Integration Robot is re-run, its report shows no failure, no warning and no "needs review" item that is ours to fix: every blocking check passes and the baseline items FI-3, FI-4, FI-5, FI-6, FI-7, FI-13, FI-16, FI-17, FI-20, FI-23 and FI-30 are cleared (FI-17 may stay as an accepted warning only if Phase 101 was cut).
  3. With GNet's second test sender enabled, the robot's account-number scenario shows FI-8 Pass: two senders land on two different partner records.
  4. A real pilot trip with a partner on another platform is received, dispatched, status-pushed and closed with charge lines, and GNet grades it (LV-1 Pass).
  5. GNet's sign-off of the Farm In direction is received and recorded in the repo; only then may the existing `gnettest` robot bookings be removed with the Phase 100 purge command.

**Plans**: 3/13 plans executed (7 autonomous, documents and one read-only test, one executor at a time in number order; 6 live plans 102-08 to 102-13, not autonomous, written now and left open until each step really happens - no summary before that). No product code. Every owner choice is provisional (assumptions mode).

Plans:
**Waves 1 to 7** *(autonomous, one plan at a time; plans 102-01, 102-03, 102-04, 102-05 and 102-06 write the same document)*
- [x] 102-01-PLAN.md — Run procedure in Russian (docs/gnet), part 1: its frame, the table of all robot checks, the tracer case "Past pickup", what is known about the robot, the order of the live steps, deploy day as a pointer, the test set-up; the consistency test against the source; the empty record of the robot runs
- [x] 102-02-PLAN.md — Empty records of the live steps: the gate before the first run, the FI-8 record, the pilot record, the sign-off record with the English draft of the sign-off request
- [x] 102-03-PLAN.md — Run procedure, the case "Full lifecycle": the eight robot steps with FI-1, FI-2, FI-9 to FI-16, what the reservation holds (FI-3 to FI-7) and the driver's position (FI-17, both cases)
- [ ] 102-04-PLAN.md — Run procedure, the rest of the robot run: partner update and cancel (FI-19, FI-20, FI-22 to FI-24), the second rejection case (FI-27), the checks without a case (FI-18, FI-30, CX-1, CX-3), evidence for GNet, grading the report and what to do with an item that is not cleared
- [ ] 102-05-PLAN.md — Run procedure, the parts that wait for GNet: second test sender (FI-8), the "newly connected partner" scenario, the pilot trip (LV-1), the sign-off, the removal of the test reservations
- [ ] 102-06-PLAN.md — Finish the procedure ("when something goes wrong", final test case) and the readiness list: what exists and what is open on 2026-12-23 for every part, and every gap as a finding for the owner
- [ ] 102-07-PLAN.md — Owner page: the provisional choices, fourteen questions only the owner can answer, the assumptions about the robot, the findings, his steps in order, five more questions for GNet

**Waves 8 to 13** *(live, not autonomous, in this order; each starts only when the record of the step before it allows it)*
- [ ] 102-08-PLAN.md — [BLOCKING, not autonomous] Gate before the first robot run: the owner's answers, deploy day through the hold plans 99-11, 100-26 and 101-11 (116, 117, 121, 122, 123, then the code with position sharing off), the check lists, the test set-up, the gate line
- [ ] 102-09-PLAN.md — [not autonomous] Step 0 (the position check on a test reservation that is on its way, the Upstash reading, the position switch), then the robot run after deploy day, graded check by check into the record; items that are not cleared sorted (our behaviour, evidence, GNet's reading); repeated until nothing is ours to fix
- [ ] 102-10-PLAN.md — [not autonomous, waits for GNet] FI-8 with the second test sender: the second partner record marked as test, the account-number scenario, the grade
- [ ] 102-11-PLAN.md — [not autonomous, waits for GNet] Pilot trip with a real partner: checks before the day, the trip to its closing charge lines, GNet's grade of LV-1; no trip data in the repo
- [ ] 102-12-PLAN.md — [not autonomous] Sign-off: the owner sends the request, GNet's sentence is recorded word for word, CERT-03 is ticked
- [ ] 102-13-PLAN.md — [BLOCKING, not autonomous] After the recorded sign-off: the evidence hold of the test senders released by the owner's decision, the purge listing read by the owner, the delete run by the owner

**Owner decisions before planning**: Who asks GNet for the sign-off and how it is evidenced; whether to run the robot after each earlier phase as a progress check (cheap, shows the baseline moving).
**Planning notes**: The request for the second test sender and the pilot was emailed to support@grdd.net on 2026-12-14; if GNet has not answered by the time Phase 101 ends, Phase 102 starts with the parts that need nothing from GNet (procedure, robot re-run) and finishes when FI-8 and LV-1 become gradable.

## Parked Phase Details (from v4.0, in Backlog)

Kept here so `/gsd-execute-phase 78` and `/gsd-discuss-phase 79` still resolve; the Phase 78 directory stays in `.planning/phases/`.

### Phase 78: WhatsApp Cloud API Channel (Dedicated Number)

**Status**: DEFERRED to Backlog 999.9 by owner decision 2026-10-18 — parked at 78-11 Task 2 (owner Meta onboarding). Site keeps the personal number. Resume with `/gsd-execute-phase 78` when the owner brings it back.

**Goal**: WhatsApp conversations with Prestigo run on a new dedicated business number connected to Chatwoot through the WhatsApp Cloud API, and the site stops publishing the owner's personal number +420 725 986 855 (which returns to personal use after a transition period). Replanned 2026-09-29: Coexistence on the personal number was dropped by owner decision.
**Depends on**: Phase 77
**Requirements**: WA-01, WA-02, WA-03, WA-04
**Success Criteria** (what must be TRUE):
  1. WhatsApp messages to the new dedicated business number arrive in Chatwoot and can be answered from Chatwoot.
  2. Every public contact surface of the site (WhatsApp and phone links, JSON-LD, email footers, llms.txt, 7-locale content) shows the new number; the personal number is no longer published, and its transition auto-reply points customers to the new number.
  3. Operator can message a customer outside the 24-hour window using pre-approved WhatsApp templates (booking change, payment help, review request, trip reminder).
  4. A documented runbook covers WhatsApp channel recovery, current per-message pricing, and the rule that inboxes are never deleted without a fresh backup.

**Plans**: 10/17 plans executed

Plans:
**Wave 1**
- [x] 78-01-PLAN.md — Single business-number constant (current value) + link surfaces (Footer, Hero, contact, privacy, booking, form) + repo guard A (WA-04 stage a)
- [x] 78-02-PLAN.md — Meta credential custody: env example, pre-commit name gate + token shape, isolation guard forbids WhatsApp API in site code (security)
- [x] 78-03-PLAN.md — Graph client + idempotent templates-as-code CLI (--validate/--dry-run/--status/--only/--allow-edit), never deletes
- [x] 78-04-PLAN.md — Chatwoot config-as-code: WhatsApp inbox, ch-whatsapp + window-closing rules (execution_delay), owner membership, inspect --whatsapp
- [x] 78-05-PLAN.md — WhatsApp runbook: recovery, never-delete-without-backup, dated EUR pricing, PIN/SIM custody, transition + off-site checklists (WA-03)
- [x] 78-06-PLAN.md — Owner decision: WhatsApp/Meta privacy disclosure now (7 locales + freeze) or defer to Phase 82

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 78-07-PLAN.md — JSON-LD, email footers, llms text read the constant; code-wide single source; live check script proven on prod (WA-04 stage a)
- [x] 78-08-PLAN.md — WA-02 templates as code: booking change, payment help, review request, trip reminder x 7 locales
- [x] 78-09-PLAN.md — WhatsApp channel ops CLI: signature probe, --harden (app_secret), --number/--register (owner PIN), recovery levers (security)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 78-10-PLAN.md — Remaining templates (driver details, re-open, invoice ready per D-10 owner decision, payment received) — 56 submissions valid
- [ ] 78-11-PLAN.md — EUR confirmation (one-way) + owner Meta onboarding: new SIM, "Prestigo Messaging" app Live, number + display name, own-PIN registration, token

**Wave 4** *(blocked on Wave 3 completion)*
- [ ] 78-12-PLAN.md — Chatwoot manual inbox + enforced webhook signatures + D-06 go-live matrix from a second phone
- [ ] 78-13-PLAN.md — Submit all 56 templates to the new WABA (slice first, idempotent rerun)

**Wave 5** *(blocked on Wave 4 completion)*
- [ ] 78-14-PLAN.md — Owner go/no-go (one-way) -> flip the constant, scripted 7-locale content replace (context-bounded), snapshots, deploy + live check (WA-04 stage b)
- [ ] 78-15-PLAN.md — WA-02 acceptance: approved templates sent outside the 24 h window, quick-reply reopen, window-closing label test

**Wave 6** *(needs only 78-14; does not wait for Meta template approval in 78-15)*
- [ ] 78-16-PLAN.md — Guard B + manifest freeze, final away-message text + launch-day pricing re-check, owner confirms the away message is live on the former number

**Wave 7** *(blocked on 78-15 and 78-16)*
- [ ] 78-17-PLAN.md — Stored-text inventory (Supabase/Chatwoot), test-data cleanup, off-site checklist, verified end state (pricing backstop)

### Phase 79: Instagram + Facebook Channels

**Status**: DEFERRED to Backlog 999.12 by owner decision 2026-11-02 — not started (no discuss/plans). Parked together with Phase 78: no Meta messaging app, WhatsApp, Instagram or Facebook channel for now. Locked when resumed: app and business verification under chelautotrans s.r.o. (IČO 05650801), as in 78 D-04. Resume with `/gsd-discuss-phase 79` after 78 is back.

**Goal**: Instagram and Facebook Page conversations join the same Chatwoot inbox as every other channel. Sequenced after WhatsApp/email/widget are stable to reduce blast radius if Meta App Review stalls or a scope-mixing rejection occurs.
**Depends on**: Phase 78
**Requirements**: SOC-01, SOC-02
**Success Criteria** (what must be TRUE):
  1. Instagram direct messages to the Prestigo account arrive in Chatwoot and can be answered from Chatwoot.
  2. Facebook Page messages arrive in Chatwoot and can be answered from Chatwoot.

**Plans**: TBD

## Progress

**Execution Order (v6.0):** 95 → 96 → 97 → 98 → 99 → 100 → 101 → 102

| Phase | Milestone | Plans Complete | Status | Completed |
|-------|-----------|----------------|--------|-----------|
| 54. MDX Infrastructure | v1.0 | 2/2 | Complete | 2026-05-14 |
| 55. Blog UI — Listing + Article Pages | v1.0 | 3/3 | Complete | 2026-05-14 |
| 56. Article Migration + SEO Wiring | v1.0 | 4/4 | Complete | 2026-05-15 |
| 57. Customer Auth Foundation | v2.0 | 3/3 | Complete | 2026-06-11 |
| 58. Sign-in UI + Account Dashboard | v2.0 | 5/5 | Complete | 2026-06-12 |
| 59. Booking Flow Redesign (Blacklane) | v2.0 | 5/5 | Complete | 2026-06-17 |
| 60. Auth-in-Checkout + Guest Path | v2.0 | 1/1 | Complete | 2026-06-17 |
| 61. Analytics Preservation & E2E Verify | v2.0 | 1/1 | Complete | 2026-06-17 |
| 62. Abandoned & Unpaid Booking Capture | v2.1 | 4/4 | Complete | 2026-08-20 |
| 63. Admin Booking Editing + Change Notification | v2.1 | 5/5 | Complete | 2026-08-21 |
| 64. Admin-Created Bookings with Payment Link | v2.1 | 4/4 | Complete | 2026-08-25 |
| 65. Dispatch — Future-First Bookings List | v2.2 | 4/4 | Complete | 2026-08-31 |
| 66. Driver Trip Portal — Permanent Link & Trip Sheet | v2.2 | 2/2 | Complete | 2026-09-01 |
| 67. Driver Trip Portal — Status Marking, Notes & Admin Visibility | v2.2 | 2/2 | Complete | 2026-09-02 |
| 68. i18n Foundation & Routing | v3.0 | 2/2 | Complete    | 2026-09-03 |
| 69. String Externalization — UI Chrome | v3.0 | 5/5 | Complete    | 2026-09-04 |
| 70. String Externalization — Booking & Account | v3.0 | 8/8 | Complete    | 2026-09-05 |
| 71. Content Externalization — Marketing & SEO Pages | v3.0 | 9/9 | Complete    | 2026-09-11 |
| 72. AI Translation Pipeline & Catalogs | v3.0 | 5/5 | Complete    | 2026-09-17 |
| 73. Non-Latin & RTL Infra (AR, HI, ZH) | v3.0 | 14/14 | Complete    | 2026-09-20 |
| 74. SEO — hreflang, Metadata, Sitemap, Switcher | v3.0 | 6/6 | Complete    | 2026-09-24 |
| 75. E2E Verification & Launch | v3.0 | 36/36 | Complete    | 2026-09-27 |
| 76. VPS Infrastructure | v4.0 | 9/9 | Complete    | 2026-09-28 |
| 77. Chatwoot Deployment + Core Channels | v4.0 | 13/13 | Complete    | 2026-09-29 |
| 78. WhatsApp Cloud API Channel (Dedicated Number) | v4.0 | 10/17 | Parked (999.9) | - |
| 79. Instagram + Facebook Channels | v4.0 | 0/0 | Parked (999.12) | - |
| 80. EspoCRM Deployment + Core Entities | v4.0 | 13/13 | Complete    | 2026-10-17 |
| 81. Lead Capture (Site Forms → Supabase + EspoCRM) | v4.0 | 11/11 | Complete    | 2026-10-18 |
| 82. Site ↔ CRM/Chatwoot Sync Foundation | v4.0 | 16/16 | Complete    | 2026-10-26 |
| 83. CRM/Chatwoot → Site Webhooks | v4.0 | 16/16 | Complete    | 2026-10-26 |
| 84. Chatwoot Dashboard App | v4.0 | 9/9 | Complete    | 2026-10-30 |
| 85. Statistics | v4.0 | 6/6 | Complete    | 2026-11-01 |
| 86. Admin Shell | v5.0 | 13/13 | Complete | 2026-11-03 |
| 87. Status Service & Driver Step Flow | v5.0 | 20/20 | Complete | 2026-11-03 |
| 88. Card on File & Scheduled Holds | v5.0 | 17/17 | Complete | 2026-11-06 |
| 89. Cancellation Policy, Cash Guarantee & No-Show | v5.0 | 28/28 | Complete | 2026-11-09 |
| 90. Dispatch Views | v5.0 | 9/9 | Complete | 2026-11-11 |
| 91. Multi-Stop Transfers, Airport Pickup & Waiting Fees | v5.0 | 17/17 | Complete | 2026-11-14 |
| 92. Quotes | v5.0 | — | Complete | 2026-11-18 |
| 93. Day Trips & Custom Tours | v5.0 | 35/35 | Complete | 2026-11-30 |
| 94. Driver Cabinet | v5.0 | — | Complete | 2026-11-26 |
| 95. Reliable Intake & Partner Mapping | v6.0 | 14/14 | In Progress|  |
| 96. Reservation Content — Passengers, Addresses, Stops & Notes | v6.0 | 24/24 | In Progress|  |
| 97. Reliable Status Delivery | v6.0 | 17/17 | In Progress|  |
| 98. Chauffeur, Vehicle & Closing Charges | v6.0 | 22/22 | In Progress|  |
| 99. Partner Updates & Cancellations | v6.0 | 19/20 | In Progress|  |
| 100. Certification Tooling & Evidence | v6.0 | 42/43 | In Progress|  |
| 101. Driver GPS to GNet | v6.0 | 22/23 | In Progress|  |
| 102. Certification Run & Pilot | v6.0 | 3/13 | In Progress|  |

## Backlog

v3.0 tech debt, deferred by owner decision 2026-09-27 until Anthropic API credits are topped up. Source: milestones/v3.0-MILESTONE-AUDIT.md, milestones/v3.0-phases/75-*/deferred-items.md, .planning/WINDOWS.md.

- [ ] **999.1 Re-enable AI translation** — top up Anthropic API credit, re-enable the i18n Translate GH workflow; translate + publish the parked `_deferred-blog/prague-to-budapest-private-transfer.mdx` in 6 locales
- [ ] **999.2 Localized client emails + confirmation page** — thread booking locale into `lib/email*.ts` (16 templates) and localize `app/[locale]/book/confirmation/page.tsx` (WINDOWS #21, D-05)
- [ ] **999.3 Remaining translation content** — `/routes` hub per-route blurbs (WINDOWS #16); ArticleByline "By/Published/Updated" + locale-aware byline/blog-card dates; catalog residual (293 leaf findings on unscanned pages — triage via `scripts/qa/en_leak_catalog.py`); `/ru/fleet` 768px overflow
- [ ] **999.4 Content-rule fix** — remove the Uber comparison from `/services/airport-transfer` FAQ (EN + 6 locales) and review airport blog posts (no Uber, no prices)
- [ ] **999.5 RU/AR signed-in booking E2E** — owner creates test account + `scripts/qa/.e2e-account.json`, run `booking_e2e.py --locales "" --account ru,ar` (WINDOWS #25, VER-01 override)
- [ ] **999.6 SEO/share polish** — og:locale on openGraph overrides, mirror custom og:image to twitter:image, page-specific share titles; IN-01 MDX locale double-prefix guard; IN-02 per-field `t.has`; GSC hreflang report check
- [ ] **999.7 Meta/CAPI robustness** — WR-06 warn-once on malformed pixel ID/CAPI token; IN-03 encode CAPI token via `URL.searchParams`
- [ ] **999.8 Test/QA infra** — fix worktree `next-intl/server` relative-path import in 5 test files (WINDOWS #17–19); QA-script fixes (share_meta asymmetric check, en_leak icon-child skip, IN-04 route.abort); close stale WINDOWS #8; Nyquist `/gsd-validate-phase` for 68–75; Playwright E2E in CI once Vercel Preview works. IN-05 (raw 404 without `lang`) = Next.js framework behaviour, won't-fix
- [ ] **999.9 Phase 78 WhatsApp dedicated number (resume)** — 10/17 plans done; resume at 78-11 Task 2: new SIM, "Prestigo Messaging" app Live, number + display name, own PIN, token, EUR card, business verification; then 78-12..78-17 (go-live, submit 56 templates, site number switch, acceptance). Deferred by owner 2026-10-18
- [ ] **999.10 Chatwoot webhook reconcile job (D-21)** — periodic job that lists recently created and resolved Chatwoot conversations and re-enqueues hook.chat_intake / hook.chat_resolve rows for events Chatwoot's at-most-once account webhook lost; manual recovery is in infra/vps/runbooks/inbound-webhooks.md until then
- [ ] **999.11 Phase 83 review follow-ups** — open warnings from 83-REVIEW.md / 83-REVIEW-DISPOSITION.md: first WR-06 (erasure treats a Note-stream 403 as "no notes", uncounted) and WR-02 (concurrent intake/contact/sync can create a duplicate EspoCRM Contact outside the registry — erasure would miss it); then WR-01 (label between intake retries leaves an orphan Lead), WR-03 (lost conversion Note → Phase 85 counts), WR-04 (Chatwoot rotate loses events until redeploy), WR-05 (visitor Markdown in CRM fields), WR-07 (no cap on deadline reschedules), IN-01..05; plus the D-01 edge: a widget visitor whose email belongs to a site login account is classed as a stranger (identity not linked to user_id)
- [ ] **999.12 Phase 79 Instagram + Facebook channels (resume)** — SOC-01/02 not started; depends on 999.9 (the shared "Prestigo Messaging" Meta app, 78 D-01). Open questions for discuss: create the app inside 79 vs wait for 78, App Review / Advanced Access + business verification (chelautotrans s.r.o.), Instagram Login vs Page-linked Instagram channel, single reply surface + labels/routing. Deferred by owner 2026-11-02
- [ ] **999.13 Invoices and tax documents (faktury)** — generate and issue invoices from the admin for bookings and partner accounts (today: no PDF library in the repo, invoices are made by hand via HTML → headless Chrome → PDF and sent with Resend; reverse-charge VAT cases exist). Open questions for discuss: who gets one (site clients, corporate accounts, GNet partners), numbering series, VAT handling, automatic vs on request, storage and re-issue. Owner priority, raised 2026-12-16 in the Phase 96 discussion
- [ ] **999.14 Client email when the driver accepts (site bookings)** — once the assigned driver accepts, the site (non-GNet) client automatically gets an email with the booking, the driver and the car; the template already exists as a hand-run script (`scripts/email-templates/driver-assigned.mjs`, untracked in the main checkout). Needs the car as a real record (Phase 98 fleet directory) to state the vehicle reliably; client-locale wording ties to 999.2. Owner priority, raised 2026-12-16 in the Phase 96 discussion
- [ ] **999.15 Name sign for every booking, with send to tablet** — a name board for all bookings (not only GNet, where Phase 96 shows the partner's name sign as text) that the driver can push to a tablet. Raised by the owner 2026-12-16 in the Phase 96 discussion
