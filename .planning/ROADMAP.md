# Roadmap: Prestigo

## Milestones

- ✅ **v1.0 SEO Blog** — Phases 54-56 (shipped 2026-05-15)
- ✅ **v2.0 Blacklane-style Booking + Customer Accounts** — Phases 57-61 (shipped 2026-06-18)
- ✅ **v2.1 Admin Booking Management & Payment Recovery** — Phases 62-64 (shipped 2026-08-26)
- ✅ **v2.2 Dispatch & Driver Trip Portal** — Phases 65-67 (shipped 2026-09-02)
- ✅ **v3.0 Site Internationalization (i18n)** — Phases 68-75 (shipped 2026-09-27)
- ✅ **v4.0 Helpdesk + CRM** — Phases 76-85 (shipped 2026-11-02; 78/79 parked in backlog)
- ✅ **v5.0 Payments, Quotes & Day Trips** — Phases 86-94 (shipped 2026-12-03)
- ✅ **v6.0 GNet Farm In Certification** — Phases 95-102 (closed 2026-12-25 by owner override; 102 parked in backlog 999.16)
- 🚧 **v7.0 Mobile App (App Store + Google Play)** — Phases 103-107.1 (in progress)
- 📋 **v8.0 Events: Fleet Coordination for Conferences** — Phases 108-118 (planned; starts once the first v7.0 app version is submitted; draft scope: `milestones/v8.0-DRAFT-CONTEXT.md`)

## Phases

### 🚧 v7.0 Mobile App (App Store + Google Play) (In Progress)

**Milestone Goal:** Drivers install Prestigo from the App Store and Google Play and run every trip in it, with alerts and position that keep working when the phone is locked.

**Two releases:** Phases 103-107 ship release 1 (first submission about 1 March 2027): the driver app with native alerts and position while the trip screen is open, no background location. Phase 107.1 ships release 2 as an update: position with the phone locked and trip steps queued without signal.

**Phase Numbering:** Integer phases continue from v6.0 (last phase 102). Phases 108-118 are reserved for v8.0 Events, so the release 2 work takes 107.1 (planned work, not an urgent insertion) and 108 stays the first v8.0 phase. Phases 78, 79 and 102 stay parked in the Backlog.

- [ ] **Phase 103: Store Accounts & App Foundation** - Both company store accounts are ready to publish, a signed build from this repository runs on a real iPhone and Android phone, and the website is untouched by it
- [ ] **Phase 104: Driver API** - Everything a driver reads and does in the cabinet is available to the app through a token-only API under the same rules, with a demo login for store reviewers
- [ ] **Phase 105: Driver App Core** - A driver signs in and runs a whole trip in the app, with passengers, navigation, name sign, help chat and position on partner trips
- [ ] **Phase 106: Alerts (Release 1)** - A driver's phone alerts him to offers, changes, cancellations and reminders with the app closed, and the office sees whether he saw them
- [ ] **Phase 107: Beta, Review & Release 1** - Own drivers try it on real trips, both stores approve it, drivers install it, and the May fallback date is written down
- [ ] **Phase 107.1: Position with the Phone Locked & Work Without Signal (Release 2)** - Partner trips keep sending position with the phone locked, and trip steps tapped without signal arrive once and in order

**Milestone-wide guardrails (apply to every phase):**
- **The web cabinet keeps working unchanged and is the fallback.** A change under `app/(internal)/driver` or `lib/driver-cabinet` is checked against both the cabinet and the app.
- **Status changes stay on the single writer** (`advance_booking_status`); the app gets no second status path.
- **The app talks only to a new bearer-only `/api/driver/v1/*`.** It never reads or sets a cookie, and the CSRF/Origin rules of the cabinet routes are not loosened.
- **Drivers never see client prices or the order source**, not in the app, the API or an alert.
- **No background-location permission or mode in any release 1 build**, test builds included.
- **The app folder is isolated from the site's build, tests and linter in the same commit that adds it**, or the next merge to `main` can break the production deploy.
- **Next DB migration is 126.**
- **Security-relevant phases (commit with `security:` prefix per CLAUDE.md):** 104 and 106. Security work in any other phase follows the same CLAUDE.md rule.
- **The May 2027 event never depends on store approval.** Drivers can work it from the web cabinet.
- **First submission about 1 March 2027.** v8.0 starts at that submission and does not wait for approval.
- **Owner facts:** drivers' phones are about half iPhone, half Android, so both are tested equally; for waiting and no-show the time a step reaches the server counts, and the time of the tap is evidence only.

