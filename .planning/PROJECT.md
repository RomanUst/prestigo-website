# Prestigo — rideprestigo.com

## What This Is

Prestigo is a premium chauffeur service based in Prague, Czech Republic. The site (rideprestigo.com) is a Next.js 14+ App Router marketing and booking platform that handles airport transfers, intercity routes, corporate accounts, and VIP events for international travellers and corporate clients across Central Europe. The public site is served in seven languages — English at the root plus Russian, Spanish, French, Arabic (RTL), Hindi and Chinese under `/ru/`, `/es/`, `/fr/`, `/ar/`, `/hi/`, `/zh/`. Customers can sign in with email or OAuth to access a personal account with trip history and pre-filled passenger details; guest checkout is always available without registration. Behind the site, a self-hosted Chatwoot inbox (email, website chat, Telegram) and EspoCRM (leads, B2B pipeline, booking history) on a separate VPS stay in sync with Supabase, which remains the source of truth. Payments use a saved card with scheduled holds and capture on completion (or cash with a card guarantee), the operator sends multi-trip quotes with deposits, day trips are bookable online, and drivers work from a cabinet app with step-by-step trip status.

## Core Value

Every page — booking, content, or service — must convert a visitor into a confirmed booking or a qualified lead without friction.

## Current State: v6.0 closed — GNet Farm In Certification

