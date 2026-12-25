# Milestones

## v6.0 GNet Farm In Certification (Closed: 2026-12-25, override close)

**Phases:** 95-102 (8 phases, 176 plans, 290 tasks). **Closeout type:** override_closeout, by the owner's decision of 2026-12-25 ("закрой милистоун с незакрытыми фазами").

**Delivered and live:**

- Phase 95: a partner reservation is accepted exactly once, answered inside the limit, kept at the pickup's local time and tied to the right vehicle class and partner account.
- Phase 96: every passenger, structured addresses, ordered stops, the booked duration and each partner note in its own field, for the office and, gated, for the driver.
- Phase 97: every dispatch step reaches GNet once and in order through a per-code delivery ledger with retries, decline and manual re-send.
- Phase 98: the fleet directory, the chauffeur and vehicle on ASSIGNED, and CLOSE with charge lines that add up, correctable for 30 days.
- Phase 99: a partner UPDATE applied to every field and a CANCEL answered honestly, with driver and office notices.
- Phase 100: test senders and test drivers, the exchange log, the GNet evidence section and the test purge tooling.
- Phase 101: the driver's position to GNet from EN_ROUTE until PASSENGER_ON_BOARD, switched on in production on 2026-12-25.
- Phase 102 (partly): the written run procedure brought in line with the live robot; the Integration Robot run by the assistant in the owner's browser. Report `33708f09-adbb-4a03-83e3-188769a34d6c`: blocking 97 pass, 0 fail, 11 awaiting GNet's reviewer, 14 not run (they need GNet's second test sender); proof attached to 14 checks.

**Migrations live:** 104 to 123.

### Known Gaps

- **Phase 102 is not finished (7 of 13 plans).** Open: the e-mail to GNet, FI-17 (needs a scenario run with a phone sharing its position), the second test sender (FI-8, FI-33), the "newly connected partner" scenario, the pilot trip with a real partner (LV-1), GNet's sign-off and the purge of the test bookings. Parked in Backlog 999.16.
- **Requirements not checked off (7 of 27):** STAT-08, CHG-01, CHG-02, CHG-03, CERT-01, CERT-02, CERT-03. The code for all seven is live; what is missing is the human checks of Phases 99-101 and, for CERT-03, GNet's sign-off.
- **Human checks never run:** 99-UAT (13 scenarios), 100-UAT (8 scenarios), and the `human_needed` verifications of Phases 99, 100 and 101.

Known verification overrides: 10 newly acknowledged, 14 carried forward.

**Archive:** `milestones/v6.0-ROADMAP.md`, `milestones/v6.0-REQUIREMENTS.md`, `milestones/v6.0-phases/`.

---

## v5.0 Payments, Quotes & Day Trips (Shipped: 2026-12-03)

**Phases completed:** 86–94 (9 phases), 185 plans
**Timeline:** 2026-11-02 → 2026-12-03 (31 days), ~1,320 commits, 1,873 files changed (+249k / −9.6k, excluding `.planning/`)
**Audit:** tech_debt — 65/65 requirements, 9/9 phases, 8/8 integration seams, 7/7 E2E flows (see milestones/v5.0-MILESTONE-AUDIT.md); W1–W3 fixed in PR #157, W4 (GNet tour mapping) out of scope
**Closeout type:** override_closeout

**Key accomplishments:**
- Admin shell: collapsible sidebar, light/dark theme, flash-free first paint (Phase 86).
- One status service (`advance_booking_status` compare-and-set) for admin, driver steps, no-show and cancel; mobile driver step flow with slide-to-confirm, live map and no-show request (Phase 87).
- Card on file with scheduled off-session holds, capture on completion, recovery links and a payment panel in admin, all idempotent (Phase 88).
- Cancellation policy, cash guarantee and no-show fees, live for all clients (Phase 89).
- Dispatch board and calendar views with drag-to-reassign (Phase 90).
- Multi-stop transfers, airport meet-and-greet pickup and waiting-time charges (Phase 91).
- Quotes: operator-built offers with deposit / no-deposit / TBC payment, converted into bookings through the hold engine (Phase 92).
- Day trips & custom tours: tour booking, custom-tour inquiry → quote, tour data in dispatch, emails and calendar (Phase 93).
- Driver cabinet PWA: email-code login, offers, rides, push notifications, trip screen (Phase 94).

### Known Gaps / Deferred

- Phase 89 live checks D2–D13 (status human_needed), deferred by owner.
- Human items in Phases 90–92 (manual UI checks, live Stripe decline/3DS paths, quote UAT in 4 locales, counsel/accountant review).
- Chatwoot ops note for custom tours waits for `CHATWOOT_OPS_CONVERSATION_ID`; GNet push has no tour mapping.
- Open canary/test bookings, the leaked Supabase "default" secret key to retire, stale worktrees.

Known verification overrides: 2 newly acknowledged, 12 carried forward from a prior close (see STATE.md Deferred Items). Phases 86–92 and 94 report "stale" verification (code changed after the verifier digest); each passed verification when it completed.

---

## v4.0 Helpdesk + CRM (Shipped: 2026-11-02)

**Phases completed:** 76, 77, 80–85 (8 of 10); Phase 78 partial (10/17 plans), Phase 79 not started
**Plans:** 110 executed (incl. 10 from Phase 78) · **Commits:** 803 · **Timeline:** 2026-09-27 → 2026-11-02 (36 days)
**Changes:** 1,355 files, +163,632 / −4,637 lines (excluding `.planning/`)
**Closeout type:** override_closeout

**Key accomplishments:**
- Hostinger VPS runs Chatwoot and EspoCRM in pinned Docker stacks behind Caddy TLS, with nightly encrypted restic backups to B2, a proven restore drill on a throwaway host, VPS-independent alerting, and a real production outage test showing site, booking and Stripe unaffected (Phase 76).
- One Chatwoot inbox for info@/bookings@ email, a click-to-load site widget (7 locales, RTL, HMAC identity, no CSP/CWV regression) and the @PrestigoChauffeurBot Telegram bot; canned responses in 7 locales, labels, teams and 108 automation rules as code via an idempotent `sync.mjs` (Phase 77).
- EspoCRM with Accounts/Contacts, a B2B Opportunity pipeline, read-only booking history (all 56 historical bookings backfilled), sales mailbox and operator ACL runbook, all as code (Phase 80).
- Every lead and site booking stored in Supabase and mirrored into EspoCRM through a Supabase outbox + QStash, with cross-system de-dup, backfill, `/admin/outbox` health/retry and single-request GDPR erasure across all three systems (Phases 81–82).
- HMAC-verified Chatwoot/EspoCRM webhooks turn conversations into Contacts/Leads and history Notes, structurally barred from booking tables and protected against echo loops (Phase 83).
- Read-only Chatwoot Dashboard App with the customer's bookings, and `/admin/stats` with conversion by source/channel, repeat customers and B2B revenue per Account (Phases 84–85).

### Known Gaps

- WA-01..04 — WhatsApp Cloud API on a dedicated business number, templates, runbook, site number switch: Phase 78 parked at 78-11 Task 2 by owner (Backlog 999.9). Code, templates and runbook are in the repo; the site keeps the personal number.
- SOC-01/02 — Instagram DMs and Facebook Page messages in Chatwoot: Phase 79 not started, parked by owner 2026-11-02 (Backlog 999.12).

Known verification overrides: 0 newly acknowledged, 12 carried forward from a prior close (see STATE.md Deferred Items). Verification for Phases 76 and 80–83 reports "stale" (code changed after the verifier digest); each phase passed verification and UAT when it completed. No `/gsd-audit-milestone` run for v4.0 (owner chose to close with overrides).

---
## v3.0 Site Internationalization (i18n) (Shipped: 2026-09-27)

**Phases completed:** 8 phases (68–75), 85 plans, 176 tasks
**Timeline:** 2026-09-03 → 2026-09-27 (25 days), 569 commits, 841 files changed (+133k / −18k, excluding .planning/)
**Audit:** tech_debt — 20/20 requirements, 8/8 phases, 18/18 integration chains (see milestones/v3.0-MILESTONE-AUDIT.md)
**Closeout type:** override_closeout
**Known verification overrides:** 4 newly acknowledged, 8 carried forward from a prior close (see STATE.md Deferred Items); VER-01 RU/AR signed-in path accepted by owner 2026-09-27

**Key accomplishments:**

- next-intl `app/[locale]/` routing with EN at root (every existing EN URL byte-identical), composed non-destructively into the CSP-nonce / Supabase / CSRF middleware chain; admin/api/auth/driver stay non-localized.
- Full string + content externalization: UI chrome, booking wizard, account/auth, 30 route pages, 8 service pages, home/about/faq/contact/corporate/legal, and blog under `content/blog/<locale>/`.
- Re-runnable AI translation pipeline (`scripts/i18n-translate.mjs`) with locked glossary, DNT list, hash manifest, fail-closed DNT/ICU verifier, MDX branch and QA report; complete ru/es/fr/ar/hi/zh translations.
- Arabic RTL via logical properties + `interpolateBidi`/`<bdi>` price isolation; Noto Arabic/Devanagari/SC loaded only for their locales.
- SEO wiring: hreflang (6 + x-default) from one `getAlternates()` shared by pages and sitemap, localized metadata/OG/twitter, JSON-LD `inLanguage`, language switcher with `NEXT_LOCALE`, no-cloaking locale suggestion.
- Production E2E proof across 7 locales: guest booking to localized Stripe incl. /ar RTL, 0 EN leaks (6×26 pages), share-meta 0 findings, 404 33/33, GA4/Meta `site_locale`, no CSP regression.

**Deferred to backlog (until Anthropic API credits are topped up):** see ROADMAP.md `## Backlog` (999.1–999.8).

---

## v2.2 Dispatch & Driver Trip Portal (Shipped: 2026-09-02)

**Phases completed:** 3 phases, 8 plans, 23 tasks

**Key accomplishments:**

- Server-only Europe/Prague "today" helper plus two live-applied migrations — pricing_globals dispatch-horizon columns and an admin_search_bookings adaptive-sort RPC signature, with a live-only PUBLIC-grant leak caught and revoked at apply time.
- GET /api/admin/bookings gains a horizon-resolution layer (future/past/all/last_n_days -> p_start_date/p_end_date/p_sort) with D-07 manual-date precedence, wired end-to-end through a typed admin_search_bookings RPC call and BookingsTable's default 'future' fetch.
- Extended /api/admin/settings to persist dispatch_default_horizon + dispatch_horizon_days on pricing_globals, and added a Dispatch Default widget (Future only / Last N days / All) to the admin Settings page reusing the NotificationToggles optimistic-PATCH pattern.
- Added the Future/Past/All segmented control to BookingsTable (two state slots: persisted default via props + ephemeral in-session override), horizon-aware empty/error/precedence states, wired bookings/page.tsx to read the persisted default from /api/admin/settings, and locked the D-05 KPI-decoupling guard-rail with a dedicated test.
- Additive `trip_token` column + live-checked `isTripLinkValid` predicate + a noindex `/driver/trip/[token]` server-component trip sheet, with one uniform neutral placeholder for every invalid state
- Permanent trip link delivered to both humans who need it — a VIEW TRIP SHEET email CTA for the driver and a Copy Trip Link control for the dispatcher — with trip_token routed through the assign insert (email-only) and the assignment GET (admin-only), while the existing accept/decline flow stays byte-for-byte unchanged
- Token-gated driver trip-progress write endpoint (5-value self-report, structurally isolated from bookings.status/GNet) with a trip-sheet island and an admin-visible read-side badge.
- Optional driver note textarea on the trip sheet (independent submit path against the existing token-gated route) plus admin-visible note text and last-updated timestamp beside the trip-progress badge — no route, migration, or schema change.

---

## v2.1 Admin Booking Management & Payment Recovery (Shipped: 2026-08-26)

**Phases completed:** 3 phases, 13 plans, 28 tasks

**Key accomplishments:**

- Proved the whole Phase-62 architecture end-to-end on the thinnest path: a booking row is now written as `unpaid` at PaymentIntent creation and reconciled to `confirmed` by the Stripe webhook (one-way path).
- Client-generated `attempt_id` now dedups every checkout retry to one unpaid row per (attempt, leg), and round-trip attempts capture and reconcile both legs atomically — the operator's unpaid follow-up queue stays clean for both one-way and round-trip checkouts.
- Unpaid bookings now get a distinct amber "Unpaid" badge and row tint in the admin list, a dedicated "Unpaid" filter chip independent of trip-type, and a double-gated unpaid→confirmed/unpaid→cancelled transition — turning the captured unpaid rows from 62-01/62-02 into a usable revenue-recovery queue.
- Closed the live-schema gap: migrations 053 + 054 are applied to the production `rideprestigo` project, so the live DB now matches the phase-62 code (unpaid status, attempt_id capture key, and the admin status filter).
- booking_edit_audit_log table (migration 055) applied to live Supabase, plus a branded changed-fields-only diff email (sendBookingChangedEmail/buildChangeEmailHtml) that reuses the existing status-email shell chrome.
- Cheap-field trip-edit PATCH branch (pickup date/time, contact fields, flight number) with per-field audit trail and a notify_client && booking_changed AND-gate, plus a new admin-guarded GET audit-log history route — the backend spine end-to-end from Plan 01's migration and email builder through to a readable change history.
- Server-authoritative price recompute (never trusting client amount_czk), tolerance-gated 422, explicit-override acceptance, and per-field audit trail for vehicle_class/route/distance_km changes — faithfully ported from the existing POST-handler recompute+override block into the PATCH trip-edit branch, with leg isolation, notification idempotency, and integer-CZK precision pinned by tests.
- Lazy-per-row-fetch `BookingChangeHistory` component (mirrors `FlightStatusBlock`'s fetch pattern) rendering the Plan 02 audit-log route's rows grouped by shared `changed_at`, newest-first, covering every UI-SPEC state (empty/loading/error+retry/populated) with inline-style-only navy/gold styling.
- Inline trip-edit mode in BookingsTable.tsx's expandable row — per-field save controls for date/time, name, email, phone, and flight number, plus a vehicle-class/route price-review step (AddressInput + /api/calculate-price + old->new diff + override + notify toggle + 422 handling) and BookingChangeHistory mounted in both mobile and desktop views.
- Stripe Payment Link generation with server-authoritative amount, persisted URL, branded payment-request email, and a `checkout.session.completed` webhook branch that reconciles the same `unpaid` booking row to `confirmed` with no duplicate insert.
- D-05 attach-later `[id]/payment-link` route (generate + resend, status set directly) plus round-trip payment-link support: shared-`payment_intent_id` sibling detection with combined-amount email framing, and a webhook branch that reconciles both legs of a round-trip pair with one combined confirmation.
- Wired the Plan 01/02 payment-link backend onto the operator UI: `ManualBookingForm.tsx` gained a "Collect payment via link" toggle with a no-link status choice and a post-create result panel (copy/resend/EUR), and `BookingsTable.tsx` gained a row-level "Generate Payment Link" action + the same result panel for existing unpaid/pending bookings — all in the established navy/gold inline-style admin idiom, no shadcn.

**Milestone audit:** passed — 19/19 requirements satisfied, cross-phase integration sound, all E2E flows complete (see milestones/v2.1-MILESTONE-AUDIT.md).

**Known verification overrides:** 8 newly acknowledged, 0 carried forward from a prior close (see STATE.md Deferred Items). Closeout type: override_closeout. Notable non-blocking tech debt: CR-02 Stripe Payment Link deactivation follow-up, 12 pre-existing failing test files (baseline, not v2.1 regressions), Nyquist validation not run on 62/63/64.

---

## v2.0 Blacklane-style Booking + Customer Accounts (Shipped: 2026-06-18)

**Phases completed:** 8 phases, 22 plans, 24 tasks

**Key accomplishments:**

- @next/mdx pipeline installed with createMDX()-wrapped next.config.ts, minimal mdx-components.tsx, and first real MDX article in content/blog/.
- BlogPost type + getAllPosts() aggregator merging MDX frontmatter and JSX_POSTS registry, plus minimal MDX render route proving @next/mdx pipeline end-to-end.
- Three RED test stubs for BlogCard rendering, BlogPosting JSON-LD schema, and sitemap /blog entries — gating Plans 02 and 03 via TDD contract.
- /blog listing page with 3-column card grid, full SEO metadata, and accessible BlogCard component wired to getAllPosts() newest-first.
- MDX article page with BlogPosting JSON-LD, Prestigo prose styling, full SEO metadata, and sitemap registration — two RED test suites turned GREEN.
- Three legacy JSX articles moved from app/guides/ and app/compare/ to app/blog/ via atomic git mv (history preserved for lastModFor()), all 30 URL occurrences rewritten via const CANONICAL_PATH, and sitemap test inverted to RED as TDD prerequisite for Plan 03.
- Task 1 commit
- Removed 5 legacy `/compare/*` and `/guides/*` sitemap entries; added 3 explicit `/blog/<slug>` entries for migrated JSX articles so sitemap.xml matches the new canonical paths.
- Deleted app/guides/page.tsx and app/compare/page.tsx — eliminating contradictory canonical signals; verified JSX_POSTS registry complete for all 3 migrated articles (MIG-06 pre-completed in phase 54)
- customer_profiles table with RLS isolation + nullable bookings.user_id FK + Wave-0 failing test scaffold for AUTH-01..07 + ACCT-04.
- Customer auth surface: middleware gating + email/OAuth server actions + /auth/callback with profile upsert + /login UI per UI-SPEC + gated /account with sign-out — Wave-0 tests turned GREEN.
- Migrations 044 + 045 applied to the live Supabase database after an RLS pre-check; live schema verified, types regenerated, full automated gate green, and the manual OAuth/email round-trips approved by the user.
- bf0ee43
- Migrations 047 (customer_profiles profile + corporate fields) and 048 (saved_passengers with own-row RLS, partial unique is_default index, and updated_at trigger) applied to live Supabase DB; TypeScript types regenerated
- Client-side `onAuthStateChange` subscription in Nav renders guest "Sign in" button (desktop + mobile) and signed-in account dropdown (My trips / Profile / Sign out) without any server-side auth call — marketing pages remain statically rendered (D-09).
- Force-dynamic auth-gated /account overview (heading, email, two nav cards) and /account/trips empty-state shell ("No trips yet" + Book a transfer CTA) with zero DB query per D-01.
- Full profile-editing surface — server actions (updateProfile/addPassenger/updatePassenger/deletePassenger) with IDOR guard, ProfileForm client component (contact/corporate/passenger editor), and force-dynamic server component loading customer_profiles + saved_passengers via Promise.all.
- Wikimedia Commons photos committed as placeholder vehicle images (12 JPEGs in /public/vehicles/) with VEHICLE_CONFIG repointed from legacy e-class-photo.png paths to new exterior JPGs — unblocking VehicleCard and VehicleSlideshow components.
- tests/EntryBar.test.tsx
- Unified EntryBar (15-min AM/PM combobox, conditional flight field, hideMultiDay tabs) replaces Step1TripType + Step2DateTime; BookingWizard renumbered from 6 to 5 steps with begin_checkout relocated and all booking tests green.
- Animated Google Maps route with copper dot + time labels (BOOK-04) and sticky desktop booking panel with relocated begin_checkout/InitiateCheckout analytics (TRACK-02).
- Blacklane two-column vehicle step: VehicleSlideshow auto-play, VehicleCard 3/2 photo + What's included (D-16), Step3Vehicle with StickyBookingPanel right panel

---

## ✅ v1.0 — SEO Blog (shipped 2026-05-15)

Scalable MDX-powered blog at `/blog` to capture organic search traffic, with 3 legacy articles migrated into one canonical hub.

- Phase 54: MDX Infrastructure (`@next/mdx` pipeline, `lib/blog.ts` aggregator, `content/blog/`)
- Phase 55: Blog UI — `/blog` listing card grid + `/blog/[slug]` MDX article renderer with full SEO
- Phase 56: Article migration + SEO wiring — 3 JSX articles `git mv`'d to `/blog/*`, 5 permanent 301s, sitemap reconciled

## 🚧 v2.0 — Blacklane-style Booking + Customer Accounts (in progress, started 2026-06-10)

Rebuild the booking experience Blacklane-style (visual + behavioural), add customer authentication (email + Google + Apple) and accounts (personal/corporate), preserve all analytics, keep guest checkout always available.

- Phase 57: Customer Auth Foundation
- Phase 58: Sign-in UI + Account Dashboard
- Phase 59: Booking Flow Redesign (Blacklane)
- Phase 60: Auth-in-Checkout + Guest Path
- Phase 61: Analytics Preservation & E2E Verify