**Execution order:** 103 → 104 → 105 → 106 → 107 → 107.1. Phase 105 can start on sign-in while 104 finishes the reads, and the server half of 106 can run beside 105. No release 2 permission or native code goes into a build before release 1 is approved. v8.0 Phase 108 may overlap 107.1.

<details>
<summary>✅ v6.0 GNet Farm In Certification (Phases 95-102) — CLOSED 2026-12-25 (override)</summary>

- [x] Phase 95: Reliable Intake & Partner Mapping (14/14 plans) — completed 2026-12-16
- [x] Phase 96: Reservation Content — Passengers, Addresses, Stops & Notes (24/24 plans) — completed 2026-12-18
- [x] Phase 97: Reliable Status Delivery (17/17 plans) — completed 2026-12-18
- [x] Phase 98: Chauffeur, Vehicle & Closing Charges (22/22 plans) — completed 2026-12-20
- [x] Phase 99: Partner Updates & Cancellations (19/20 plans) — live 2026-12-24, human checks deferred
- [x] Phase 100: Certification Tooling & Evidence (42/43 plans) — live 2026-12-24, human checks deferred
- [x] Phase 101: Driver GPS to GNet (22/23 plans) — live 2026-12-24, switched on 2026-12-25, human checks deferred
- [ ] Phase 102: Certification Run & Pilot (7/13 plans) — NOT finished, parked in Backlog 999.16

Full detail: `milestones/v6.0-ROADMAP.md`. Phase folders: `milestones/v6.0-phases/`.

</details>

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

Detail sections for the active milestone v7.0 (Phases 103-107 and 107.1). Parser note: the `### Phase N:` headers below are read by downstream tools.

### Phase 103: Store Accounts & App Foundation

**Goal**: The company can publish on both stores, and a signed build from this repository runs on a real iPhone and a real Android phone without changing anything on the website.
**Depends on**: Nothing (first phase of v7.0; builds on the live site and driver cabinet)
**Requirements**: FND-01, FND-02, FND-03, FND-04, FND-05, FND-06
**Success Criteria** (what must be TRUE):
  1. In App Store Connect and Play Console nothing is pending: agreements accepted, organisation and EU trader status verified, Apple membership valid past the summer of 2027, Google's production release open to the account; the seller name (chelautotrans s.r.o.) and the app name are settled.
  2. A signed build made in the cloud installs on a real iPhone from TestFlight and on a real Android phone from Play internal testing.
  3. With the app folder in the repository, the site's production build, tests and linter run as before, and a change to the app alone does not deploy the site.
  4. A test crash on a phone shows up for the team with the app version and the device model, and with no passenger name, phone, address or trip link.
  5. The owner has one list of signing keys, certificates and store credentials (where each is kept, when it expires) and one list of every piece of driver and passenger data the app handles.

**Plans:** 13 plans