v6.0 (closed 2026-12-25 by the owner's override, Phases 95–102) made the site a full GNet Farm In provider. A partner reservation is accepted exactly once and answered fast, with every passenger, structured addresses, ordered stops, the booked duration and each partner note in its own field. Every dispatch step reaches GNet once and in order through a delivery ledger with retries; ASSIGNED carries the chauffeur and a vehicle from the new fleet directory; CLOSE carries charge lines that add up. A partner UPDATE is applied to every field and a CANCEL is answered honestly. Test senders and test drivers keep robot traffic out of statistics, the calendar and real drivers' phones; every booking shows the exchange log and the evidence GNet asks for. The driver's position goes to GNet during the trip (switched on 2026-12-25). The GNet Integration Robot report stands at 97 blocking checks passed, 0 failed, 11 awaiting GNet's reviewer and 14 not run. **Not finished:** GNet's sign-off itself. The e-mail to GNet, the second test sender, the pilot trip and FI-17 are parked in Backlog 999.16.

Shipped the same day, outside the milestone (owner priorities): the client's "Your chauffeur is assigned" email once the driver accepts; every styled email in the light look with a table layout that survives mail apps; a full-screen name sign for every booking with a read-only link for a tablet; invoices issued from the admin (one invoice for several bookings, VAT typed per line, series P2026-0001, PDF and send by button). Migrations 104–125 are live.

<details>
<summary>Earlier milestones</summary>

v5.0 (shipped 2026-12-03, Phases 86–94) changed how money and trips flow. Clients save a card at checkout (3DS SetupIntent); a full-amount hold is placed off-session before the trip (lead time configurable, default 72 h) and captured when the driver completes the trip, so a free cancellation costs no Stripe fee; failures produce a recovery payment link and an operator alert. Cash bookings keep a saved card as a guarantee; the cancellation policy and operator-confirmed no-show fee are live for all clients. One status service (`advance_booking_status` compare-and-set) is the only writer of `bookings.status` — admin, kanban, driver steps, no-show, cancel and the cabinet all go through it. The admin has a collapsible sidebar, light/dark theme, List / Board / Calendar dispatch views and a payment panel. Transfers take multiple stops with per-stop waiting fees and an airport pickup offset; extras can be charged to the saved card. Operators build multi-trip quotes with a secret link, deposit and remainder method that convert into bookings through the hold engine. Day trips are a bookable catalogue in 7 locales with a custom-tour request answered by a quote. Drivers have a PWA cabinet (email-code login, offers, rides, push). After the milestone, functions moved to Vercel dub1 next to Supabase and the home page reached mobile PageSpeed 100. Closed with tech debt: Phase 89 live checks D2–D13 and several human UAT items deferred by owner; GNet push has no tour mapping.

v4.0 (shipped 2026-11-02) added a self-hosted helpdesk and CRM next to the site without making the site depend on them. A Hostinger VPS runs Chatwoot (`chat.rideprestigo.com`) and EspoCRM (`crm.rideprestigo.com`) in Docker behind Caddy TLS, with nightly encrypted restic backups to Backblaze B2 (restore drill proven on a throwaway host), UptimeRobot + Healthchecks alerts and a real full-outage test showing the site, booking and Stripe keep working with the VPS down. Chatwoot is one inbox for info@/bookings@ email, a consent-gated website widget (HMAC identity for signed-in customers, all 7 locales) and Telegram, with canned responses, labels, teams and automation as code (`infra/chatwoot/sync.mjs`). EspoCRM holds Accounts/Contacts, a B2B Opportunity pipeline, read-only booking history and the sales mailbox. Every lead (contact, corporate, multi-day, abandoned checkout, site booking) is stored in Supabase and reaches EspoCRM through a Supabase outbox + QStash; HMAC-verified webhooks bring chat conversations back as Contacts/Leads and history Notes with echo-loop protection; GDPR erasure covers all three systems; a read-only Chatwoot Dashboard App shows the customer's bookings; `/admin/stats` reports conversion, repeat customers and B2B revenue. Closed with overrides: WhatsApp (Phase 78, 10/17 plans) and Instagram/Facebook (Phase 79, not started) parked in Backlog 999.9 / 999.12 by owner — the site still shows the personal WhatsApp number.

v3.0 (shipped 2026-09-27) made the whole public site multilingual without touching English SEO: English stays at the root with every existing URL unchanged, and six locales (RU, ES, FR, AR RTL, HI, ZH) are served under subpaths. next-intl `app/[locale]/` routing is composed into the CSP/Supabase/CSRF middleware; UI chrome, booking wizard, account/auth, 30 route pages, 8 service pages, marketing/legal pages and blog are externalized and translated by a re-runnable AI pipeline (`scripts/i18n-translate.mjs`, glossary + DNT + fail-closed verifier). Arabic renders RTL with bidi-isolated prices; Noto Arabic/Devanagari/SC load per locale. hreflang/sitemap/metadata/JSON-LD are localized from one `getAlternates()`. Production E2E proven across all 7 locales.

v2.2 (2026-09-02) delivered dispatcher and driver tooling (future-first admin list, permanent driver trip link + trip sheet, trip-progress marking). v2.1 delivered admin booking lifecycle control. v2.0 delivered Blacklane-style booking with customer accounts.

</details>

## Current Milestone: v7.0 Mobile App (App Store + Google Play)

**Goal:** Drivers install Prestigo from the App Store and Google Play and run every trip in it, with alerts and position that keep working when the phone is locked.

**Target features:**
- A driver app for iOS and Android, built on the Phase 94 driver cabinet (the web cabinet stays as the fallback)
- A versioned, token-authenticated driver API (the cabinet's lists are server-rendered pages today)
- Parity with the cabinet: sign-in, offers, rides, trip steps, navigation, name sign, help chat
- Native push alerts with delivery tracking
- Two releases (owner, 2026-12-21): release 1 without background position, so Google's separate background-location review cannot delay the first approval; release 2 adds position with the screen locked and steps queued offline, as an update
- Store listing, privacy forms, beta with real drivers, approval and release on both stores

**Owner facts and decisions (2026-12-21 conversation, confirmed 2026-12-25):** the first app is the driver app, a client booking app is a later, separate decision; developer accounts exist at both Apple and Google and both are organisation accounts of the company; target for the first submission is early March 2027; v8.0 Events starts as soon as the first version is submitted and does not wait for approval.

**Next after this:** v8.0 Events: Fleet Coordination for Conferences (draft scope in `milestones/v8.0-DRAFT-CONTEXT.md`; a request for an event with 140 guests at the end of May 2027).

## Requirements

### Validated

<!-- Shipped and confirmed valuable. -->

- ✓ Marketing pages (home, services, fleet, routes, about, FAQ, contact) — brownfield baseline
- ✓ Airport transfer, intercity, VIP, corporate service pages — brownfield baseline
- ✓ 30 city-to-city route pages (Green + Yellow tier) — brownfield baseline
- ✓ Admin dashboard for bookings — brownfield baseline
- ✓ Booking flow with Stripe + GNet integration — brownfield baseline
- ✓ Schema.org structured data on editorial pages — brownfield baseline
- ✓ ArticleByline component + authors system (E-E-A-T) — brownfield baseline
- ✓ Per-page git-based lastModified for sitemap — brownfield baseline
- ✓ v1.0 SEO Blog — MDX pipeline, `/blog` listing + article pages, 3 articles migrated with 301s, sitemap (phases 54–56)
- ✓ AUTH-01: Customer email sign-in (magic-link + password) via Supabase Auth — v2.0 (Phase 57)
- ✓ AUTH-04/05/06/07: Customer registration with account type, session isolation, customer_profiles RLS, sign-out — v2.0 (Phase 57)
- ✓ NAV-01/02: Auth-aware header — Sign in button (guests) / account dropdown (logged in) — v2.0 (Phase 58)
- ✓ ACCT-01/02/03: My trips page, profile editing, corporate fields (company/IČO/VAT) — v2.0 (Phase 58)
- ✓ ACCT-04: New bookings linked to user_id; anonymous/guest bookings unaffected — v2.0 (Phase 60)
- ✓ BOOK-01..05: Unified EntryBar, time-slot dropdown, flight number field, RouteMap, VehicleCard + VehicleSlideshow — v2.0 (Phase 59)
- ✓ BOOK-07: Logged-in customer's contact details pre-filled in passenger step — v2.0 (Phase 60)
- ✓ BOOK-08: Guest checkout available at every stage; sign-in optional — v2.0 (Phase 60)
- ✓ TRACK-01/02/03/05: GA4 + Meta Pixel/CAPI events preserved, price snapshot + server-side GA4, CSP/Consent Mode — v2.0 (Phases 59+61)
- ✓ TRACK-04: GA4 login/sign_up events fire (code-verified; live testing blocked by OTP) — v2.0 (Phase 60+61)
- ✓ ABND-01..06: Abandoned/unpaid checkout capture, admin unpaid queue + filter, no-duplicate webhook reconcile — v2.1 (Phase 62)
- ✓ AEDIT-01..07: Admin booking editing (schedule/vehicle/route/passenger), server-authoritative price-change review, optional branded change-notification email — v2.1 (Phase 63)
- ✓ FOLLOW-02: Per-field audit log of admin edits per booking — v2.1 (Phase 63)
- ✓ ANEW-01..05: Admin-created bookings, auto price, optional Stripe payment link + email, auto no-duplicate reconcile (incl. round-trip), no-link cash/invoice save — v2.1 (Phase 64)
- ✓ DISP-01..04: Future-first admin bookings list, persistent default-horizon setting (Future/Last N days/All), in-session past/all override, KPI counters accurate — v2.2 (Phase 65)
- ✓ DTRIP-01/02/07/08: Permanent unguessable per-assignment trip link, noindex police-presentable trip sheet, coexists with accept/decline, token invalid on terminal status/reassignment — v2.2 (Phase 66)
- ✓ DTRIP-03/04/05/06: Driver trip-progress marking (en route/arrived/on board/completed/no-show) + optional note in dedicated columns isolated from `booking.status`/GNet, surfaced to admin — v2.2 (Phase 67)
- ✓ I18N-01..04: next-intl `app/[locale]/` routing, EN at root with unchanged URLs, middleware composed with CSP/Supabase/CSRF, dynamic `lang`/`dir`, typed 7-locale config — v3.0 (Phase 68)
- ✓ STR-01/02: UI chrome, booking flow, account/auth, forms and validation text in message catalogs — v3.0 (Phases 69–70)
- ✓ CNT-01..03: Route pages, service/marketing/legal pages and blog in a per-locale content model — v3.0 (Phase 71)
- ✓ TR-01/02: Re-runnable AI translation pipeline with glossary/DNT; complete RU/ES/FR/AR/HI/ZH translations — v3.0 (Phases 72–73)
- ✓ RTL-01, FONT-01: Arabic RTL via logical properties + bidi-isolated prices; Noto Arabic/Devanagari/SC per locale — v3.0 (Phase 73)
- ✓ VER-01: Cross-locale production E2E (render, switcher, guest booking incl. RTL, analytics `site_locale`, no CSP regression, 0 EN leaks); RU/AR signed-in path accepted as unverified — v3.0 (Phase 75)
- ✓ SEO-01..04, UX-01/02: Multilingual SEO — centralized translation/index-aware `getAlternates()` (hreflang incl. `zh-Hans`, self-referencing canonical + og:url per locale), sitemap cluster, localized metadata, JSON-LD `inLanguage`, header LocaleSwitcher, language suggestion inside the consent modal; prod-verified 417 localized URLs, 0 hreflang problems — v3.0 (Phase 74)
- ✓ INFRA-01..05: Hostinger VPS with Chatwoot + EspoCRM over auto-renewing TLS, nightly encrypted offsite backups with a proven restore drill, VPS-independent alerting, unattended security updates + pinned-version upgrade runbook, site/booking/payments proven to survive a full VPS outage — v4.0 (Phase 76)
- ✓ INBOX-01..06, OPS-01/02: Chatwoot inbox for info@/bookings@ email, click-to-load site widget (7 locales, RTL, HMAC identity, no CSP/CWV regression), Telegram bot, per-channel reports, canned responses in 7 locales replacing `send-*.mjs`, channel/topic labels and assignment as code — v4.0 (Phase 77)
- ✓ CRM-01..05: EspoCRM Accounts/Contacts, B2B Opportunity Kanban with follow-ups, read-only CBooking history from Supabase, sales mailbox in EspoCRM only, operator roles/ACL runbook — v4.0 (Phase 80)
- ✓ LEAD-01..06: contact/corporate/multi-day forms, abandoned checkouts and every site booking stored in Supabase and mirrored as EspoCRM Leads via the outbox, with no regression if storage fails — v4.0 (Phase 81)
- ✓ HOOK-01..04: HMAC-verified Chatwoot/EspoCRM webhooks create Contacts/Leads from new conversations and history Notes from resolved ones, structurally barred from booking/customer tables, echo loops blocked by origin fingerprinting — v4.0 (Phase 83)
- ✓ PANEL-01/02: read-only Chatwoot Dashboard App with the customer's site bookings, origin-validated postMessage, no admin cookie — v4.0 (Phase 84)
- ✓ SYNC-01..05, GDPR-01/02: Site → EspoCRM/Chatwoot sync via Supabase outbox + QStash (bookings, payments, status changes, admin edits, signups), cross-system contact de-dup by email/E.164 with shared-number flag and admin split, one-time backfill, /admin/outbox health + retry, single erasure request across Supabase/Chatwoot/EspoCRM with audit, privacy policy in all locales — v4.0 (Phase 82, live 2026-10-20, UAT 4/4 + verification 5/5 on 2026-10-26)
- ✓ STAT-01..03: `/admin/stats` with tabs Overview / Conversion (inquiries → paid bookings by source and chat channel, plus all paid bookings of the period: after inquiry + direct = total) / Customers (repeat rate, repeat revenue share, top 10) / B2B (revenue and bookings per corporate Account); period in the URL; read-only service_role RPCs (migrations 081–083), no Chatwoot/EspoCRM calls at render — v4.0 (Phase 85, live 2026-11-01, UAT 2/2, verification 9/9, security 23/23)
- ✓ ADM-01..03, DISP-01..05: collapsible admin sidebar and persistent light theme (Phase 86); `/admin/bookings` with List / Board / Calendar tabs — kanban by status with drag-and-drop or card menu (allowed transitions only, money moves confirmed in a dialog), day/week/month calendar in Prague time coloured by status, one shared booking panel, 30 s auto-refresh through an admin-only dispatch route — v5.0 (Phase 90, live 2026-11-11, UAT 6/6 on production, verification 4/4, security 0 open)
- ✓ STAT-SVC, DRV step flow: one status service for every status writer; driver advances a trip one strict step at a time; no-show request → operator confirm — v5.0 (Phase 87)
- ✓ PAYF-01..05, HOLD-01..07, MAIL-01: save-card checkout, scheduled off-session hold, capture on completion with fallback charge, recovery link + alert, admin payment panel, owner-controlled rollout — v5.0 (Phase 88)
- ✓ Cancellation policy, cash with card guarantee, operator-confirmed no-show charge, public go-live (PR #94) — v5.0 (Phase 89)
- ✓ Multi-stop transfers priced server-side, per-stop waiting fees, airport pickup offset, extra charge to the saved card — v5.0 (Phase 91)
- ✓ QUOTE-*: multi-trip quotes with secret link, deposit / no-deposit / TBC, remainder method, versions and PDF — v5.0 (Phase 92)
- ✓ TRIP-*: day-trip catalogue in 7 locales, online booking, custom-tour request → quote — v5.0 (Phase 93)
- ✓ DCAB-*: driver cabinet PWA with email-code login, offers, rides, push, trip screen — v5.0 (Phase 94)

- ✓ RECV-01..07: partner reservations received intact (idempotent NEW, fast answer, local pickup time, all passengers, structured addresses, stops, booked duration) — v6.0 (Phases 95, 96)
- ✓ NOTE-01..02: each partner note in its own field; the driver note reaches the driver — v6.0 (Phase 96)
- ✓ MAP-01..02: vehicle-type mapping and partner accounts managed from the admin — v6.0 (Phase 95)
- ✓ STAT-01..07, 09, 10: status updates with chauffeur, vehicle from the fleet directory, charge lines, driver change, reject, visible and retried failures — v6.0 (Phases 97, 98)
- ✓ Client email once the driver accepts; all styled emails in one light look with table layout — 2026-12-25 (backlog 999.14)
- ✓ Name sign for every booking with a read-only link for a tablet — 2026-12-25 (backlog 999.15)
- ✓ Invoices from the admin: one invoice for several bookings, VAT per line, own number series, PDF and send by button — 2026-12-25 (backlog 999.13)

### Active

<!-- v6.0 leftovers: code is live, the human checks and GNet's sign-off are not done (Backlog 999.16) -->

- [ ] STAT-08: driver position to GNet (live and switched on; the robot check FI-17 still needs a run with a phone)
- [ ] CHG-01..03: partner UPDATE and CANCEL (live; 99-UAT human checks not run)
- [ ] CERT-01..02: test flag, exchange log and evidence view (live; 100-UAT human checks not run)
- [ ] CERT-03: certification run through to the pilot trip and GNet's sign-off (Phase 102, parked)

<!-- carried forward -->


- [ ] v5.0 deferred: Phase 89 live checks D2–D13; human UAT items in Phases 90–92 (touch drag, DST, live Stripe decline/3DS, quote UAT in 4 locales, counsel/accountant review); Chatwoot ops note for custom tours (`CHATWOOT_OPS_CONVERSATION_ID`); GNet tour mapping (W4); canary/test bookings cleanup; retire leaked Supabase "default" secret key
- [ ] Performance follow-ups: cache pricing tables, parallelize admin queries, watch Supabase 1–5 s upstream spikes, motion library (~140 KB) on home

<!-- infrastructure/tech-debt items carried forward + v2.2 tech debt -->

- [ ] DTRIP-05 follow-up: admin trip-progress is fetched mount-only (no polling/realtime) — "live" is on-load; candidate for polling/Supabase-realtime (pairs with DTRIP-FUT work) — v2.2 tech debt
- [ ] Phase 65 tech debt: live DB row-ordering deferred to UAT (unit tests mock RPC args); horizon upper-bound clamp (≤3650) lacks a dedicated extreme-value regression test — v2.2
- [ ] DTRIP-FUT-01/03: driver GPS/geolocation, optional push of trip-progress into GNet (push notifications shipped in v5.0 driver cabinet)
- [ ] FOLLOW-01: Automatic reminder email after N hours unpaid (deferred from v2.1)
- [ ] CR-02 follow-up: actual Stripe Payment Link deactivation (paymentLinks.update active:false) after price edit / manual confirm — v2.1 shipped a 409 guard + loud webhook alert only
- [ ] Nyquist validation not run for phases 62/63/64 (VALIDATION.md status: draft)
- [ ] Clear pre-existing red test baseline (12 files failing on main, not v2.1 regressions)
- [ ] AUTH-02: Google OAuth — code wired; Supabase Dashboard credential config still pending
- [ ] AUTH-03: Apple OAuth — code wired; Supabase Dashboard credential config still pending
- [ ] BOOK-06: Booking-method step — "Book for myself / Book as guest"; corporate also "Book for a guest" (deferred from v2.0)
- [ ] Corporate invoicing, monthly billing, cost-centre fields — basic corporate profile only in v2.0
- [ ] Email notifications — booking confirmation, reminder, driver assignment
- [ ] WA-01..04: WhatsApp Cloud API on a dedicated business number, 8 templates × 7 locales, runbook, site number switch — Phase 78 parked at 78-11 Task 2 (Backlog 999.9)
- [ ] SOC-01/02: Instagram DMs and Facebook Page messages in Chatwoot — Phase 79 not started (Backlog 999.12)
- [ ] v4.0 follow-ups: Chatwoot webhook reconcile job (999.10); Phase 83 review warnings (999.11); Phase 85 WR-02 (identity key mismatch) and WR-03 (CZK→EUR rate differs from Chatwoot panel) — next migration 084
- [ ] v3.0 i18n tech debt — localized client emails + confirmation page, /routes hub blurbs, byline dates, catalog residual, Uber-comparison FAQ rewrite, RU/AR signed-in E2E, share-meta polish, Meta/CAPI robustness, test/QA infra; parked in ROADMAP.md Backlog 999.1–999.8 until API credits are topped up

### Out of Scope

- Payment methods beyond Stripe — saved cards via Stripe shipped in v5.0
- Facebook OAuth — Google + Apple priority
- Multi-user corporate accounts, role permissions — single profile per company in v2.0
- Replacing admin auth or changing admin session model
- CS / DE / JA / KO content — i18n infra supports them; content deferred to a later milestone
- Human translation / proofreading — AI-only translation chosen for v3.0
- Per-locale ccTLDs or subdomains — single-domain subpath strategy preserves EN ranking

## Context

**Tech stack:** Next.js 14+ App Router, React 19, TypeScript, Tailwind CSS v4, Supabase (PostgreSQL + Auth/GoTrue), Stripe, deployed on Vercel. Booking flow uses Zustand (sessionStorage), Google Maps JS SDK, and GNet integration. GA4 + Meta Pixel/CAPI analytics with server-side Measurement Protocol in Stripe webhook.

**Vehicle fleet:** Three Mercedes classes — E-Class (Business), S-Class (First Class), V-Class (Business Van). Vehicle images are AVIF format at `/public/vehicles/`.

**Auth stack:** Admin auth (password-only) and customer auth (email + OAuth) both use Supabase GoTrue — isolated via middleware checks on `user_metadata.role`. Customer profiles in `customer_profiles` table with RLS. Bookings carry nullable `user_id` FK; guest checkout always valid.

**Blog:** MDX articles in `content/blog/<locale>/` (11 posts × 7 locales) plus legacy JSX articles under `app/[locale]/blog/`. Hybrid model — static dirs take precedence over dynamic MDX route. `/guides/*` and `/compare/*` redirect 308 to `/blog/*`.

**i18n:** next-intl 4.x, `i18n/locales.ts` single source, catalogs `messages/<locale>.json`, content `content/{routes,pages,blog}/<locale>/`, translation via `scripts/i18n-translate.mjs` (GH workflow disabled while API credit is empty — translate in-session; never run `--dry-run` on the repo tree). v3.0 added ~133k lines across 841 files.

**Codebase size:** phases 54–94 shipped (~100k lines in app/components/lib/infra/migrations); latest migrations 076–083 (webhook ingest, chat identity/leads, panel_bookings, stats RPCs); next migration 101 (latest 100, driver cabinet). v5.0 added ~250k lines across 1,873 files (~1,320 commits, 2026-11-02 → 2026-12-03). v4.0 added ~164k lines across 1,355 files (803 commits, 2026-09-27 → 2026-11-02).

**Helpdesk + CRM (v4.0):** VPS tree in `infra/vps/` (bootstrap, compose stacks, backup/restore, runbooks); Chatwoot and EspoCRM config as code in `infra/chatwoot/` and `infra/espocrm/` (idempotent sync scripts, owner-run, never called by the site at runtime). Outbox + QStash dispatcher in the site; `/admin/outbox` health; webhooks at `/api/webhooks/chatwoot` and `/api/webhooks/espocrm`; Dashboard App served from the site. Owner secrets live in `~/.config/prestigo/` and Vercel/VPS env only.

**Hosting (2026-12):** Vercel functions run in dub1 next to Supabase eu-west-1 (`vercel.json` regions); CSS is inlined (`experimental.inlineCss`); heavy client libraries (Supabase browser client, DayPicker) load on demand.

**GNet (2026-12):** Farm In webhook `app/api/gnet/farmin/route.ts` (Basic Auth; NEW / UPDATE / CANCEL by `affiliateReservation.action`); outbound status push `lib/gnet-push.ts` + `lib/gnet-client.ts` (`providerUpdateStatusByTransactionId`, version `V1`), token in `lib/gnet-token.ts` — getToken2 first, then the Core login `legacy` token (the account has no API Gateway user; email 2FA on the Connect login would break it). Agreed partner price in `gnet_bookings.agreed_amount_eur` (migration 103; next migration 104). Certification is graded by the Integration Robot at dashboard.grdd.net; docs at docs.grdd.dev. Robot bookings from `gnettest` are in production data until certification passes.

**Driver portal:** `driver_assignments` carries both the legacy single-use accept/decline token (`token`/`token_used_at`/`token_expires_at`) and the permanent `trip_token` (migration 060). Trip sheet at `/driver/trip/[token]` (noindex); token-gated write route `/api/driver/trip/[token]/progress` updates only trip-progress/note columns, CSRF-protected and rate-limited, structurally isolated from `booking.status`/GNet.

## Constraints

- **Tech stack**: Next.js App Router only — no Pages Router patterns
- **Styling**: Tailwind CSS v4 with existing design tokens (`bg-anthracite`, `border-anthracite-light`, `copper`, etc.) — no new CSS frameworks
- **SEO**: Every article page must have canonical URL, OG tags, Schema.org Article — non-negotiable
- **Guest checkout**: Must always remain available; sign-in is never a hard gate
- **Admin auth**: Untouched — admin session isolation must be maintained across all changes
- **v4.0 VPS independence**: public site, booking and payments must keep working when the Hostinger VPS (Chatwoot/EspoCRM) is down — sync is async via outbox
- **v4.0 CSP/consent**: chat widget needs `middleware.ts` CSP additions (script/connect incl. wss/frame/img) + `scripts/qa/baselines/csp_baseline.json`, and consent gating like `components/CookieBanner.tsx` consumers
- **Secrets**: VPS/Chatwoot/EspoCRM/WhatsApp tokens only in env (Vercel + VPS), never committed

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| MDX-in-repo (no headless CMS) | No external dependencies, free, deploy via git | ✓ Shipped v1.0 |
| Hybrid JSX + MDX articles | Existing articles too complex to convert; static dirs take precedence over dynamic route | ✓ Shipped v1.0 |
| Single `coverImage` = card thumbnail + og:image | DRY, consistent OG cards | ✓ Shipped v1.0 |
| Continue phase numbering from 53 → starts at 54 | Consistent history | ✓ Shipped v1.0 |
| Customer auth on Supabase Auth (reuse admin GoTrue infra) | No new auth library; same stack as admin | ✓ Shipped v2.0 |
| Bookings stay anonymous-capable; add nullable `user_id` FK | Guest checkout must never break | ✓ Shipped v2.0 |
| Major version bump v2.0 (new auth/accounts subsystem) | Adds a whole subsystem; phases continue from 56 → 57 | ✓ Shipped v2.0 |
| Phase 59 independent of Phase 57/58 | Booking redesign can run in parallel with auth UI | ✓ Shipped v2.0 |
| TEXT + CHECK for `account_type` (not Postgres ENUM) | Stays alterable; matches existing bookings pattern | ✓ Shipped v2.0 (Phase 57) |
| No DELETE RLS on customer_profiles — ON DELETE CASCADE only | Simpler; row removal via auth.users deletion | ✓ Shipped v2.0 (Phase 57) |
| safeReturnTo() open-redirect guard: relative-only, rejects absolute URLs | Security — prevents open redirect via OAuth returnTo | ✓ Shipped v2.0 (Phase 57) |
| NextResponse.redirect in auth callback uses explicit `{ status: 302 }` | Next.js default 307 breaks OAuth redirects | ✓ Shipped v2.0 (Phase 57) |
| EntryBar replaces Step1TripType + Step2DateTime (wizard 6→5 steps) | Blacklane-style consolidation; begin_checkout relocated to StickyBookingPanel | ✓ Shipped v2.0 (Phase 59) |
| user_id passed via Stripe metadata (never trusted from client) | Security — ownership resolved server-side only | ✓ Shipped v2.0 (Phase 60) |
| Dispatch horizon dual-state: persisted default (props) + ephemeral in-session override | DISP-03 — session filter never writes back to the saved default | ✓ Shipped v2.2 (Phase 65) |
| Separate `trip_token` column (migration 060), permanent until terminal status | DTRIP-01/08 — distinct from the single-use accept/decline token; the two flows share no mutable state | ✓ Shipped v2.2 (Phase 66) |
| `isTripLinkValid()` single predicate shared by trip-sheet render and write route | DTRIP-08 — no drift between what renders and what a write accepts; validity re-checked live (TOCTOU-closed) | ✓ Shipped v2.2 (Phase 66/67) |
| DTRIP-04 isolation-by-omission: write route imports no GNet/status module, touches only `driver_assignments` | Trip-progress must never mutate `booking.status` or push to GNet; grep gates enforce it structurally | ✓ Shipped v2.2 (Phase 67) |
| Driver note rendered as React JSX text (no `dangerouslySetInnerHTML`) | XSS — untrusted driver free text auto-escaped in the admin DOM | ✓ Shipped v2.2 (Phase 67) |
| v3.0: `next-intl` + `app/[locale]/` with `localePrefix: 'as-needed'` | EN stays at root with unchanged URLs → zero SEO-ranking risk; de-facto App Router i18n standard | ✓ Good — shipped v3.0 |
| v3.0: EN default at root, other locales in subpaths (not `/en` prefix, not ccTLD) | Preserve existing ranked English URLs; single domain; avoids a site-wide 301 | ✓ Good — EN URLs unchanged |
| v3.0 locale set: RU, ES, FR, AR, HI, ZH (owner choice; no CS/DE this milestone) | World-language reach + premium Prague segments; CS/DE/JA/KO deferred, infra ready | ✓ Shipped v3.0 |
| v3.0: locale-middleware composed INTO existing middleware (not replacing it) | CSP nonce + Supabase session + CSRF must survive byte-for-byte | ✓ Good — CSP/CSRF intact (Phase 75 E2E) |
| v3.0: AI-only translation via a re-runnable pipeline with glossary + do-not-translate | Owner chose AI-only; prices/brand/vehicle-class/proper-nouns must never be translated | ⚠️ Revisit — works, but blocked when API credit runs out |
| v3.0: long-form content → per-locale content files, UI strings → message catalogs | Abstract prose does not belong in JSON catalogs; keeps SEO bodies maintainable | ✓ Good |
| v3.0: first-visit language suggestion lives inside the cookie consent modal, not a separate banner | One prompt instead of two; consent text readable in visitor's language; standalone banner never rendered in prod (next-intl sets NEXT_LOCALE on every response) and clashed with /book price bar | ✓ Good (Phase 74 UAT) |
| v3.0: middleware matcher skips static-file extensions only outside api/admin/driver/auth/account | txt/xml had to be excluded (robots/sitemap/llms 404'd since Phase 68) but a blanket suffix exclusion let crafted admin API paths skip CSRF | ✓ Good (Phase 74, 8821d8b8) |
| v3.0: close with accepted override for RU/AR signed-in booking path (no test account) | Guest path proven on 7/7 locales; signed-in variant shares the same locale logic | — Pending (Backlog 999.5) |
| v4.0: Chatwoot as helpdesk (self-hosted) | Only OSS tool that unifies WhatsApp Cloud API, IMAP email, website widget and Telegram/IG/FB in one inbox; reports, assignment, Dashboard Apps, API/webhooks | ✓ Good — email, widget, Telegram live; Meta channels parked |
| v4.0: EspoCRM as CRM (over Twenty / custom admin CRM) | Mature, light (PHP+MySQL), stable REST API + webhooks, custom entities without code, strong free roles/ACL; paid Advanced Pack unnecessary because automations live in our code | ✓ Good — shipped v4.0 |
| v4.0: integration logic in repo (Next.js + Supabase outbox + QStash), no n8n | Tested, versioned, idempotent, retried; nothing lost if VPS is down | ✓ Good — outage test passed; QStash had to be configured at go-live |
| v4.0: Supabase remains source of truth for bookings/customers | CRM and Chatwoot are downstream views; no booking writes originate from them | ✓ Good — enforced by import-closure guard tests |
| v4.0: separate mailboxes — service mail in Chatwoot, sales mail in EspoCRM; never one mailbox in both | Avoids duplicate messages, double replies and broken reply-time stats; Chatwoot conversation summaries still reach CRM history via sync | ✓ Good |
| v4.0: Chatwoot/EspoCRM configuration as code with idempotent owner-run sync scripts | Reviewable, reproducible after restore; second run is a no-op | ✓ Good |
| v4.0: close without Meta channels (WhatsApp 78, IG/FB 79 parked by owner) | Owner deferred Meta onboarding (new SIM, Meta app, verification); business verification will use chelautotrans s.r.o. | — Pending (Backlog 999.9 / 999.12) |
| v4.0 (Phase 85): stats computed in Supabase SQL (STABLE SECURITY DEFINER RPCs), chat channel stored at intake and backfilled once | Stats page never depends on the VPS; one source of truth for revenue numbers | ✓ Good (Phase 85) |
| v4.0 (Phase 85): fix WR-01 so funnel + direct reconcile to period total; leave WR-02/WR-03 open | Revenue columns must add up for the owner; WR-02 has 0 live rows, WR-03 affects 2 rows | ✓ Good (migration 083) |
| v3.0: accept tech debt at close, defer to backlog until API credits return | Translation-dependent fixes need the AI pipeline | — Pending |
| v5.0: saved card + scheduled hold (default 72 h) + capture on completion, not charge at booking | Free cancellation costs no Stripe fee; mandate + saved card are the real guarantee, the hold is a convenience | ✓ Good — live for all clients |
| v5.0: one status writer (`advance_booking_status` CAS) for admin, driver, no-show, cancel | Removes racing writers; reverses v2.2 "trip-progress never mutates status" | ✓ Good — gate test blocks new direct writers |
| v5.0: payments go public without counsel review (owner risk acceptance 2026-11-06, D-16) | Speed to market; wording accepted by owner | — Pending counsel review |
| v5.0: quote trips cancel free and never open a no-show fee | Quotes are negotiated; fee rules apply to site bookings | ✓ Good (PR #157) |
| v5.0: close with tech debt (audit tech_debt, override closeout) | No blockers; deferred items are human/live checks | — Pending |
| 2026-12: Vercel functions in dub1 | iad1 → eu-west-1 added ~330 ms per Supabase query | ✓ Good — admin fast again |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-12-25 at the start of the v7.0 milestone*