Plans:
- [ ] 103-01-PLAN.md — owner session 1: which accounts exist, start the slow ones, app name and id, one package list approved
- [ ] 103-02-PLAN.md — orchestrator: code worktree, website baseline, app packages installed, staging decision
- [ ] 103-03-PLAN.md — tracer: one screen on the shared contract, in one commit with the isolation of the website's tools
- [ ] 103-13-PLAN.md — guards for the app config, phone permissions and the shared folder (runs right after 103-03, before 103-04)
- [ ] 103-04-PLAN.md — crash reporting without passenger data, diagnostics screen, check scripts
- [ ] 103-05-PLAN.md — app icon, owner scripts, list of keys, list of data
- [ ] 103-06-PLAN.md — full checks, owner's yes, merge of the app folder, live site check
- [ ] 103-07-PLAN.md — Expo and Sentry projects wired in an app-only merge that Vercel must skip
- [ ] 103-08-PLAN.md — Apple account ready, first iPhone build in TestFlight, installed, two test crashes
- [ ] 103-09-PLAN.md — Google account ready, first Android release in internal testing, installed, two test crashes
- [ ] 103-10-PLAN.md — throwaway trial program (push, chat, locked-screen position), outside the repository
- [ ] 103-11-PLAN.md — trials on both phones (Android first, without waiting for Apple), findings for Phases 105, 106 and 107.1, trial program deleted
- [ ] 103-12-PLAN.md — crash reports judged, both lists confirmed by the owner, verdict per requirement

**Research before planning**: Whether Expo SDK 59 is stable with a cloud build image (else 58.1.5 and one upgrade after release 1); the shared contract folder through the app bundler (Metro); how to build a staging target (the migrations cannot build a database from zero); 16 KB page support of the native libraries.
**Owner actions**: The account checks in both consoles and any verification they ask for.
**Planning notes**: Layout from research: `apps/driver/` (the app; imports only from `shared/`, never from `lib/`) and `shared/driver-api/` (the contract used by both sides); no npm workspaces (the app needs a newer React than the site pins). Isolation edits: `tsconfig.json`, `vitest.config.ts`, `eslint.config.mjs`, `.vercelignore` (never `shared/`) plus a Vercel ignored-build step; build the app from a clean checkout. Add key and certificate file types to `.gitignore` and the pre-commit secret scan. Throwaway spikes on real phones: a test push, the help chat in a web view, locked-screen position (informs Phase 107.1). Later phases keep the data list up to date; Phase 107 fills the store forms from it. Apple unlisted distribution is decided (install from a link). Links that open the app are deferred (FUT-01), so the `.well-known` matcher change the research lists is not part of this phase.

### Phase 104: Driver API

**Goal**: Everything a driver can read and do in the web cabinet is available to the app through a token-only API, under the same rules, while the cabinet behaves as before.
**Depends on**: Phase 103 (app folder and shared contract proven, staging decided)
**Requirements**: API-01, API-02, API-03, API-04, API-05, API-06, API-07, API-08, API-09, API-10
**Success Criteria** (what must be TRUE):
  1. A driver signs in with the emailed code and stays signed in on that phone while he keeps using it; once he signs out or the office disables him, that phone gets nothing more. A browser's cabinet cookie opens nothing in this API.
  2. The app receives the same offers, rides and trip view as the cabinet (no client price, no order source, passenger phones only from one hour before pickup) and can send every trip action: accept or decline, each step, stop marks, no-show request, partner-change acknowledgement, cash confirmation and trip note.
  3. An action sent again after a lost answer happens once and is answered as the first time; the office sees for each step both the time of the driver's tap and the time it reached the server, and waiting and no-show still count from arrival.
  4. A store reviewer signs in with the fixed demo login on any day and finds one open offer, one upcoming ride and one ride ready to start; using them sends no client email, places no card hold and sends nothing to GNet. The fixed code opens no other account and does not work when switched off.
  5. The web cabinet behaves exactly as before, and the API tells the app the oldest app version still supported.

**Plans**: TBD
**Security-relevant**: yes — commit with `security:` prefix. A new sign-in surface, bearer sessions, a fixed demo code and new write routes.
**Research before planning**: Which side effects a test booking still has (client email, CRM sync, calendar) before demo rides are built on it; how the reviewer reaches the position screen and permission prompt on a demo ride that is not a GNet booking.
**Planning notes**: Every route gets a rate-limit key (a missing key allows everything), keyed by session as well as IP. Migration 126: session columns (`client`, `app_version`, `last_seen_at`), `driver_devices`, step event record; sliding expiry for app sessions (today a session ends 30 days after sign-in). Move the trip view loader out of `TripScreenForToken.tsx` and share view models with the cabinet (the largest regression risk). The step endpoint takes an idempotency key (`action_id`) and the age of the tap from the first release, because the request schema is strict and installed apps cannot be changed later. Also build the position route that APP-12 (Phase 105) needs; no API requirement names it. After this phase the API changes only by adding. New tables that reference bookings or assignments are added to the GNet test purge functions. Apply the migration before any store build reaches drivers.

### Phase 105: Driver App Core

**Goal**: A driver runs a whole trip in the app on iPhone or Android, from signing in to completing it, without opening the web cabinet.
**Depends on**: Phase 104 (can start on sign-in while the reads are finished)
**Requirements**: APP-01, APP-02, APP-03, APP-04, APP-05, APP-06, APP-07, APP-08, APP-09, APP-10, APP-11, APP-12, APP-13
**Success Criteria** (what must be TRUE):
  1. A driver signs in with the emailed code, accepts or declines an open offer, sees his upcoming and past rides, and can sign out.
  2. He runs a trip one step at a time (on my way, arrived, passenger on board, completed) with stop marks, the no-show request, the cash confirmation, the trip note and the partner-change acknowledgement where they apply; he sees the passengers, can call or message them from one hour before pickup, and opens Google Maps or Waze to the pickup or destination.
  3. Without a connection he can still read his rides and show the full-screen name sign; a step that could not be sent is shown as not sent, with a retry, and is never silently lost.
  4. From the app he reaches the office in the help chat, reads the privacy text for drivers and asks for his account to be deleted (the office receives the request); on a version that is too old he sees a screen that sends him to the update.
  5. On a partner trip with the trip screen open, the app explains why before the phone asks for location, and the car's position reaches the server while the screen stays open.

**Plans**: TBD
**UI hint**: yes
**Planning notes**: Native screens, not a web wrapper (Apple guideline 4.2); a web view only for the help chat. The server decides start time, phone visibility, money and allowed actions; the app shows what it is told. Build the parity checklist from the cabinet's route and component files, not from memory. Foreground location permission only. The driver privacy text is also published on the site (new English site strings need all locales, per CLAUDE.md). The app is in English, with its strings in one file. No analytics or advertising SDKs. Send an early external TestFlight build so account and compliance problems surface early.

### Phase 106: Alerts (Release 1)

**Goal**: A driver learns of a new, changed or cancelled trip on his phone even with the app closed, and the office knows whether he saw it.
**Depends on**: Phase 105 (tapping an alert needs the screens; the server half can run beside 105)
**Requirements**: PUSH-01, PUSH-02, PUSH-03, PUSH-04, PUSH-05, PUSH-06, PUSH-07
**Success Criteria** (what must be TRUE):
  1. With the app closed, both an iPhone and an Android phone alert the driver to a new offer, a changed trip and a cancelled trip, and remind him before a trip.
  2. Tapping an alert opens the offer or trip it is about.
  3. In the admin the office sees for each alert whether it was sent, accepted by Apple or Google, and seen or opened by the driver, and is warned when an offer or a change has not been seen in time.
  4. A driver who uses both the web cabinet and the app gets one alert per event.
  5. A disabled or signed-out driver gets no alert, and an alert on a locked screen shows no passenger name or phone number.

**Plans**: TBD
**UI hint**: yes
**Security-relevant**: yes — commit with `security:` prefix. Device registration, and what reaches a lock screen or a former driver's phone.
**Research before planning**: Delivery receipts of the push service, Android notification channels, phone makers that stop background apps.
**Owner decisions before planning**: Who gets the "not seen" warning, how, and after how many minutes; the reminder times; whether "seen or opened" plus the warning is enough as delivery tracking (no receipt from the phone itself in release 1).
**Planning notes**: One sender: fan out inside `sendDriverPush` (today it selects by driver only, without checking that he is still enabled); device rows are tied to the session and deleted with it. An office cancel of a direct booking and the 24 h / 2 h reminders send no push today. Email stays as the second channel; an alert is only a hint and the app re-reads the server on every open. Fix Android channel sound and importance before the first beta (they cannot be changed later). PUSH-06 needs an explicit rule for web alerts against app alerts (the researchers disagreed on it).

### Phase 107: Beta, Review & Release 1

**Goal**: Both stores approve the app, Prestigo's drivers have it on their phones, and the May 2027 event has a written fallback.
**Depends on**: Phase 105, Phase 106
**Requirements**: REL-01, REL-02, REL-03, REL-04, REL-05, REL-06
**Success Criteria** (what must be TRUE):
  1. Prestigo's own drivers use test builds on real trips, on both iPhone and Android, for one to two weeks before submission, and each problem they report is fixed or consciously left.
  2. Both store pages are complete: description, screenshots with demo data and no prices, privacy labels and data safety form that match the data list, review notes with a demo login that works on a clean phone.
  3. The submitted release has no background-location permission or mode, and no phone offers "allow all the time".
  4. The app is approved: it is available on Google Play and, by a direct link, on the App Store.
  5. A driver installs the app and allows alerts and location by following the short guide (with the battery settings of common Android makes), and a written go / no-go date says when the May event runs on the web cabinet instead.

**Plans**: TBD
**Owner decisions before planning**: The go / no-go date (write it at the start of the phase, not after a rejection); whether subcontractor drivers install the app.
**Planning notes**: Submit about 1 March 2027 with room for two rejection rounds, iOS and Android a few days apart. File Apple's unlisted request together with the submission; a build in a beta state is declined. Re-read the official store pages before filling the forms. Dates to check against: Google precise-location declaration 2027-01-27; updates without 16 KB page support blocked from 2027-02-01. Write the rule for over-the-air updates (bug fixes only; features and permissions go through the stores). v8.0 starts at the first submission and does not wait for approval.

### Phase 107.1: Position with the Phone Locked & Work Without Signal (Release 2)

**Goal**: A partner trip keeps being tracked, and a driver's steps keep being recorded, when the phone is locked or has no signal, delivered to drivers as an update.
**Depends on**: Phase 107 (release 1 approved)
**Requirements**: BG-01, BG-02, BG-03, BG-04, BG-05
**Success Criteria** (what must be TRUE):
  1. On an active partner trip the car's position keeps arriving with the phone locked or another app in front, from "On my way" until the trip ends, and stops then.
  2. The office sees "no position from the driver" when positions stop arriving during an active trip.
  3. A driver without a connection taps the trip steps in order, and they are sent once, in order, when the connection returns.
  4. If the server refuses one of those steps, the driver is shown what to do and the later steps wait.
  5. The update passes both stores' review with the required declarations and reaches the drivers' phones.

**Plans**: TBD
**UI hint**: yes
**Research before planning**: Whether "While in use" is enough on iPhone with the chosen location library (its docs and source disagree); how Google classifies a location service limited to a trip; late-arriving steps against GNet statuses and waiting charges.
**Planning notes**: Keep it small, because v8.0 competes for the same time. Tracking starts from the driver's tap while the app is on screen; no "Always" permission. Waiting and no-show count from arrival at the server (owner decision), so steps sent late in one batch can show zero waiting minutes in partner charge lines: the office must be able to see the gap. Research proposes keeping accept/decline, cash confirmation and the no-show request online only. Road test two hours locked on each phone model the drivers use. Apple uploads need the iOS 27 SDK from April 2027 and Google raises its target API level in August 2027. Deliver at least six weeks before the event, or decide that the event runs on release 1 plus the web cabinet.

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

**Execution Order (v7.0):** 103 → 104 → 105 → 106 → 107 → 107.1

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
| 95. Reliable Intake & Partner Mapping | v6.0 | 14/14 | Complete | 2026-12-16 |
| 96. Reservation Content — Passengers, Addresses, Stops & Notes | v6.0 | 24/24 | Complete | 2026-12-18 |
| 97. Reliable Status Delivery | v6.0 | 17/17 | Complete | 2026-12-18 |
| 98. Chauffeur, Vehicle & Closing Charges | v6.0 | 22/22 | Complete | 2026-12-20 |
| 99. Partner Updates & Cancellations | v6.0 | 19/20 | Live, checks deferred | 2026-12-24 |
| 100. Certification Tooling & Evidence | v6.0 | 42/43 | Live, checks deferred | 2026-12-24 |
| 101. Driver GPS to GNet | v6.0 | 22/23 | Live, checks deferred | 2026-12-25 |
| 102. Certification Run & Pilot | v6.0 | 7/13 | Parked (999.16) | - |
| 103. Store Accounts & App Foundation | v7.0 | 7/13 | In progress | - |
| 104. Driver API | v7.0 | 0/TBD | Not started | - |
| 105. Driver App Core | v7.0 | 0/TBD | Not started | - |
| 106. Alerts (Release 1) | v7.0 | 0/TBD | Not started | - |
| 107. Beta, Review & Release 1 | v7.0 | 0/TBD | Not started | - |
| 107.1. Position with the Phone Locked & Work Without Signal (Release 2) | v7.0 | 0/TBD | Not started | - |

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
- [x] **999.13 Invoices and tax documents (faktury)** — generate and issue invoices from the admin for bookings and partner accounts (today: no PDF library in the repo, invoices are made by hand via HTML → headless Chrome → PDF and sent with Resend; reverse-charge VAT cases exist). Open questions for discuss: who gets one (site clients, corporate accounts, GNet partners), numbering series, VAT handling, automatic vs on request, storage and re-issue. Owner priority, raised 2026-12-16 in the Phase 96 discussion — DONE 2026-12-25 (PR #207, migration 125): Invoices section in the admin, one invoice for several bookings, VAT typed per line, series P2026-0001, PDF and send by button. Not built: credit notes.
- [x] **999.14 Client email when the driver accepts (site bookings)** — once the assigned driver accepts, the site (non-GNet) client automatically gets an email with the booking, the driver and the car; the template already exists as a hand-run script (`scripts/email-templates/driver-assigned.mjs`, untracked in the main checkout). Needs the car as a real record (Phase 98 fleet directory) to state the vehicle reliably; client-locale wording ties to 999.2. Owner priority, raised 2026-12-16 in the Phase 96 discussion — DONE 2026-12-25 (PR #203), with all styled emails moved to the light look and table layout (PR #205).
- [x] **999.15 Name sign for every booking, with send to tablet** — a name board for all bookings (not only GNet, where Phase 96 shows the partner's name sign as text) that the driver can push to a tablet. Raised by the owner 2026-12-16 in the Phase 96 discussion — DONE 2026-12-25 (PR #204, migration 124): full-screen sign from the trip screen, read-only link for a tablet, office can change the text. No QR code.
- [ ] **999.16 Phase 102 GNet certification run and pilot (resume)** — 7/13 plans done; closed unfinished with v6.0 on 2026-12-25 by the owner. Left: the e-mail to GNet (assistant drafts, owner sends), FI-17 (re-run one robot scenario with a phone that has the test driver's trip link open and Location allowed for 5+ minutes en route), GNet's second test sender (FI-8, FI-33) and the "newly connected partner" scenario, the pilot trip with a real partner (LV-1; owner chose: pilot first, do not wait for the second sender), GNet's sign-off, then the purge of the test bookings (assistant releases the evidence hold and purges after the owner's "yes" at that moment, then restores the hold). Report to show GNet: `33708f09-adbb-4a03-83e3-188769a34d6c`. Files: `milestones/v6.0-phases/102-certification-run-pilot/` and `docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md`. Also open from Phases 99-101: 99-UAT (13 scenarios), 100-UAT (8), the human checks of 99/100/101, the legal check on sharing a driver's position with a partner, the Upstash usage look
- [ ] **999.17 Invoices follow-ups** — credit note / cancelling an issued invoice; seller VAT ID and bank details to be filled in by the owner in Admin > Invoices; decide whether booking prices are VAT-inclusive (built as: yes, VAT is taken out of the paid total); the office's edit of a name sign is not in the booking history; no QR code on the name sign
