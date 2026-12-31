---
gsd_state_version: "1.0"
milestone: v7.0
milestone_name: Mobile App (App Store + Google Play)
current_phase: 103
current_phase_name: READY TO EXECUTE
status: planning
stopped_at: v7.0 roadmap created, awaiting owner approval
last_updated: "2026-12-28T12:34:13.688Z"
last_activity: 2026-12-28
last_activity_desc: v7.0 roadmap approved by the owner (47/47 requirements mapped; no trip-screen map in release 1)
state_head: 647e4c2357af8b81da9c85f51b45046a21d4b52e
progress:
  total_phases: 6
  completed_phases: 0
  total_plans: 13
  completed_plans: 0
  percent: 0
---

# Project State

## Project Reference

See: .planning/PROJECT.md (updated 2026-12-25)

**Core value:** Every page must convert a visitor into a confirmed booking or qualified lead without friction
**Current focus:** v7.0 Mobile App, Phase 103 (roadmap created 2026-12-26, awaiting owner approval; v6.0 closed 2026-12-25 by owner override, Phase 102 parked in Backlog 999.16)

## Current Position

Phase: 103 — READY TO EXECUTE
Plan: —
Status: Ready to plan (roadmap awaits owner approval)
Last activity: 2026-12-28 — v7.0 roadmap approved by the owner (47/47 requirements mapped; no trip-screen map in release 1)

Progress: [░░░░░░░░░░] 0%

## Accumulated Context

### Decisions

Decisions are logged in PROJECT.md Key Decisions table.
Recent decisions affecting current work:

- v7.0 roadmap: 6 phases from 47 v1 requirements (FND/API/APP/PUSH/REL/BG), continuing from 102: 103 accounts and app foundation -> 104 driver API -> 105 app core -> 106 alerts -> 107 beta, review and release 1 -> 107.1 release 2 (position with the phone locked, offline step queue). The draft's Phase 106 was split so release 2 work cannot delay the first approval; 107.1 is a decimal number so that 108 stays the first v8.0 phase. Phases 104 and 106 are security-relevant (`security:` prefix). Next migration 126.
- v7.0 owner decisions: driver app only; position while the trip screen is open is in release 1; iPhone install from a link (unlisted); the time a step reaches the server counts, the tap time is evidence; the web cabinet stays as the fallback and the May 2027 event never depends on store approval.
- v6.0 roadmap: 8 phases (95-102) derived from 27 v1 requirements across 6 categories (RECV/NOTE/MAP/STAT/CHG/CERT), continuing numbering from 94. "Done" is the GNet Integration Robot report, so every phase names the robot checks it closes and the last phase (102) is the robot re-run, the second test sender (FI-8), the pilot trip (LV-1) and GNet's sign-off (CERT-03). Order: 95 intake plus the whole database change set (migrations 104+: passengers, structured addresses and stops, per-field notes, vehicles directory, partner accounts, vehicle-type mapping, test flag, exchange log, pickup timezone) -> 96 reservation content -> 97 status delivery -> 98 chauffeur, vehicle and closing charges -> 99 partner UPDATE/CANCEL -> 100 certification tooling and evidence (needs the fields from 96-99) -> 101 GPS (STAT-08, the only warning-graded item, cuttable) -> 102 run and sign-off. Judgement calls: MAP-01/02 sit in Phase 95 because they decide how a NEW is interpreted, and MAP-02 is built there while FI-8 is graded only in Phase 102 once GNet opens the second test sender; STAT-03 sits in 97 (the price already travels with CONFIRMED since migration 103); CERT-01/02 wait for 99 because the evidence view shows the UPDATE and cancel results (FI-20, FI-23); RECV-07 and NOTE-01/02 ride with 96. Phases 95, 99, 100 and 101 are security-relevant (`security:` prefix). Next migration 104.
- v5.0 roadmap: 8 phases (86-93) derived from 52 v1 requirements across 12 categories (PAYF/HOLD/CASH/CANC/EXTRA/MAIL/DRV/ADM/DISP/STOP/QUOTE/TRIP), continuing numbering from 85. The payment scope is split in two on the lifecycle boundary: Phase 88 = card-on-file engine (save card, scheduled hold, capture + fallback, failure recovery, admin panel, webhook routing, owner canary behind the PAYF-05 flag); Phase 89 = policy-driven cancellation, cash guarantee, operator-confirmed no-show, counsel-reviewed wording and the public go-live. Order 86 -> 87 -> 88 -> 89 -> 90 -> 91 -> 92 -> 93: admin shell first (stops hex-colour debt and merge conflicts), status service + driver sync before any money moves (capture needs one trusted status writer), dispatch views after payment badges exist and BookingDetailPanel is extracted, stops before quotes (stop semantics), quotes before day trips (custom tour -> quote). Judgement calls: DRV-03 stays in 87 (capture itself verified in 88 under HOLD-04); MAIL-01 owned by 88 (later phases add templates through the same mechanism); EXTRA-01 sits with 91 (waiting rates and free-wait rules are defined there). Hold lead time is configurable (default 72 h), never ~5 days (Visa 4 d 18 h merchant-initiated limit). Phases 87, 88, 89, 91, 92 are security-relevant (`security:` prefix). Next migration 084.
- v4.0 roadmap: 10 phases derived from 45 v1 requirements across 12 categories (INFRA/INBOX/WA/SOC/CRM/LEAD/SYNC/HOOK/PANEL/OPS/STAT/GDPR), continuing phase numbering from 75 -> starting at 76. OPS-01/02 folded into Phase 77 (Chatwoot core channels - canned responses/automation are native Chatwoot features, not WhatsApp-specific). GDPR-01/02 folded into Phase 82 (Sync Foundation - erasure needs the outbox, and the privacy-policy update documents the same systems). Execution order: 76 -> (77 || 80) -> 78 -> 79; 80 -> 81 -> 82 (needs 77+80+81) -> 83 -> 84; 85 (Statistics) depends on 80/81/82's data existing. WhatsApp (78) and IG/FB (79) isolated as their own phases per research risk-sequencing (Meta verification lead time, blast-radius reduction); Dashboard App (84) sequenced last among integration phases pending CVE-2025-12245 confirmation. Outbox core built in Phase 81 (leads + site bookings as leads, LEAD-06), extended by Phase 82. Phases 82/83/84 flagged security-relevant for `security:` commit prefix per CLAUDE.md.
- v3.0 (Phase 73): ar/hi/zh non-Latin + RTL infra shipped. Noto Sans Arabic/Devanagari/SC delivered per-locale via a single `localeFontClassName` ternary in SiteChrome (zero Noto bytes on en/ru/es/fr, no cross-family leak). Physical-direction Tailwind → logical properties; Arabic `dir="rtl"` with `.wordmark { direction: ltr }` to keep the PRESTIGO wordmark un-reversed. DNT price/phone/time tokens bidi-isolated via `interpolateBidi()`/`<bdi>` at the render site on all 30 route pages; FAQPage JSON-LD `acceptedAnswer.text` kept a plain `f.a` string (never a ReactNode) — guarded by strengthened CR-02 backstop. FONT-01 glyph-tofu independently browser-verified (0 tofu) 2026-09-20; security 16/16 threats closed.
- v3.0: ~~7 static pages render EN on every locale (WINDOWS #7)~~ — FIXED in Phase 74 (74-04, params-forwarded locale).
- v2.2 roadmap: 3 phases derived from DISP-* and DTRIP-* — Phase 65 (DISP-01..04, dispatch list defaults) is independent of the driver portal. Phase 66 (DTRIP-01,02,07,08 — permanent link + trip sheet) is the foundation the status-marking work builds on; Phase 67 (DTRIP-03,04,05,06 — status marking, note, admin visibility) depends on Phase 66's token/trip-sheet infrastructure. Execution order: (65 ∥ 66) → 67.
- v2.2 roadmap: DTRIP-04's constraint (trip-progress is a separate field, never mutates `booking.status`, no GNet push) is carried as an explicit success criterion in Phase 67, not left implicit — matches REQUIREMENTS.md Out of Scope guardrail.
- v2.1 roadmap: ABND (abandoned/unpaid capture) is the foundation phase (62) — persists a booking row at the payment step and reconciles it in place on payment success (no duplicate insert). AEDIT (63) and ANEW (64) both depend on Phase 62's shared admin bookings surface / status vocabulary; ANEW-04 additionally reuses the reconcile-in-place webhook pattern for payment-link payments.
- v2.1 (user decision): ABND captures the booking as soon as the client reaches the payment step (before payment completes) — not just on abandonment detection — then reconciles the same row to paid on `payment_intent.succeeded`. No separate "abandonment" event/timeout needed for v2.1 (that's FOLLOW-01, deferred to v2).
- v2.1 (user decision): AEDIT-05 client notification is operator-controlled via an explicit "notify client" toggle at save time — not automatic on every edit.
- v2.1 phase order: 62 (ABND foundation) → 63 (AEDIT) → 64 (ANEW). 63 and 64 are independent of each other, both depend only on 62.
- v2.0 (57-01): TEXT + CHECK used for customer_profiles.account_type (not Postgres ENUM) — stays alterable, matches existing bookings status/source pattern.
- v2.0 (57-01): No DELETE RLS policy on customer_profiles — row removal via ON DELETE CASCADE from auth.users only.
- v2.0 (57-01): Migration 045 adds no RLS to bookings — deferred to Phase 60 (auth-in-checkout).
- v2.0: Customer auth reuses Supabase Auth (GoTrue) — same stack as admin; add Google + Apple OAuth. No new auth library.
- v2.0: Bookings stay anonymous-capable; add nullable `user_id` FK so guest checkout never breaks.
- v2.0: Existing booking wizard is already structurally Blacklane-like (6 steps) — redesign is visual + behavioural, preserve store (`lib/booking-store.ts`) and pricing APIs.
- v2.0: Dense analytics wiring (GA4 + Meta Pixel/CAPI + server GA4 in Stripe webhook + sessionStorage price snapshot) must survive the rebuild — TRACK-* requirements are guardrails.
- v2.0 roadmap: Phase 59 (booking redesign) is independent of 57/58 and can run in parallel with auth UI; Phase 61 is a dedicated end-to-end analytics verification gate.
- v2.0 (57-02): safeReturnTo() open-redirect guard: relative-only, rejects absolute URLs and // — used in both app/login/actions.ts and app/auth/callback/route.ts.
- v2.0 (57-02): NextResponse.redirect in callback uses explicit { status: 302 } — Next.js defaults to 307 which breaks OAuth/email confirmation redirects.
- v2.0 (57-02): signUpWithPassword upserts customer_profiles whenever data.user exists (not conditional on session) — idempotent via ignoreDuplicates in callback.
- [Phase ?]: Wave-0 TDD: NAV-02 test uses role=button+name=/account/i to distinguish account trigger from burger button
- [Phase ?]: Wave-0 TDD: deletePassenger/updatePassenger ownership tested via dual eq() call tracking with separate mockEqDelete/mockEqUpdate instances
- [Phase ?]: v2.0 (58-02): saved_passengers includes DELETE RLS policy (deliberate contrast with customer_profiles) + partial unique index WHERE is_default=true for DB-enforced single-default
- [Phase ?]: v2.0 (58-04): D-01 enforced — /account/trips makes no bookings query; trip history deferred to Phase 60
- [Phase ?]: v2.0 (58-05): Server actions in separate app/account/actions.ts — account mutations isolated from login actions
- [Phase ?]: v2.0 (59-03): EntryBar return expander conditionally mounts DOM children (not just CSS hide) to avoid duplicate label text
- [Phase ?]: v2.0 (59-03): begin_checkout relocated from BookingWizard to StickyBookingPanel (plan 59-04) per Pitfall 5
- [Phase 62]: 62-02: SELECT-then-INSERT-or-UPDATE attempt-keyed capture (not ON CONFLICT) — matches single-tab/sequential checkout traffic and Supabase-js onConflict cannot target the partial unique index's WHERE predicate
- [Phase 62]: 62-02: buildBookingRows widened with bookingType param (default 'confirmed') so round-trip capture reuses the same builder for unpaid rows without touching the existing confirmed-insert call site
- [Phase 62]: 62-03: statusFilter is a separate chip dimension from tripType (own state, own query param); GET status filter whitelisted against KNOWN_STATUSES before threading as p_status
- [Phase 62]: 62-03: unpaid double-gated in both VALID_TRANSITIONS maps (route.ts server + lib/booking-transitions.ts UI source), unpaid: [confirmed, cancelled] only, never manually into unpaid
- [Phase 63]: Phase 63 Plan 01: approved researched-shape as-is for booking_edit_audit_log (8 columns, text old/new_value, ON DELETE CASCADE, no RLS, notification_flags key 'booking_changed')
- [Phase 63]: [Phase 63] 63-02: notification AND-gate (flags select + logEmail) resolved before the booking_edit_audit_log insert, not after, so the audit rows' notified column is set correctly in one insert (diverges from Plan 01's Wave-0 fixture call order)
- [Phase 63]: Audited vehicle_class/origin_address/destination_address/distance_km changes in addition to amount_czk (D-10 compliance, Rule 2)
- [Phase 63]: ADMIN_PRICE_TOLERANCE_CZK hoisted to a single top-level declaration reused by both POST and PATCH
- [Phase 63]: [Phase 63] 63-04: BookingChangeHistory groups audit rows by raw changed_at string equality (not a derived bucket); operator shown as raw operator_id UUID (no name/email join exists yet)
- [Phase 63]: 63-05: Notify-toggle scoped to price-review step only (not cheap-field saves) per UI-SPEC E4 classification
- [Phase 63]: 63-05: Both plan tasks committed as one commit (price-review step is a nested sub-panel of the same TripEditPanel component Task 1 introduces)
- [Phase 64]: 64-01: collect_payment drives a single status branch — true => unpaid (Phase 62 recovery queue), false/absent => operator's explicit status choice, default confirmed (D-02, was universal 'pending' pre-Phase-64)
- [Phase 64]: 64-01: checkout.session.completed reconciliation keys on session.metadata.bookingId, never PaymentIntent metadata (Payment Link metadata is not auto-copied to the resulting PaymentIntent)
- [Phase 64]: [Phase 64] 64-02: D-05 attach-later route sets status='unpaid' directly (bypasses VALID_TRANSITIONS); round-trip sibling detection keys on shared payment_intent_id, with return-leg amount_eur NULL fallback to sibling's combined total; webhook reconciles both legs with one combined confirmation
- [Phase 64]: [Phase 64] 64-03: create-flow modal swaps entire body (form -> result panel/error) on success, not layered alongside the form, per UI-SPEC single-focal-point rule; PaymentLinkSection defined once in BookingsTable.tsx and mounted in both desktop/mobile expanded views
- [Phase 65]: 65-01: TEXT+CHECK (not ENUM) for dispatch_default_horizon, matching customer_profiles.account_type precedent
- [Phase 65]: 65-01: p_sort adaptive CASE ORDER BY duplicated identically in both paged CTE and jsonb_agg sites (Pitfall 1) — never dynamic/concatenated SQL (T-65-01)
- [Phase 65]: 65-01: 059's DROP+CREATE produces a new function object receiving a default PUBLIC EXECUTE grant — added explicit REVOKE after every RPC signature-change migration (Rule 2 fix, commit 472e132)
- [Phase 65]: [Phase 65] 65-02: D-07 implemented as researched-corrected (manual startDate/endDate suppress the horizon branch entirely, sort stays created_desc) — diverges from RESEARCH Pattern 2's horizon-overrides-manual snippet per the plan's explicit research_correction
- [Phase 65]: [Phase 65] 65-02: BookingsTable horizon state shipped as a read-only useState (no setter) defaulting to 'future' — the switchable segmented control is deferred to Plan 65-04
- [Phase 65]: 65-03: PATCH .update() built field-by-field from parsed.data (only present keys) so a horizon-only or days-only PATCH never clobbers notification_flags — same discipline extended from the existing handler
- [Phase 65]: 65-03: DispatchDefault widget PATCHes only the single field that changed per interaction (not the full pair) so the non-clobber guarantee is exercised on every real save, not just in tests
- [Phase 65]: [Phase 65] 65-04: persisted default is represented purely by the incoming defaultHorizon/horizonDays props (never re-stored) — ephemeral override useState seeded from them once on mount, so a remount with the same prop re-seeds from the persisted default, not the last-used segment (D-04)
- [Phase 65]: [Phase 65] 65-04: 'last_n_days' displays as its nearest visible peer 'Future' in the segmented control (highlight only) — the real fetch param stays 'last_n_days' until the admin clicks a real segment
- [Phase 65]: [Phase 65] 65-04: D-07 grayed-segment styling reuses the existing inactive-chip style verbatim (isActive forced false for all three segments when a manual Date Range is active) rather than introducing a third visual state
- [Phase 65]: [Phase 65] 65-04: bookings/page.tsx's settings fetch is a third, independent useEffect — structurally decoupled from the two KPI fetches (D-05), not merged into the existing KPI-fetch effect
- [Phase 66]: 66-01: operator selected add-column (D-01) over sibling-table at the Task 2 checkpoint — matches locked D-01
- [Phase 66]: 66-01: TripSheetAssignmentRow/Booking/Driver interfaces cast around the untyped Supabase select-string join (bookings!inner(*) infers as array without a Database generic)
- [Phase 66]: trip_token kept required on Assignment interface; POST-fallback path sets it to '' and hides Copy Trip Link rather than making the field optional (SEC-18 discipline preserved)
- [Phase 66]: VIEW TRIP SHEET CTA placed as its own div below the ACCEPT/DECLINE button row, not inside it, keeping DTRIP-07's unchanged-DOM guarantee literal
- [Phase 68]: 68-01: next-intl@4.14.2 exact pin approved via blocking-human package-legitimacy checkpoint (amannn/next-intl, 5+ yr package, [SUS] too-new signal dispositioned as false positive on latest patch date)
- [Phase 68]: 68-01: useNonceCsp decided from the raw request pathname (not the locale-stripped decisionPathname) so /ru/admin can never acquire a nonce CSP (T-68-04 fix found during Task 2 TDD)
- [Phase 68]: 68-01: shared runCspAndAuthChain helper consolidates the CSP/Supabase branch logic for both non-localized and public middleware branches rather than duplicating the block
- [Phase 68]: [Phase 68] 68-02: stripLocalePrefix moved from middleware.ts to i18n/routing.ts (single-source I18N-04, avoids next/server import in plain unit tests)
- [Phase 68]: [Phase 68] 68-02: ACCEPTED DEVIATION T-68-06 — case-variant locale prefixes (/RU, /Ru) canonicalize via next-intl's own 307 redirect to the lowercase locale rather than hard-404ing; non-bypass and non-reflection invariants hold, human-approved at the Task 3 checkpoint
- [Phase 69]: 69-01: Task 1 convention approved as Option A (PascalCase component namespaces, camelCase semantic sub-keys, JSON arrays for ordered lists, named ICU args, 6 EN-copy stub files) — locked verbatim for reuse across Phases 69-71
- [Phase 69]: 69-01: Nav.tsx NAV_LINKS typed as ReadonlyArray<{href,isNew?}> rather than 'as const' to avoid a discriminated-union TS error when accessing .isNew
- [Phase 69]: [Phase 69] 69-02: Footer services li key uses href+index (not href alone) — 3 of 8 service items share href '/services' — avoids React duplicate-key collision
- [Phase 69]: [Phase 69] 69-02: FeatureStrip icons / HowItWorks step-number+photo-path stay in-code structural arrays zipped by index with translated catalog arrays — matches locked convention: structural config never moves into message JSON
- [Phase 69]: 69-03: HeroBackground's HERO_ALT moved from module scope to a local const inside the component body (useTranslations only callable inside the component); all 3 usage sites (2x getImageProps alt, 1x img alt) unchanged
- [Phase 69]: 69-03: t.rich('priceAnchor', { amount, price: (chunks) => <span>...</span> }) preserves Hero's inline copper price span; plain {amount} ICU arg coerces via String() (no locale number formatting), matching prior template-literal output byte-for-byte
- [Phase 69]: [Phase 69] 69-04: Fleet altTemplate interpolated via per-index t(`vehicles.${i}.altTemplate`, {model}) — next-intl dot-path array resolution, not manual .replace() string surgery
- [Phase 69]: 69-05: Testimonials + TestimonialsCarousel share the Testimonials namespace; nested components (StarBadge, Toggle) call useTranslations directly instead of threading a t prop
- [Phase 70]: [Phase 70] 70-01: Booking.validation seeded with shared 'required to continue' keys (originRequired/destinationRequired/dateRequired/timeRequired/returnDateRequired/returnTimeRequired/returnAfterPickup) reused across later step plans, not duplicated per-field
- [Phase 70]: [Phase 70] 70-01: Rule 1 auto-fix — any pre-existing test mounting an already-externalized component (not just its own test file) needs the renderWithIntl migration too; surfaced on BookingWizard.test.tsx mounting EntryBar
- [Phase 70]: 70-03: TripTypeTabs uses Nav-style array split (t.raw('items') index-paired); ProgressBar aria kept byte-identical 'of 5' to preserve BookingWizard WIZD-07
- [Phase 70]: 70-04: Booking.vehicleClasses is the single source of vehicle-class labels; VEHICLE_CLASS_KEY normalizes the snake_case enum to camelCase catalog keys — downstream plans reuse it, never re-add a local label map
- [Phase 70]: 70-05: Booking.extras is a read-only mirror of lib/extras.ts (email-coupled, untouched); UI reads label/description by key
- [Phase 70]: 70-05: vehicle-class labels in PriceSummary/BookingSummaryBlock/BookingWizard reuse Booking.vehicleClasses via VEHICLE_CLASS_KEY; GA4/Meta analytics identifiers unchanged
- [Phase 70]: 70-07: DayCard interpolated day aria collapses to named-ICU (single dayLabel 'Day {day}' + per-variant t('key',{day}))
- [Phase 70]: 70-07: Step3Auth (in-wizard auth, Auth.inWizard) reuses shared Auth.login + Errors keys via secondary hooks rather than duplicating byte-identical strings
- [Phase 70]: 70-08: account/auth-account surface externalized (getTranslations Server Components + useTranslations clients + Pattern E locale-threaded actions); Phase 70 gate green — STR-02 complete
- [Phase 72]: [Phase 72] 72-01: i18n/locales.ts extracted (dependency-free) so plain-Node scripts can import the locale list — i18n/routing.ts re-exports it unchanged; createNavigation() from next-intl/navigation is unresolvable outside Next's bundler
- [Phase 72]: [Phase 72] 72-01: hash-manifest (unitKey -> {enHash,lastTranslatedAt}) + injectable translator architecture proven end-to-end (one key, ru locale) via mocked-client TDD; empty/whitespace units excluded from translator calls but still recorded in the manifest to keep idempotency uniform
- [Phase 72]: 72-02: manifest advance deferred until every requested locale succeeds for a unit this run (not after the first locale) — the enHash entry carries no locale dimension, so per-locale-immediate writes would silently fall back to English for the second/third locale
- [Phase 72]: 72-02: translateCatalog()/translateContentJson() are pure/read-only (no file writes, no manifest mutation) — runFullTranslation() alone owns persistence so a translator or verification failure never partially commits state
- [Phase 72]: 72-02: a unit failing DNT/ICU/plural verification falls back to the EN value in the output and is excluded from the manifest — retried automatically next run, never silently shipped broken
- [Phase 72]: [Phase 72] 72-03: gray-matter's stringify(content, data) arg order is body-first, data-second - the inverse of 72-RESEARCH.md/72-PATTERNS.md's code snippets; buildTranslatedMdx() uses the confirmed-correct order
- [Phase 72]: [Phase 72] 72-03: translateMdxFile() only populates translatedByUnitKey for a body unit that passes verifyMdxStructure - a structurally-failed body never enters the accepted set, no downstream filter needed
- [Phase 72]: [Phase 72] 72-03: checkPipelineState() (--check mode) returns {ok, failures} instead of calling process.exit() itself, keeping the EN-mutation/completeness guard directly unit-testable
- [Phase 72]: [Phase 72] 72-03: QA report's no-English-leakage check is scoped to units the run actually processed (summary.accepted) and excludes DNT-only values so brand terms identical across locales are never false-flagged
- [Phase 72]: 72-04: Owner confirmed provisioning ANTHROPIC_API_KEY GitHub Actions repository secret (human-only, no agent GitHub-secret access)
- [Phase 72]: 72-04: i18n-translate.yml is the repo's first CI workflow — path-filtered push trigger + workflow_dispatch, least-privilege contents:write+pull-requests:write, EN-unchanged assertion before PR step, PR-only landing via peter-evans/create-pull-request@v8 (never a direct main commit, D-08)
- [Phase 73]: 73-01: SC font subset corrected from UI-SPEC's invalid 'chinese-simplified' to 'latin' (build-breaking Pitfall 2 fix)
- [Phase 73]: 73-01: --letter-spacing-nav/-wide/-logo theme tokens have no DOM consumer — reset at custom-property level under :lang(ar)/:lang(hi) rather than inventing non-existent bearing selectors
- [Phase 73]: 73-01: A1 resolved — PHASE_72_LOCALES extended to all six locales now (ru/es/fr/ar/hi/zh), closing a latent CI re-translation gap
- [Phase 73]: 73-01: Nav-inclusive byte-parity check moved to a new dedicated file (tests/nav-locale-render-parity.test.tsx) due to Vitest vi.mock hoisting conflict in tests/route-page-render.test.tsx
- [Phase 73]: 73-02: real ar/hi/zh catalogs+content generated (33 blog MDX, --check green, en/ru/es/fr untouched); ~10 hi heading DNT-fallbacks deferred (WINDOWS #6)
- [Phase 73]: [Phase 73] 73-03: CookieBanner toggle knob added rtl:-translate-x-5 alongside start-0.5 (Rule 1) so the checked-state slide mirrors instead of pushing the knob off-track under dir=rtl
- [Phase 73]: [Phase 73] 73-03: Hero scroll-cue centering pair (left-1/2 + -translate-x-1/2) left fully unconverted — partial conversion to start-1/2 would break centering under RTL since right:50%+translateX(-50%) is not equivalent
- [Phase 73]: 73-04: prague-vienna byte-parity snapshot regenerated after text-right→text-end swap; verified programmatically the only change is the token swap
- [Phase 73]: [Phase 73] 73-05: span->bdi conversion at the 4 existing price-emphasis JSX render boundaries only; phone/time/most-price DNT tokens embedded mid-sentence in data-array strings (comparison tables, FAQ answers) have no existing wrap boundary and were left as a documented scoped no-op per the plan's 'do not add a new parsing pass' instruction
- [Phase 73]: [Phase 73] 73-06: discovered (not fixed, Scope Boundary) a pre-existing getLocale()-without-params bug in 7 static pages (about/terms/corporate/privacy/faq/blog-index/contact) that renders EN content on every locale since Phase 71 — recorded to deferred-items.md and WINDOWS.md #7; does not block Phase 73's D-10-scoped gate
- [Phase 73]: 73-07: CR-01 fix removed the isRtl mirror addend entirely (not scaleX(-1)) — chevron path is horizontally symmetric and needs no mirror of any kind
- [Phase 73]: 73-07: Task 1/2 committed as two separate atomic commits despite touching the same file (Nav.tsx), by staging/reverting the WR-01 hunk between commits
- [Phase 73]: 73-08: interpolateBidi splits on the same {token} boundary as interpolate() and wraps only the substituted value in <bdi>; metadata/JSON-LD strings keep the plain-string interpolate()
- [Phase 73]: 73-08: bare price-token render sites (v.price, c.price, businessHourly) wrap the already-interpolated string directly in inline <bdi>, distinct from sentence-level fields which use interpolateBidi() at the render call
- [Phase 73]: 73-10: cta-text hover-zoom transform-origin set to centered (50% 50%) rather than a :dir(rtl)-conditional pair — direction-neutral fix per review's primary suggestion
- [Phase 73]: 73-10: Vienna blog CTA isolates both price (€455) and duration (3h 15min) in separate <bdi> tags per D-11 numeral-run scope; the two airport CTAs isolate only their price token
- [Phase 73]: [Phase 73] 73-11: shared Common namespace introduced for SiteChrome-level accessibility strings (skipToContent), distinct from per-component message namespaces
- [Phase 73]: [Phase 73] 73-11: kept 2 incidental ru/zh route-translation resyncs surfaced by the full-surface AI pipeline run rather than reverting them (Rule 1 - pre-existing EN/translation drift)
- [Phase 73]: [Phase 73] 73-09: mirrored the interpolateBidi()/inline <bdi> pattern from 73-08's prague-berlin reference across all 29 remaining route pages plus airport-transfer/services index, closing CR-02 project-wide; extended scope to also fix each page's copper 'Price from' highlight bare-render (same site 73-08 fixed on berlin as a Rule 2 deviation, since all 30 route content files carry a copper:true highlight)
- [Phase 73]: [Phase 73] 73-09: prague-vienna golden EN byte-parity snapshot regenerated (matches 73-04 precedent) since <bdi> renders identically regardless of locale; verified programmatically that stripping all <bdi> tags from the new snapshot reproduces the old one byte-for-byte
- [Phase 73]: 73-13: closed GAP-1 bidi-isolation defect (openingParagraphs/routeNarrative.paragraphs/faqs[].a switched to interpolateBidi()/aBidi at render, JSON-LD text: f.a carve-out preserved) across all 30 route pages
- [Phase 73]: [Phase 73]: 73-14: strengthened rtl-backstop.test.ts CR-02 block to per-field render-call-site assertions (openingParagraphs/routeNarrative.paragraphs interpolateBidi precomputes, faqs.aBidi + faq.aBidi render, JSON-LD text: f.a carve-out) across all 30 route pages, regression-proofed against the original GAP-1 defect; corrected 73-RTL-QA.md's Group 3 route-page row FAIL->PASS backed by a new prague-berlin /ar structural render re-check
- [Phase 75]: hreflang_reciprocity.py reciprocity check implemented as sitemap-surface-vs-rendered-page-surface cross-check (not the naive full-mesh target-lookup) since app/sitemap.ts emits one entry per EN canonical carrying the full locale cluster inline — RESEARCH.md's code example assumed a sitemap with one entry per locale; the real structure only has EN-keyed entries, so a literal target-lookup would spuriously fail on every non-EN alternate
- [Phase 75]: switcher_audit.py locates the LocaleSwitcher trigger/menu by stable id prefix and waits for aria-expanded=true before clicking a menuitem, instead of aria-haspopup + fixed sleep — aria-haspopup also matches the signed-in NAV-02 account-menu trigger; the dropdown menu is always mounted (opacity-toggled) so a fixed sleep raced React state updates and produced intermittent false failures
- [Phase 75]: R4 findings (object-literal title/body/q/a/name/description leaves) are review-only and never fail the CLI exit code, keeping the auto-gate scoped to proven R1/R2/R3 defects
- [Phase 75]: es/fr rendered-scan leak rule requires 3-word byte-identical-to-EN match (both Latin-script); ru/ar/hi/zh use a looser 2-word any-Latin-run rule (Latin script itself is inherently suspicious there)
- [Phase 75]: components/admin/** findings are bucketed under an explicit UNOWNED heading in 75-EN-LEAK-AUDIT.md rather than assigned to a Phase 75 fix plan (admin panel is out of i18n scope per STATE.md)
- [Phase 75]: 75-03: booking_e2e.py drives the guest wizard on production using messages/<locale>.json for every locator so an English label on a localized page fails the run (D-01/D-07 leak-detector-by-construction) — Locale-agnostic selectors would hide EN leaks in the wizard itself; resolving text from the real catalog makes the E2E script double as a regression check
- [Phase 75]: 75-03: EntryBar actually uses the legacy AddressInput.tsx (not AddressInputNew.tsx as read_first assumed); both call the same places.googleapis.com v1 Places RPC so the language-capture logic is unaffected — Corrects a stale planning assumption before plan 75-05 touches the same files
- [Phase 75]: 75-03: pre-fix baseline confirmed live on production for all 7 locales -- Stripe Elements locale and Google Places language are both hardcoded to 'en' regardless of site locale; hi is an accepted Stripe-locale exception (no hi locale exists in Stripe) but not exempted on the Places-language check — Gives plan 75-05 a concrete, script-verified before-state and regression check
- [Phase 75]: 75-04: site_locale derived only from pathname (siteLocaleFromPathname), never navigator.language, matching D-10
- [Phase 75]: 75-04: GoogleAnalytics.tsx/MetaPixel.tsx compute site_locale inline from window.location.pathname rather than a server-passed locale prop
- [Phase 75]: 75-04: analytics_locale_audit.py poll window widened 8s->25s (Rule 1) -- production Consent Mode v2 wait_for_update:20000 queues GA4 hits in a ~21s quiet period
- [Phase 75]: 75-06: /book localized via content model — hero/how-it-works/after-you-book/why-book-direct/FAQ/metadata moved into content/pages/<locale>/book.json, translated in-session into all 6 non-EN locales, EN byte-parity proven via a pre-refactor golden snapshot
- [Phase 75]: 75-06: entity-handling split preserved on /book — dangerouslySetInnerHTML fields keep literal HTML-entity text (matches about.json convention); plain-JSX-text fields converted to literal Unicode characters, since {expr} interpolation doesn't decode entities the way JSX text children did
- [Phase 75]: 75-07: translated the TRANSFER/HOURLY example-day badge (not in must_haves) reusing messages/*.json's Booking.dayCard terms, to close an EN-leak the plan's own success criterion required
- [Phase 75]: 75-08: /fleet localized via content model — structural VehicleSpec array (model/photo/specs + EN-only categoryEn/descriptionEn for JSON-LD) zipped by index with translated content.vehicles; entity-decoding rule empirically confirmed (JS string literal entities stay literal, JSX-text-child entities need decoded Unicode) — Matches 75-06/75-07 content-model pattern; extends split one level further for per-vehicle structural vs translated data; Phase 74 D-09 JSON-LD-stays-English preserved via dedicated EN-only fields
- [Phase 76]: 76-02: sshd_hardening's own precondition check (non-empty deploy authorized_keys) enforces the lockout-safe order structurally, so Task 1 ran the full bootstrap.sh invocation in one command; the plan's "second connection proves deploy access" step is the human-verifiable proof done immediately after the script returns, before root access is treated as retired.
- [Phase 76]: 76-02: config files written via mktemp+mv need an explicit chmod 0644 - mktemp defaults to 0600, which broke the plan's own unprivileged verify commands (apt-config dump, cat /etc/docker/daemon.json) on the first bootstrap run; fixed and re-verified end-to-end (Rule 1 auto-fix).
- [Phase 76]: 76-03: owner-approved B2 bucket region deviation from D-05 — us-east-005 (not EU); restic client-side encryption + Backblaze DPF participation accepted as rationale
- [Phase 76]: 76-03: D-10 evidence obtained via live Hostinger VPS API (same token authorizes it) rather than the owner-confirmation fallback — backups list returned 0 entries, consistent with a newly created host
- [Phase 76]: 76-04: Docker Hub v2 tags API queried live at execution time for all six pinned images (chatwoot/chatwoot:v4.18.0-ce, pgvector/pgvector:0.8.6-pg16, redis:7.4.11-alpine, caddy:2.11.4-alpine, espocrm/espocrm:10.0.8, mariadb:11.4.13); namespace/pull-count re-checked for the four non-audited images per D-16.
- [Phase 76]: 76-04: EspoCRM volume layout follows the current (non-legacy) espocrm-docker contract - data/custom/client-custom mounted as three separate volumes, confirmed by reading docker-entrypoint.sh/entrypoint-utils.sh from espocrm/espocrm-docker@master; mounting the whole /var/www/html tree is now a deprecated legacy method that can hard-abort on a fresh mount.
- [Phase 76]: 76-04: found and worked around two real upstream/procedural defects - (1) Caddyfile single-file bind mounts go stale after rsync's temp-file+rename, need a container restart not just caddy reload; (2) espocrm-docker's actionInstall hardcodes set-password admin regardless of ESPOCRM_ADMIN_USERNAME, restart-looping the install forever with a non-default admin username. Both fixed live and documented as standing procedures in infra/vps/runbooks/app-deploy.md for plans 76-06/76-09.
- [Phase 76]: restic to Backblaze B2 (us-east-005, owner-approved) via a single pinned restic/restic:0.19.1 container wrapper; nightly systemd timer 02:30 Europe/Prague, 7d/4w/6m retention; Task 3 owner-custody checkpoint deliberately deferred to end-of-phase, SUMMARY status complete-pending-owner
- [Phase 76]: 76-06: external monitor definitions (UptimeRobot+Healthchecks) versioned repo-side with idempotent provisioner; owner-account provisioning (Task 1) deferred to end-of-phase alongside 76-05's Task 3. All five on-VPS depth checks (disk/mem, KVM4 trigger, Sidekiq, EspoCRM internals, TLS expiry) live on a 5-min systemd timer, gracefully skipping pings until monitor.env exists. Discovered (not fixed, out of scope): Chatwoot /api data_services intermittently reports failing in self-resolving bursts, suspected Puma/AR connection-pool reaping - recorded WINDOWS.md #30 for a later phase.
- [Phase 76]: Ordering deviation (orchestrator-directed): ran 76-08 before 76-07 since 76-07 (controlled outage test) is deliberately deferred to end of phase for owner-held accounts; no real content dependency on 76-07 was found.
- [Phase 76]: EspoCRM Document.accounts is ACL-gated (directUpdateDisabled/noLoad linkMultiple), so the account_document join row is written directly via root MariaDB instead of widening the least-privilege canary API role's ACL.
- [Phase 76]: Fixed restic.sh: /var/backups/prestigo mount changed from read-only to read-write since it is also the restore/rehearsal target, not just a backup source.
- [Phase 76]: D-02 deviation (owner-approved 2026-09-28): UptimeRobot's Telegram integration is now a paid feature; owner declined. UptimeRobot alerts by email only; a new on-VPS apps_http check restores Telegram coverage for app-level outages via Healthchecks.io (which kept its free Telegram integration). UptimeRobot v2 monitor creation is also plan-gated on the free tier (access_denied for every v2 POST /newMonitor) — provision-monitors.sh migrated to the v3 API for monitor creation/listing, per the plan's own documented fallback.
- [Phase 76]: 76-07: real controlled outage on production 2026-09-28 08:37:13Z-08:44:01Z (caddy/chatwoot/espocrm stopped); site/booking-to-Stripe/contact form all proved working with zero chat./crm. requests (ref PRG-20260928-D8E6DC); all 6 alert targets (2 UptimeRobot + 4 Healthchecks) confirmed down by 08:42:09Z, recovery confirmed by 08:47:39Z. Task 1 (tracer) autonomous per owner authorization; Tasks 2 (owner alert/email confirmation) and 3 (orchestrator Supabase cleanup) deferred, SUMMARY status complete-pending-owner.
- [Phase 76]: 76-07: docker compose up -d needed sudo during recovery even though stop did not (env_file is 0600 root-only, read only by up) - Rule 3 auto-fix, no code/plan change, documented in outage-test.md.
- [Phase 76]: D-09 restore drill executed and owner-approved: production Chatwoot+EspoCRM recovered from B2 onto a disposable Hetzner host, integrity-verified, host torn down and confirmed gone (INFRA-02 recovery half met)
- [Phase 76]: EspoCRM login retries during Task 3 were confirmed an operator typo, not a restore defect, via byte-identical password hash/salt comparison against production before the owner retried
- [Phase 95]: [95-01] Partner record is the primary noun: every GNet booking points at exactly one gnet_partners row (account or service record); notes account text is display only
- [Phase 95]: [95-01] gnet_bookings.price_calc_state has no default so old-route rows stay NULL; RPC writes pending, backfill sets done
- [Phase 95]: 95-04: partner list sorted to_review-first in TS; whitespace-only optional contact fields stored as NULL; partner note multi-line, single-line fields NO_CRLF
- [Phase 95]: 95-05: price_required gate lives in advanceBookingStatus (single writer); gnet_bookings read only when amount_eur is not > 0; failed read fails closed as db_error
- [Phase 95]: 95-06: GNet price marker is a full-width Price row in the detail panel (no amount cell exists); marker flips from Calculating to Price not calculated via one-shot timer
- [Phase 95]: 95-03: a country counts as single-zone when all its zone.tab zones share one UTC-offset history (DE = Berlin + Busingen); tz-lookup Etc/ answers rejected
- [Phase 95]: 95-09: New partner chip shown once per row (Status column); Partner column carries only the Service record chip
- [Phase 95]: 95-09: GNet tabs are route links (nav + aria-current), not an ARIA tablist; GnetTabs links Vehicle types ahead of plan 95-10
- [Phase 95]: 95-10: a DELETE answering 404 on a vehicle mapping is treated as removed (the row is already gone)
- [Phase 95]: 95-11: Amount column in the bookings list is a static 160 wide; GNet price marker and Substitution flag reuse gnetHasNoPrice/gnetDisplay across list and board
- [Phase 95]: 95-08: gnet.price branch sits at the top of handleClaimed (no CRM/Chatwoot config can touch a price job); failed calculation sets price_calc_state failed itself and never calls gnet_apply_price with <=0
- [Phase 95]: 95-08: googleRoutesDistanceKm races fetch against its abort signal and defaults to an 8 s signal, so no caller can hang; price job gives up at attempt 5 with price_unavailable and no operator email
- [Phase 95]: 95-12: NEW price job scheduled with a direct dispatchAfterResponse; UPDATE calls Google only when a stored booking exists; passengers clamped to an integer 1-99 before gnet_intake_new
- [Phase 95]: 95-13: QUOTE waits for Google only inside max(400 ms, 2200 ms minus spent); UPDATE never calls Google and re-prices un-agreed bookings via gnet.price u-key; CANCEL uses gnet_find_booking
- [Phase 96]: 96-01: content writer replaces passengers/parts/stops and upserts notes; visible_to_driver never touched on conflict; affiliate notes CHECK-locked hidden
- [Phase 96]: 96-02: mapper always emits all five content keys (replace semantics); notes order trip,pickup,dropoff,stops,driver,affiliate,other,name_sign; passengerCount rule stays in the route
- [Phase 96]: 96-03: NOTE_DISPLAY_ORDER is the seven spec scopes; name_sign sorts last (not a note row). DISPLAY_NOTE_SCOPES stays local, cross-checked by 96-07.
- [Phase 96]: 96-04: stops resolve only for distance-priced trips; unresolvable stop gives up no_waypoint; no waiting fee at intake (D-13)
- [Phase 96]: 96-05: driver emails carry date, route, fee and reference only; client fields removed from the five email types so a re-add fails to compile
- [Phase 96]: 96-07: special_requests is NULL on NEW and UPDATE (combined partner text retired); UPDATE content write failure answers 503 so GNet retries
- [Phase 96]: 96-08: driver phones omitted (key absent) before pickup-60min and when pickup unknown; one driver loader is the only read path for reservation content
- [Phase 96]: 96-09: backfill statements are SELECT gnet_write_content(...) WHERE guards; refresh mode and clear-legacy reuse the same file's planned ids (skipped bookings never cleared)
- [Phase 96]: 96-10: GNet booking without passenger rows keeps the count cell plus a lead-name line through clientNameDisplay; Priced as helper gated to partner bookings; GNet PATCH has no refusing guard (test pins local-only behaviour)
- [Phase 96]: 96-11: driver card label (lead +N) computed server side; loader failure keeps booking name and shows no number; special_requests row left for 96-17
- [Phase 96]: 96-12: accept page phone rows mirror the trip sheet; terminal booking returns InvalidTokenView before the loader; firstNameOf returns 'Name not given' for blank/GNet/Partner
- [Phase 96]: 96-13: calendar drops Client notes only when GNet reservation content has a passenger, name sign or note; own calendar note order (affiliate before other); unrecognised scopes written as Other (context) note
- [Phase 96]: 96-15: lead passenger +N applies to GNet rows only (site bookings keep their client name); Over seat limit flag derived at render from live vehicle_class
- [Phase 96]: 96-16: notes PATCH writes no audit row when the switch value is unchanged; affiliate row never has a switch and is shown off
- [Phase 96]: 96-17: driver partner notes and leg airport lines derive from trip.reservation; isPartner is its own prop on booking_source so stops stay free of waiting text on a loader failure
- [Phase 96]: 96-17: Flight row hidden only when the airport line ends in a flight number (1-5 digit last token)
- [Phase 96]: 96-18: address-parts chevron turns via scoped style on details[open] (inline style cannot see native open state); partner stops use their own TripRouteSection branch, site branch untouched
- [Phase 96]: 96-19: partner UPDATE text the booking did not hold is stored hidden (R5, open question Q1); passenger erasure match erases the whole booking (Q3)
- [Phase 96]: 96-20: phone window follows gnet_bookings.pickup_tz; numbers close on terminal status and at pickup + booked duration + 12 h (PHONE_TRAIL_MS, open question Q2); driver count = max(stated, rows); accept page refuses a replaced driver (null booking driver stays valid)
- [Phase 96]: 96-21: landmark routable only with a city; calendar escapes < and > once and indents partner continuation lines; stripUnsafeText drops prototype keys
- [Phase 96]: 96-22: partner UPDATE is one rpc gnet_apply_update call; any error, rejected call or unknown answer is 503 (retry); route writes nothing else; deploy waits for 96-24 SMOKE_OK_110
- [Phase 96]: 96-23: note switch is one rpc('admin_set_note_visibility') call carrying the seen body; 409 note_changed reverts the switch; notes block keyed on booking id + text digest (visibility excluded); admin seat chip and board flag use effectivePassengerCount
- [Phase 97]: 97-01: ledger rules live in Postgres (FOR UPDATE per booking, head-only claim, six sends then exhausted); gnet_close_trip plans CLOSE before storing closed_total_eur
- [Phase 97]: 97-02: price normalised once to toFixed(2); total and EUR base fee line share that string; no positive price means no fees
- [Phase 97]: 97-12: pushGnetForTransition takes kind 'status'|'update' (force removed); caller tests assert at the push seam
- [Phase 97]: 97-04: engine drain stop result follows the record result (exhausted once, failed always with nextAttemptAt, refused); price read at send time, caller amountEur unused
- [Phase 97]: 97-05: partner cancel pushes CANCEL via after() with its own try/catch; Farm In partner CANCEL stamps PARTNER_CANCEL in after(), answer unchanged on failure
- [Phase 97]: 97-06: gnet.push retry is flat (ledger next_attempt_at, fallback now+60s), never the outbox ladder; exhausted and refused complete the outbox row failed (push_exhausted, push_refused)
- [Phase 97]: 97-11: exhausted alert fires from the record that made the row exhausted; sign-in alert claimed after the failure is recorded, detail is error class and code only
- [Phase 97]: 97-07: driver change writes bookings.driver_id at every in-progress step and pushes an update; partner price repeats the furthest code (gnet_update), stored only once completed or closed
- [Phase 97]: 97-08: decline refusals are 422 with the reason as error, except already_declined (409); Close never writes agreed_amount_eur; partnerVersusOursLine is null for off-chain booking statuses
- [Phase 97]: 97-09: Decline reservation replaces Cancel Booking for a pending GNet booking; Send again and Close trip patch the row with the returned push summary
- [Phase 97]: 97-10: list/board markers show only fixed labels and the preset decline reason; board flags only for failed push and refused cancel; partner-price note follows gnet_update
- [Phase 97]: 97-13: gnet_push_plan step (f) counts sending rows as the furthest code; failed send behind a live CANCEL/REJECT is superseded; claim of a cancelled booking hands out only CANCEL/REJECT (migration 112)
- [Phase 97]: 97-14: record fenced by the claim's lease_until (untouched string token); engine fails closed on a claim without one; lease 150 s over a 102 s bounded worst case
- [Phase 97]: 97-16: a failed plan is retried 3x, then queued as a gnet.push p/d re-plan row; a duplicate key counts as queued; only an enqueue error or exception mails the operator (not_queued)
- [Phase 97]: 97-16: loadPushDetails throws on bookings/drivers read errors so the attempt fails and the watchdog retries (WR-06)
- [Phase 97]: 97-17: a Core login outage is NETWORK_ERROR/PARSE_ERROR (retried, no sign-in alert); missing GNET_GRIDDID is MISSING_CONFIG with its own mail wording; sendGnetPushAlert reports success and an unsent sign-in mail releases the throttle window
- [Phase 98]: 98-01: fleet_vehicle_trip_set is revoked from service_role too (Supabase default grants); release re-checks the live assignment after locking each booking
- [Phase 98]: 98-02: CLOSE lines are recomputed in SQL (gnet_close_lines_total); a corrected CLOSE is an update/CLOSE ledger row inserted by gnet_close_correct inside 30 days, passed through a closed exchange only by the claim and manual re-send carve-out
- [Phase 98]: 98-03: driver_mark_stop has no time parameter; mark times are now() in SQL; bad position stored as NULL, never refused; marks have no FK to booking_stops
- [Phase 98]: 98-04: wire waiting descriptions name the charged minutes; normalizePlate collapses ASCII whitespace only; buildCloseLines adds error bad_line for SQL-limit violations
- [Phase 98]: 98-05: CLOSE builder fails closed (named version missing or lines not adding up throws, attempt retried); observe gap 5000 ms after a delivered status ASSIGNED only
- [Phase 98]: 98-06: a vehicle switch-off is a request of its own (active:false cannot be combined with other edits); default drivers cannot be set on a switched-off vehicle
- [Phase 98]: 98-07: partner assign needs a vehicle and a driver phone (422 vehicle_required / driver_phone_missing); an unusable driver default vehicle is dropped silently, an explicit unusable id is refused
- [Phase 98]: 98-07: vehicle change on a running trip is an in-place UPDATE of the current assignment (never an insert), with a GNet update push and a driver push 'Vehicle changed'
- [Phase 98]: 98-08: close body schema failures answer 422 with the broken field code (bad_base, bad_minutes, invalid_payload); settings schema failures stay 400, airport-below-city is 422
- [Phase 98]: 98-09: a position without lat, lng and accuracy is dropped and the stop mark is still saved; geolocation=(self) only on /driver/:path*
- [Phase 98]: 98-15: cabinet ride plate comes from the ride's own assignment vehicle; You tab reads drivers.default_vehicle_id; stats exclude released_at rows
- [Phase 98]: 98-16: No vehicle mark needs trip_vehicle === null and skips terminal bookings on both board and list (shared lacksVehicle)
- [Phase 98]: 98-10: Default for drivers lists every driver (no active flag on drivers); switched-off vehicle edit form hides default drivers; a failed fleet or roster read never clears a link
- [Phase 98]: 98-11: vehicle choice in the assign dialog is derived until touched (Keep, else usable default, else Choose another / No vehicle yet); Change vehicle never calls onAssigned or the assign route
- [Phase 98]: 98-12: empty minutes field sends no line; no waiting rate disables the minute fields and sends the base fare only; Send again on a closed exchange only for a failed correction
- [Phase 98]: 98-13: driver sheet reads the assignment's fleet vehicle (display only); stop marks shown only while on_board, mark sent without position when the phone gives none (12 s hard cap), server time shown
- [Phase 98]: 98-14: calendar Car line follows the current assignment in any status (office-only); client reminders show driver and car only from an ACCEPTED current assignment
- [Phase 98]: 98-19: client reminders (24h cron, 2h QStash) skip GNet partner bookings via isPartnerBooking guard; driver reminder unchanged (CR-01)
- [Phase 98]: 98-20: released assignment rows (declined + released_at) are refused by the token path and read as null by the assignment read; Keep vehicle only when active
- [Phase 98]: [98-21] pickTripAssignment: driverless trip uses the newest row only when live; board/list stay keyed on bookings.driver_id; calendar Driver+Car from one row
- [Phase 99]: 99-01: migration 116 (file only, live apply in 99-11): a missing or empty pickup date/time is judged too_close; lock order is content advisory lock, gnet_bookings, then bookings - migration 117 must keep it
- [Phase 99]: 99-02: lib/gnet-partner-change.ts parses the two RPC answers strictly (null means 503); migration 117 must send every version 2 key, with null or false where empty; only a null pickup date or time is tolerated as empty text
- [Phase 99]: 99-03: a c-tagged gnet.price row is a reference run that writes only gnet_bookings.reference_amount_eur
- [Phase 99]: 99-03: a reference run that gives up ends its outbox row only and never touches price_calc_state
- [Phase 99]: 99-04: the updated answer of gnet_apply_update carries the booking status after the call; the release object carries the pickup from before the change
- [Phase 99]: 99-04: the change snapshot reads every column the content writer stores (all stop parts, further phones) so no stored partner change passes without a history row
- [Phase 99]: 99-05: the partner CANCEL notices run through lib/gnet-partner-notify.ts inside after(); migration 116 must be applied before this code is deployed, or every partner CANCEL answers 503
- [Phase 99]: 99-05: an offered but not accepted driver is named to the office and not told; an unreadable driver name is never reported as no driver
- [Phase 99]: [99-06] GNet list and board enrichment selects reference_amount_eur: migration 116 must be applied before this code is deployed, or GNet rows lose partner, mapping and push data
- [Phase 99]: [99-06] Check the price chip takes its time from the newest unreviewed applied change that set the price mark
- [Phase 99]: [99-07] Migration 116 must be applied before this code is deployed: the booking history read selects booking_edit_audit_log.source and answers 500 without it
- [Phase 99]: [99-07] Partner history rows carry no Notified badge; the office partner_reviewed row stays an office row (operator id and badge)
- [Phase 99]: 99-08: the driver's Seen (ack_partner_change) takes no id and no time; an update landing between the last sheet refresh and the press is confirmed with the earlier one
- [Phase 99]: 99-08: Seen on a completed, cancelled or no-show trip is refused with invalid_token, as the driver note is
- [Phase 99]: [99-09]: a driver whose offer is still pending gets no partner-change notice (RESEARCH A6) - owner to confirm
- [Phase 99]: [99-09]: apply migrations 116 and 117 before the deploy - with the old function the new route answers 503 to every partner UPDATE although the change is written
- [Phase 99]: [99-09]: phone numbers and e-mails in partner notes, name sign and passenger names are replaced in the office change mail (D-14)
- [Phase 99]: 99-10: a Reviewed answer without a summary clears only the office marks; driver-not-seen and Cancelled by partner stay
- [Phase 99]: 99-10: Reviewed clears every unreviewed partner event, also one that arrived after the booking was opened (RPC of 116 takes no event ids); owner may decide before 116 is applied
- [Phase 99]: 99-12: support_email=later and reminder_decision=follow_up are provisional, set by the orchestrator and awaiting owner confirmation; the email has not been sent
- [Phase 99]: 99-13: Reviewed clears only the listed partner events (owner choice 7, provisional); route change is plan 99-17, so 116 must not be applied before it
- [Phase 99]: 99-13: a repeated refused CANCEL writes one event per 10 minutes while unreviewed (narrows owner choice 8, provisional)
- [Phase 99]: 99-18: "Seen" sends the block time (at); the server stamps only unseen applied partner updates created at or before it (owner choice 3, provisional)
- [Phase 99]: 99-18: partner class-change "Trip removed" e-mail has its own sentence; partner cancel and class-change driver e-mails drop "(Prague)", other callers keep it (owner choices 5 and 6, provisional)
- [Phase 99]: 99-14: after the office has confirmed (status other than pending/unpaid) or CONFIRMED was delivered, no automatic write changes the booking amount (provisional owner choice)
- [Phase 99]: 99-14: the partner UPDATE price job is queued inside gnet_apply_update; do not apply migration 117 before plan 99-15 is in
- [Phase 99]: 99-20: a repeated refused partner UPDATE with the same asked values is one record per 10 minutes while unreviewed (provisional, owner-facing)
- [Phase 99]: 99-20: a past pickup is answered past only after the refusal rule; an identical resend with a passed pickup is answered past, not unchanged
- [Phase 99]: 99-20: pickup_tz is part of the partner change history and is not driver visible
- [Phase 99]: 99-15: on the locked answer the price job writes no price but settles price_calc_state (done with a price on the booking, failed without one)
- [Phase 99]: 99-15: parseUpdateAnswer is strict about price_key on updated (503, the retry lands on unchanged) and lenient on unchanged (a 503 would loop)
- [Phase 99]: 99-16: an unsent partner notice is sent only when GNet repeats the request within 1 hour; notified_at records a complete notice; no sweep
- [Phase 99]: 99-16: a failed read of what a notice needs leaves the event unsent; a repeat inside 10 minutes of a failed send still stamps it, because email_log records attempts (open for the orchestrator)
- [Phase 99]: 99-17: 'Reviewed' confirms only the partner events on screen (owner choice 7, provisional); it still clears a price check whose figure has not arrived
- [Phase 99]: 99-17: the driver mark shows only on an open trip whose driver is the one told; route body limit raised to 5 KB for 100 event ids
- [Phase 99]: 99-19: partner chips use short wrapping labels, layout asserted on styles only, deploy-day check 11 stays (owner choice 9 narrowed by UWR-06, provisional)
- [Phase 99]: 99-19: history has no badge on the Partner changes reviewed row and reads note:other as Other note (owner choices 1 and 2, provisional)
- [Phase 100]: 100-01: the GNet test flag is stamped by a trigger on gnet_bookings that takes its own FOR KEY SHARE lock on the partner row; migration 118 is a file only, not applied
- [Phase 100]: 100-01 (provisional, owner to confirm): sender switch ON marks all existing reservations, OFF never un-marks; test trips take only a test driver and the reverse; evidence hold on by default
- [Phase 100]: 100-03: erasure keeps GNet exchange-log rows and blanks request_body, response_body and message (migration 119, file only, not applied); 119 must be applied before the log writers deploy
- [Phase 100]: GNet exchange log: a short credential word matches the whole key or one word of it (GNET_PW redacted, passengers not)
- [Phase 100]: Exchange without a booking: per-side keep-lists; the answer list also keeps totalAmount (our quoted price); account.accountNumber is not stored (provisional, owner to confirm)
- [Phase 100]: A-05 (100-07): test reservations skip the CRM lead job and the booking sync job (code test_booking); records already created by the existing gnettest bookings stay untouched
- [Phase 100]: 100-08: a test reservation is never written to the office calendar; it goes to the optional GOOGLE_CALENDAR_TEST_ID calendar when set (ignored if it names the office calendar), else nowhere (provisional D-07)
- [Phase 100]: Migration 118 re-creates stats_trips (084 plus is_test = false) and admin_search_bookings (089 plus p_test: hide or only, anything else filters nothing); text-tested only, smoke 100-02 runs at the live apply
- [Phase 100]: 100-04: the purge scan and listing are STABLE; a booking with GNet rows of several senders is judged by all of them (non-test sender excludes it, held sender keeps it)
- [Phase 100]: 100-04: only a completed erasure request counts as finished; previewed, confirmed, running or failed ones block the purge
- [Phase 100]: 100-09: mayNotifyDriver reads drivers.is_test only for a test booking; a failed flag read allows the notice, while the assignment of a test booking is then refused
- [Phase 100]: 100-09: the refusal of the 118 trigger is answered 422 test_driver_rule only for code 23514 with the rule name; its office sentence is provisional (not in the UI contract)
- [Phase 100]: 100-10: A-06 is enforced in both directions by the driver update route (422 driver_has_real_trips / driver_has_test_trips); live trip = pickTripAssignment on an unfinished booking; a failed read writes nothing
- [Phase 100]: 100-10: drivers.is_test is written only when the request carries it, so the Test driver switch needs migration 118 and untouched saves work before it
- [Phase 100]: 100-13: the inbound exchange record kind follows the handler branch order (cancel, quote, update, new, else invalid)
- [Phase 100]: 100-13: no extra lookup for the log; an UPDATE refused before the stored booking is read is stored by transaction id only (scrubbed) - provisional owner choice
- [Phase 100]: 100-16: the Test sender switch has its own route and confirm step; needs migration 118 before it works
- [Phase 100]: 100-16 (provisional): the confirm list adds one line for completed, cancelled and no-show trips; the wording is outside the UI contract
- [Phase 100]: 100-20: driver cabinet TEST mark words come from lib/gnet-test-flag.ts; driver emails and pushes get no new word (provisional, UI choice 11)
- [Phase 100]: 100-22: admin reads of the exchange log never put partner text in a filter string; a transaction id is only the argument of eq, the one filter string is built from a pattern-checked cursor, and no list selects a body
- [Phase 100]: 100-22: evidence parts read on their own, null means could not be read; partnerValues match partnerEvents by the identical at string; logStartsOn is the Prague day
- [Phase 100]: 100-05: the purge delete locks the gnet_bookings rows of released senders before the bookings, and any scan status other than ok removes nothing
- [Phase 100]: 100-05: the smoke of 119 runs erasure_anonymise_person itself on a throwaway request and calls the delete only after proving the listing holds its own rows
- [Phase 100]: 100-11: a release notice skipped by the test-driver rule leaves complete true, so a partner event is stamped and not repeated
- [Phase 100]: 100-11: the accepted e-mail asks the test-driver rule before logEmail, so a blocked notice leaves no e-mail log row
- [Phase 100]: 100-12: a driver notice skipped by the test-driver rule writes no email_log row, only a server log line
- [Phase 100]: 100-12: the cancel engine keeps BOOKING_COLUMNS; the driver notice block reads the test flags through mayNotifyDriver
- [Phase 100]: 100-14: a token GNet writes back into its answer is redacted before the attempt is reported; the error detail of the client is unchanged
- [Phase 100]: 100-14: exchange rows of a push are written after the ledger record, also when the record is stale or throws; the drain waits at most 2 s
- [Phase 100]: Plan 17: the list route sends p_test only for hide and only and retries once without it while migration 118 is not applied; the KPI cards always ask test=hide, so before the apply they still count test rows
- [Phase 100]: 100-21: the trip sheet and the response page mark a test trip; the cancelled view of the old trip link is not marked (provisional, owner to confirm)
- [Phase 100]: 100-23: one exchange viewer (GnetExchangeList, GnetExchangeEntry); a stored body reaches the page only as text in a pre; a body kept as a string is shown as received
- [Phase 100]: 100-23: the exchange list takes bookingCreatedAt so a booking made since the log started is not called older than the log; 100-29 must pass it
- [Phase 100]: Purge script: list by default; --delete needs the typed phrase with the count; exit 3 when the outcome of a delete is unknown. Run only against a fake curl so far
- [Phase 100]: 100-15: a partner notice held back by the test-driver rule counts as handled (stamped, never re-sent) and the office 'Changed by partner' mail says the driver was not told
- [Phase 100]: 100-15: the new GNet partner account mail is never prefixed with [TEST] (the account cannot be a test sender yet) - provisional owner choice
- [Phase 100]: 100-18: a test calendar block carries the month-item aria-label of the UI contract; blocks that are not test stay without an aria-label. UI choices 5 and 6 are provisional (owner review).
- [Phase 100]: 100-24: the Exchange log tab is read only, searches the whole transaction id on submit, drops the answer of a replaced load; the GNet section subtitle now names the log
- [Phase 100]: 100-19: booking view note uses the TEST chip sentence; the Test sender chip follows the partner flag, the note follows the booking flag
- [Phase 100]: 100-28: pickers offer only drivers that fit the Test driver rule (UI choice 10, provisional); the A-06 mismatch is read from every loaded driver, switched-off ones too
- [Phase 100]: 100-28: BookingDetailPanel and DriverPickerDialog pass the booking test flag to DriverAssignmentSection (without it a test booking could not be assigned)
- [Phase 100]: 100-29: the GNet evidence section adds the name sign to its notes from reservation.nameSign, reads the status before a partner cancel from the partner_cancel history row of the same instant, and sits closed under the change history (provisional owner choices D-26, UI choice 12)
- [Phase 100]: Phase 100 migrations are 121 (test flag) and 122 (purge and exchange log), applied 116, 117, 121, 122 after the live 120; working numbers, re-checked on apply day
- [Phase 100]: Migration 121 must not be applied before plan 100-43 rebuilds its section 8 from the 120 body
- [Phase 100]: 100-43: admin_search_bookings in migration 121 is the live 120 body plus p_test; a later migration must start from the 121 text
- [Phase 100]: 100-43: tests/migration-redefinition-guard.test.ts fails when a later re-creation drops the Phase 100 additions, including CREATE FUNCTION without OR REPLACE
- [Phase 100]: A sender marked test by mistake is repaired by gnet_partner_restore_real (migration 121): sender off first, whole call refused while a test driver is assigned (provisional owner choice)
- [Phase 100]: The test-sender switch locks its bookings in id order, marks booking_source gnet only and answers test_total next to marked
- [Phase 100]: Purge guard reads every migration from 116 on against the last scan definition, and requires a treatment (scan or delete) for each table it finds (100-32)
- [Phase 100]: Purge scan and listing answer sender_off_count: test GNet reservations of senders switched off are counted, not listed; 0 in a catalogue-blocked answer means not counted (100-32)
- [Phase 100]: Purge script: delete only from a terminal (test-only switch needs a not-a-real-project- host); 408 and 5xx on delete are outcome unknown, exit 3
- [Phase 100]: Purge listing prints sender_off_count; owner page must say never to restore gnettest reservations although the line mentions restore
- [Phase 100]: 100-34: a request without a booking is stored by path and value shape only; addresses, flight fields, notes, person containers and unknown keys are not kept (provisional, owner review)
- [Phase 100]: 100-34: transaction_id of an exchange row without a booking is stored only in id shape (safeExchangeId), else NULL; numeric counts are kept only below a million
- [Phase 100]: 100-37: when the database cannot apply the test filter the list filters its page by the stored is_test, leaves totals unfiltered and answers testFilterFallback (provisional)
- [Phase 100]: 100-37: a wrongly marked sender is restored only by POST restore true on the partner test route, operator id from the session (provisional)
- [Phase 100]: 100-37: the Test driver switch reads the trips again after the write and writes the old value back, taken as the opposite of the sent one
- [Phase 100]: 100-35: an answer of GNet is parsed before it is cut and redacted as text when it stays a text; strings inside a parsed JSON answer get only the key filter and the Basic/Bearer rule
- [Phase 100]: 100-35: the too-large marker is stored under $prestigo_too_large and incoming $prestigo keys are renamed; an erased row is all NULL
- [Phase 100]: 100-36: when bookings.anonymised_at cannot be read, exchange-log bodies are scrubbed (fail closed, provisional); one erased_check log line
- [Phase 100]: 100-36: values of our own GNet credentials (8+ characters) are replaced in stored bodies and in the message; the transaction_id column is not searched
- [Phase 100]: 100-38: admin list answers are checked element by element on receipt (guards in lib/gnet-exchange-log.ts); a render fault is held by AdminSectionBoundary around one section, no route-level error.tsx
- [Phase 100]: 100-40: the restore of TEST reservations is offered after switching a sender off and from a partner that is off, behind the typed account number; leaving them TEST is the default (provisional)
- [Phase 100]: 100-40: after an unknown switch outcome the screen reads the state once and reads the partner rows again when the window closes
- [Phase 100]: 100-41: the assignment section passes 'driver list never read' to the dialog, which says so instead of 'no driver is marked Test driver' (two provisional sentences)
- [Phase 100]: 100-41: after test_driver_required or test_driver_not_allowed the drivers are read again; a failed re-read keeps the list on screen
- [Phase 100]: 100-39: the loaded-at line of the GNet evidence stands between item 5 and item 6, where 'the fields above follow the booking' is true; Reload stays top right
- [Phase 100]: 100-39: a missing reservation or gnet object reads 'could not read'; items 6 to 8 are dated and reloaded by hand, no refetch on the poll
- [Phase 100]: 100-42: the list shows 'Test filter unavailable' when the database could not apply the test filter; the admin-only scan walks the import graph from the four driver roots and pins the log table and route names (provisional owner copy)
- [Phase 100]: 100-42 follow-up: a failed vehicle read is marked trip_vehicle_unread and the GNet evidence says could not read; list, board and push block still read it as no vehicle
- [Phase 100]: Live apply of 121 and 122 is on hold (100-26 Task 1); the owner answers of 100-27 are provisional and the GNet support e-mail is not sent
- [Phase 101]: 101-01: the position window has no condition on the ledger row state; once a later code was planned for GNet it stays closed (D-11)
- [Phase 101]: 101-01: driver_position_report answers only {status, reason}, except accepted which carries ids for the server; a 1s lock timeout surfaces as an RPC error
- [Phase 101]: A stored http_401 younger than 15 minutes is replaced only by another http_401 (driver_position_result)
- [Phase 101]: Only http_4xx of a failed position send is a refusal; a delivery without a code keeps the last error
- [Phase 101]: 101-03: positions sign in to GNet at most once per 15 minutes for the whole account (guard before the sign-in, never released), and not at all when Upstash cannot be read; the shared token is never cleared by this path
- [Phase 101]: 101-03 open point for 101-14: sendPosition.renewed is also true after an empty-cache sign-in with no 401, which the 101-14 plan would record as http_401
- [Phase 101]: 101-13: one account-wide slot per second (SET NX PX 1000) before every position; unreadable slot sends nothing
- [Phase 101]: 101-13: the first request to GNet is not started more than 4 s after the position arrived; nothing is retried
- [Phase 101]: 101-13: sendPosition writes no log line; its result field unauthorized is true only when GNet answered 401
- [Phase 101]: 101-04: of GNet's answer to a driver position the log keeps only a status word and an error text with decimal numbers masked (200 chars); a position row has no coordinate input and needs no erased-booking read (provisional)
- [Phase 101]: 101-14: a delivery is recorded with http_401 only when GNet answered 401 and a sign-in was made; a 401 repeat on a token the status push renewed is a plain delivery
- [Phase 101]: 101-14: relayPosition writes at most one log line (codes and booking id) and an exchange row only for an answer of GNet that is the first of its kind
- [Phase 101]: 101-05: the position route passes only the status word of the gate to the phone; an unknown gate answer is 500 update_failed
- [Phase 101]: 101-05: towards the driver the route fails open (limiter 1.5 s, database 2 s answers wait); with the switch off it answers unavailable before any limiter or database call
- [Phase 101]: 101-06: a fresh fix silent for 12 s counts as a timeout unless the page is hidden; after two errors in a row the held fix is dropped
- [Phase 101]: 101-06: a state report lost to no connection is sent once more; an accepted position sent before the phone gave up does not set sharing
- [Phase 101]: 101-07: sharing follows the answer to a step until the view moves off the old status, also after the 8 s settle timeout
- [Phase 101]: 101-07: the position status line sits under the address list with no margin of its own; seven new sentences are provisional owner copy
- [Phase 101]: 101-08: the position summary rides in attachGnetInfo; no list route changed
- [Phase 101]: 101-08: a failed read of the delivery facts or of the ledger reads unknown, never none
- [Phase 101]: 101-08: a booking with two GNet records is unknown only in en_route and on_location
- [Phase 101]: 101-09: the booking view shows one Driver position line and the board a No position chip (none and not_shared only, after the push chips); without gnet.position nothing is rendered; all sentences are provisional owner copy
- [Phase 101]: 101-10: owner position check (scripts/gnet-position-check.sh) signs in once, sends one fixed public point for a test reservation after the typed word test, and reads it back; only run against a fake curl
- [Phase 101]: 101-10: the script accepts ids of 8 to 64 letters, digits and hyphens starting with a letter or digit; it shows the read-back code and time only in their expected form
- [Phase 101]: 101-12: the owner page is written; all Phase 101 choices stay provisional (owner_choices=provisional, support_email=later), the owner was not asked
- [Phase 101]: 101-12: six GNet questions (5 to 10) added to the unsent support e-mail in 99-OWNER-ACTIONS.md, FI-17 in its subject
- [Phase 101]: 101-15: the token renewal pause is its own column (gps_renew_paused_until), starts on http_401 only when none runs and is never extended (provisional)
- [Phase 101]: 101-15: gps_last_error always takes the newest code; migration 123 changed in place, ten gps_ columns, smoke has 37 steps
- [Phase 101]: 101-16: the account slot is taken right before every request to the location service; a repeat after a 401 needs a slot of its own, else the send ends as http_401
- [Phase 101]: 101-16: no redirect of the location service is followed; a 3xx is the failure code redirect, no refusal
- [Phase 101]: 101-17: the position route refuses no request for a missing content-length (no 411); the body is counted while read, 413 past 1000 bytes, 408 after 2 seconds
- [Phase 101]: 101-17: an accepted position without the gate's three ids is answered unavailable and relays nothing
- [Phase 101]: 101-18: the phone gives up as unavailable after 60 s without a usable fix or with a held fix older than 60 s; errors of a hidden page are not counted
- [Phase 101]: 101-18: a state report is repeated at the send pace until the route answers accepted; a usable fix or a later failure drops an out-of-date one
- [Phase 101]: 101-19: new phone state waiting; two refused sends in a row leave sharing, and a wait after them reads waiting, not sharing (decision 3 conflicted with must-have 3)
- [Phase 101]: 101-19: the first-fix minute runs again when the watch is registered again after a refusal (ordered addition); the permanent stop is kept per trip token
- [Phase 101]: 101-20: not_shared follows gps_phone_state alone; the time of the phone state is no longer read by the office
- [Phase 101]: 101-20: 'none for N min' counts from the latest of the last delivery, EN_ROUTE and the current assignment's start (provisional)
- [Phase 101]: 101-21: the driver status region is mounted, empty, whenever position sharing is possible for the trip, so its first sentence is announced
- [Phase 101]: 101-21 (orchestrator addition): after a refusal of Location a silent watch keeps denied; only a delivered fix turns it into unavailable
- [Phase 101]: 101-22: the owner's check counts status OK in any letter case as accepted, like the site; secrets are blanked in any case, also in JSON form, longest first (provisional)
- [Phase 101]: 101-22: --read-only asks for no typed word; the transaction id goes to GNet in the address of the read request, so only the id may be passed as the first argument (provisional)
- [Phase 101]: 101-23: owner page follows the code after the review; deploy-day check of the position address is 200, not 408 or 413 (no 411)
- [Phase 101]: 101-23: one new owner question (item 39): a sentence of its own about Precise Location; provisionally none. Plan 101-11 stays on hold (37 smoke steps, ten columns)
- [Phase 102]: 102-01: run procedure frame and its consistency test; step 0 may set En Route from the office because the driver's On my way opens only about 2 h before pickup
- [Phase 102]: 102-01: robot assumptions are RB-01..RB-18 in appendix A of the procedure; next free number RB-19
- [Phase 102]: 102-02: the records of the live steps are empty templates with fixed key lines; the gate file 102-DEPLOY-GATE.md opens the first robot run and only Task 3 of plan 102-08 writes gate=open
- [Phase 102]: 102-02: CERT-03 stays open until GNet's sign-off is quoted in 102-SIGNOFF.md (plan 102-12)
- [Phase 102]: FI-17 can be shown on a robot reservation: the office status En Route starts position sharing on an open driver trip screen; only On my way is time-locked
- [Phase 102]: A booking is Assigned as soon as the office assigns; the procedure does not ask the driver to Accept
- [Phase 102]: FI-16 delivery is proven by the exchange log row Details update; the corrected CLOSE stays outside the graded robot case (RB-19)
- [Phase 102]: 102-04: update and cancel cases need the test driver's Accept (else no change or cancel notice); a cancelled booking is hidden from the Future list, so the procedure uses the period All
- [Phase 102]: 102-04: Phase 97 decline and step-skip checks run on separate robot reservations after the graded report; evidence for FI-13 (ASSIGNED block) and FI-17 (position line) exists only at that moment
- [Phase 102]: 102-05: FI-8 proof is a second-sender row whose account number differs from every robot row; the robot already has two records
- [Phase 102]: 102-05: a purge of more than 500 removable reservations is blocked as a whole, so the procedure says stop, not rerun; plan 102-13 step 6 is wrong
- [Phase 102]: [102-06] The run procedure is complete (S0-S14); findings for the owner are F-01 to F-36, nothing built for any
- [Phase 102]: [102-06] A real partner marked as test by mistake: stop and confirm the record first, then switch off and restore (S14); a restore blocked by an assigned test driver is F-36
- [Phase 102]: 102-07: every choice on the Phase 102 owner page is provisional and no answer line is filled; the live steps wait for the owner's answers
- [Phase 102]: 102-07: questions 11 to 19 for GNet stand on the Phase 102 owner page; where the Phase 98, 99 and 101 pages differ from the run procedure, the procedure wins

### Brownfield phases (pre-GSD, completed)

- Phase 47: DB migration — vehicle map
- Phase 51: Admin UI badge
- Phase 52: Extended booking statuses
- Phase 53: Driver assignment UI

### v1.0 (shipped)

- Phases 54–56: SEO Blog — MDX pipeline, /blog UI, article migration + 301s

### v2.0 (shipped, Phases 57-61)

- Phase 57: Customer Auth Foundation — AUTH-01..07, ACCT-04
- Phase 58: Sign-in UI + Account Dashboard — NAV-01,02, ACCT-01,02,03
- Phase 59: Booking Flow Redesign (Blacklane) — BOOK-01..05, TRACK-01,02,03,05
- Phase 60: Auth-in-Checkout + Guest Path — BOOK-06,07,08, TRACK-04
- Phase 61: Analytics Preservation & E2E Verify — TRACK-01..05 (verification)
- Execution: 57 → (58 ∥ 59) → 60 → 61

### v2.1 roadmap (Phases 62-64, shipped)

- Phase 62: Abandoned & Unpaid Booking Capture — ABND-01..06
- Phase 63: Admin Booking Editing + Change Notification — AEDIT-01..07
- Phase 64: Admin-Created Bookings with Payment Link — ANEW-01..05
- Execution: 62 → (63 ∥ 64)

### v2.2 roadmap (Phases 65-67)

- Phase 65: Dispatch — Future-First Bookings List — DISP-01..04
- Phase 66: Driver Trip Portal — Permanent Link & Trip Sheet — DTRIP-01, DTRIP-02, DTRIP-07, DTRIP-08
- Phase 67: Driver Trip Portal — Status Marking, Notes & Admin Visibility — DTRIP-03, DTRIP-04, DTRIP-05, DTRIP-06
- Execution: (65 ∥ 66) → 67

### v3.0 roadmap (Phases 68-75, shipped 2026-09-27)

- Milestone: Site Internationalization — EN at root (unchanged URLs), 6 locales under subpaths (RU/ES/FR/AR/HI/ZH), full-site scope, AI-only translation. Stack: next-intl + app/[locale] (`localePrefix: 'as-needed'`).
- Phase 68: i18n Foundation & Routing — I18N-01/02/03/04 (risk-first: middleware composition + route-tree move under [locale], EN unchanged)
- Phase 69: String Externalization — UI Chrome — STR-01
- Phase 70: String Externalization — Booking & Account — STR-02
- Phase 71: Content Externalization — Marketing & SEO Pages — CNT-01/02/03 (may split 71a/71b)
- Phase 72: AI Translation Pipeline & Catalogs — TR-01/02 (RU/ES/FR)
- Phase 73: Non-Latin & RTL Infra (AR, HI, ZH) — RTL-01, FONT-01, TR-02
- Phase 74: SEO — hreflang/metadata/sitemap/JSON-LD/switcher — SEO-01/02/03/04, UX-01/02
- Phase 75: E2E Verification & Launch — VER-01
- Proposed execution: 68 → 69 → 70 → 71 → 72 → 73 → 74 → 75 (69∥70 after 68; 71/72 pipeline can overlap)

### v4.0 roadmap (Phases 76-85, planning)

- Milestone: Helpdesk + CRM — self-hosted Chatwoot (omnichannel inbox) + EspoCRM (B2B CRM) on a new Hostinger VPS, two-way linked to production; Supabase stays source of truth for bookings/customers; public site never depends on VPS uptime.
- Phase 76: VPS Infrastructure — INFRA-01..05 (foundation: Docker/Caddy/TLS, backups+restore drill, independent alerting, OS/app upgrade runbook, VPS-offline resilience proof)
- Phase 77: Chatwoot Deployment + Core Channels — INBOX-01..06, OPS-01/02 (email, widget, Telegram, native reports, canned responses, automation)
- Phase 78: WhatsApp Cloud API Channel (Dedicated Number) — WA-01..03 (own phase: highest business risk, Meta verification lead time)
- Phase 79: Instagram + Facebook Channels — SOC-01/02 (after WhatsApp per blast-radius sequencing)
- Phase 80: EspoCRM Deployment + Core Entities — CRM-01..05 (parallel to 77-79, only needs Phase 76)
- Phase 81: Lead Capture (Site Forms → Supabase + EspoCRM) — LEAD-01..05
- Phase 82: Site ↔ CRM/Chatwoot Sync Foundation — SYNC-01..05, GDPR-01/02 (outbox/identity/backfill/outbox-health/erasure — the hard-engineering dependency root)
- Phase 83: CRM/Chatwoot → Site Webhooks — HOOK-01..04 (security: HMAC verification, echo-loop prevention)
- Phase 84: Chatwoot Dashboard App — PANEL-01/02 (security: postMessage/frame-ancestors, CVE-2025-12245; sequenced last among integration phases)
- Phase 85: Statistics — STAT-01..03 (needs 80/81/82 data)
- Proposed execution: 76 → (77 ∥ 80) → 78 → 79 (Meta verification for 78 can start early/in parallel with 76-77); 80 → 81 → 82 (needs 77+80+81) → 83 → 84; 85 after 80/81/82

### v5.0 roadmap (Phases 86-93, planning)

- Milestone: Payments, Quotes & Day Trips — card-on-file holds with capture on completion, cash with card guarantee, multi-trip quotes with deposits, admin kanban/calendar/theme, driver status sync, multi-stop transfers with waiting fees, bookable day trips. Zero new runtime dependencies expected; Stripe SDK stays at 21.0.1.
- Phase 86: Admin Shell — ADM-01..03 (sidebar, light theme via cookie + `.theme-light`, hex -> token codemod + ban test)
- Phase 87: Status Service & Driver Step Flow — PAYF-02, DRV-01..05 (extract `advanceBookingStatus()`, `on_board` / `no_show`, `booking_status_log`, strict single-step driver flow, idempotent GNet push; migration 084; security)
- Phase 88: Card on File & Scheduled Holds — PAYF-01, PAYF-03, PAYF-04, PAYF-05, HOLD-01..05, HOLD-07, MAIL-01 (SetupIntent + consent, `payment_state` machine + ledger, payment-tick scheduler, capture fallback, webhook split, owner webhook script, flag + canary; migration 085; security; research first)
- Phase 89: Cancellation Policy, Cash Guarantee & No-Show — HOLD-06, CANC-01/02, CASH-01..04 (policy thresholds in admin, cash mode, operator-confirmed no-show charge, 7-locale wording, LEGAL GATE before public go-live; migration 086; security)
- Phase 90: Dispatch Views — DISP-01..05 (extract `BookingDetailPanel`, kanban via `UI_TRANSITIONS`, Prague-time calendar, polling refresh)
- Phase 91: Multi-Stop Transfers, Airport Pickup & Waiting Fees — STOP-01..05, EXTRA-01 (`booking_stops`, server-side distance recompute, per-stop waiting, landing vs pickup, extra charge to saved card; migration 087; security; research first)
- Phase 92: Quotes — QUOTE-01..07 (builder, `/quote/[token]`, versions, deposit, remainder methods, quote -> bookings, PDF; migration 088; security; research first)
- Phase 93: Day Trips & Custom Tours — TRIP-01..07 (catalogue in 7 locales, per-car-class prices in admin, booking with payment modes, custom-tour lead -> quote; migrations 089-090; research first)
- Execution: 86 -> 87 -> 88 -> 89 -> 90 -> 91 -> 92 -> 93 (86 and 87 may overlap). In parallel with 86-87 (owner): Stripe test-mode scripts and counsel review of mandate / cancellation / no-show wording.

### v6.0 roadmap (Phases 95-102, planning)

- Milestone: GNet Farm In Certification — the Integration Robot report (dashboard.grdd.net) must carry no failure, warning or "needs review" item that is ours to fix, and a real pilot trip with a partner on another platform is graded. Baseline report 0494892c (2026-12-14): 79 blocking checks passed, 0 failed, 11 need review, 14 not run.
- Phase 95: Reliable Intake & Partner Mapping — RECV-01, RECV-02, RECV-03, MAP-01, MAP-02 (idempotent NEW, 3 s answer, pickup local time, vehicle mapping and partner accounts in the admin; ships the whole database change set, migrations 104+; security)
- Phase 96: Reservation Content — Passengers, Addresses, Stops & Notes — RECV-04, RECV-05, RECV-06, RECV-07, NOTE-01, NOTE-02
- Phase 97: Reliable Status Delivery — STAT-01, STAT-02, STAT-03, STAT-09, STAT-10 (order, nothing after the end, price on confirm, REJECT, visible and retried failures)
- Phase 98: Chauffeur, Vehicle & Closing Charges — STAT-04, STAT-05, STAT-06, STAT-07 (fleet directory, charge lines, driver/vehicle change)
- Phase 99: Partner Updates & Cancellations — CHG-01, CHG-02, CHG-03 (security)
- Phase 100: Certification Tooling & Evidence — CERT-01, CERT-02 (test flag, purge command, evidence view, exchange log; security)
- Phase 101: Driver GPS to GNet — STAT-08 (security; warning-only, cuttable; research first)
- Phase 102: Certification Run & Pilot — CERT-03 (robot re-run, FI-8 second sender, LV-1 pilot, GNet sign-off; external dependency on GNet)
- Execution: 95 -> 96 -> 97 -> 98 -> 99 -> 100 -> 101 -> 102 (96 and 97 may overlap after 95). Zero new runtime dependencies expected.

### v7.0 roadmap (Phases 103-107.1, planning)

- Milestone: Mobile App (App Store + Google Play) — driver app for iOS and Android over a new bearer-only `/api/driver/v1/*`; the web cabinet keeps working unchanged.
- Phase 103: Store Accounts & App Foundation — FND-01..06 (repo isolation in the same commit as the app folder; signed builds on real phones)
- Phase 104: Driver API — API-01..09 (security; reviewer demo login; migration 126; also the position route APP-12 needs)
- Phase 105: Driver App Core — APP-01..12
- Phase 106: Alerts (release 1) — PUSH-01..07 (security)
- Phase 107: Beta, Review & Release 1 — REL-01..06 (submit about 1 March 2027; no background location)
- Phase 107.1: Position with the Phone Locked & Work Without Signal (release 2) — BG-01..05
- Execution: 103 -> 104 -> 105 -> 106 -> 107 -> 107.1 (server half of 106 may run beside 105; v8.0 starts at the first submission and may overlap 107.1).

### Key i18n grounding (verify during /gsd-plan-phase 68)

- `middleware.ts` is a single default export doing CSP nonce (`buildCsp`) + Supabase `updateSession` + CSRF Origin-guard; broad matcher. next-intl locale-middleware must be COMPOSED into this chain, not replace it — highest-risk item.
- `lib/seo.ts::getAlternates()` already returns `{ canonical, languages }` and is designed to extend to N locales; `app/sitemap.ts` already emits `alternates.languages` (currently en/x-default only).
- Content is hardcoded prose inline in each `app/routes/<slug>/page.tsx` (inclusions, dayTripConfigurations, FAQ, hero, per-page generateMetadata). `lib/routes.ts` is the hub data-layer only. Blog = `content/blog/*.mdx` (10) + 3 legacy JSX.
- Fonts: next/font Fraunces + Inter (self-hosted); no `dir=` handling anywhere. RTL audit ≈ 42 files / ~50 physical-direction Tailwind class occurrences.
- Do NOT localize: `app/admin/*`, `app/api/*`, `app/auth/*`, `app/driver/*` — stay at root, off the [locale] tree.
- `next.config.ts` has a `/cs → /` redirect (CS not in v3.0 scope — leave it); ensure new locale prefixes are not caught by any catch-all.

### Roadmap Evolution

- 2026-12-16: Backlog 999.13 (invoices), 999.14 (client email when the driver accepts), 999.15 (name sign on a tablet) added from the Phase 96 discussion; Phase 98 planning notes extended (vehicle separate from driver, stop time as a closing line)

- Phase 94 added (2026-11-03): Driver Cabinet — driver login, ride list, offers, profile; after Phase 93 (deferred from Phase 87 discussion)
- Milestone v6.0 roadmap created (2026-12-14): Phases 95-102 (GNet Farm In Certification); Phases 78 and 79 stay parked in the Backlog

- 2026-12-26: Milestone v7.0 roadmap created: Phases 103-107 and 107.1; Phase 108 onwards stays reserved for v8.0 Events

### Pending Todos

None yet.

### Blockers/Concerns

- Apple Sign In via Supabase has fiddly setup (Service ID, key, return URLs) — confirm config during a future OAuth-config phase.
- Next migration number is **058** (057_security_rls_hardening.sql is the latest). Phase 66 will likely need a schema change for the permanent driver trip-link token — extend `driver_assignments` (or add a sibling table) rather than replace its existing single-use `token`/`token_expires_at` columns, since accept/decline (DTRIP-07) must keep working unchanged.
- Brownfield findings relevant to v2.2 (verify during `/gsd-plan-phase 65` and `/gsd-plan-phase 66`):
  - `GET /api/admin/bookings` → `admin_search_bookings` RPC currently defaults to an empty date range (shows all bookings). Phase 65 changes this client/server-side default to future-only; KPI counters already pass explicit date ranges so should be unaffected by the change, but must be re-verified once the default filter ships (DISP-04).
  - `driver_assignments` (booking_id, driver_id, status, token, token_expires_at) is a SINGLE-USE EXPIRING token today, created by `POST /api/admin/bookings/[id]/assign`; driver responds at `app/driver/response/page.tsx` → `POST /api/driver/respond`. Phase 66's permanent trip-link token is a distinct, longer-lived credential that must coexist with this token, not replace it.
  - Booking status machine lives in `lib/booking-transitions.ts` (`VALID_TRANSITIONS`) and GNet push in `lib/gnet-client.ts` (`pushGnetStatus`). Phase 67's trip-progress field must NOT hook into either — DTRIP-04 requires it to be a fully separate column with no transition validation and no GNet call.
- Anthropic API credit is empty (checked 2026-09-24). All 282 content locale files are genuinely translated (identical to EN), so the old 73-11 gap is closed. The `i18n Translate` GitHub workflow is DISABLED (gh workflow disable) — new EN strings are translated in-session until credit is topped up; the translation manifest may be out of sync for hand-translated keys (a future pipeline run would re-translate them).
- [Phase 75 input] Known EN leaks on localized pages (found 2026-09-24, not yet translated): /book "How it works" steps (app/[locale]/book/page.tsx), /book/multi-day "Example itineraries" section (EXAMPLES const + headings), /services/airport-transfer booking block ("Book your chauffeur now", bullet list), CorporateForm notes placeholder, /book hero ("Your transfer, confirmed in seconds.", "Instant booking"). Phase 75 VER-01 "no EN leakage" needs a systematic hardcoded-EN audit, not just these.
- [Phase 75 input] Responsive overflow audit script (Playwright, 7 locales x 21 pages x 320/375/768/1024/1280) returned 0 issues on 2026-09-24 — reuse it as a Phase 75 regression check.
- [Phase 74] T-74-07 class: never add a blanket file-extension exclusion to the middleware matcher that can match protected prefixes (api/admin/driver/auth/account) — see tests/middleware-matcher.test.ts.
- 75-04: Meta Pixel never fires on production -- NEXT_PUBLIC_META_PIXEL_ID/META_PIXEL_ID env var has a trailing newline breaking the fbq init script syntax; needs human re-entry in Vercel dashboard + redeploy (WINDOWS.md #15)
- 75-08: no worktree isolation on this repo — an external concurrent git checkout (fix/payment-link-pi-succeeded) moved HEAD mid-plan and stranded a commit off main; recovered via cherry-pick (no data lost). Future sequential plans on this repo should verify 'git branch --show-current' before every commit, not just at plan start.
- Phase 76 complete 2026-09-28 (verification passed 5/5). Open housekeeping only (76-OWNER-ACTIONS.md §E): rotate B2 master key, delete B2 key "crm", confirm Lifecycle 30d, revoke Hostinger + Hetzner API tokens. Privacy policy must list Backblaze (US) before the Phase 77 widget launch. Confirm VPS hostname stays prestigo-vps after the next reboot (cloud-init preserve_hostname fix unproven until then).
- Phase 77 paused on owner actions: 77-06 T2 Telegram bot, 77-07 T1 Chatwoot API token, 77-11 T1 D-14 decision, 77-12 T1 launch decision
- Phase 77 paused 2026-09-29: owner to connect Email info@/bookings@ inboxes in Chatwoot (77-11 T2); 77-09 executor branch worktree-agent-af1de82dcaea8c53e may need merge; 77-12 launch decision pending
- [v5.0] Legal gate: card mandate / consent text, tiered cancellation schedule, no-show clause, withdrawal-exemption disclosure, VAT documents for deposits and day-trip classification need Czech counsel or ČOI review before Phase 89 ships; the PAYF-05 flag keeps payments owner-only until then.
- [v5.0] `.env.local` Stripe test key is a dead placeholder: use owner-run scripts (PAYF-04) and a canary booking; hold expiry cannot be simulated with test cards, so mock the `canceled` branch.
- [v5.0] Open owner decisions before planning: Phase 87 (`on_board` as real status, `no_show` terminal + lead/stats/Chatwoot mapping, GNet statuses to push), Phase 88 (72 h lead, ~6-day on-session cutoff, multi-day quote handling), Phase 89 (no-show wait thresholds).
- [v5.0] QStash free-plan schedule quota is unverified (sources conflict) — if unavailable, the daily Vercel cron backstop must still place holds, just later. Existing debts surfaced by research: QStash 2 h reminder skips bookings more than 7 days out, CZK/EUR rate drift (WR-03), stale payment-link deactivation (CR-02); `charge.refunded` status guard is fixed in Phase 88, the rest stay in backlog.
- [v6.0] GNet externals: FI-8 (second test sender) and LV-1 (pilot trip) wait on GNet; requested by email to support@grdd.net on 2026-12-14, no answer yet. Only Phase 102 depends on them.
- [v6.0] The `gnettest` robot bookings stay in production data until certification passes (owner decision 2026-12-14); until the Phase 100 test flag lands nothing separates them from real bookings.
- [v6.0] The GNet status push signs in with the Core login `legacy` token because getToken2 answers "Unauthorized" for the production GNET_UID/GNET_PW; an email 2FA on that login would break it, which is why STAT-10 (Phase 97) raises an operator alert on a sign-in failure.
- Phase 99: plan 99-11 is open (decision=hold); migrations 116 and 117 are not applied, so the code is not deployed and every robot step and device check in 99-OWNER-ACTIONS.md waits
- [v7.0] Before Phase 103: owner checks both store accounts (agreements, organisation and trader status, Apple membership expiry, seller and app name).
- [v7.0] Before Phase 106: who gets the "alert not seen" warning, how and after how many minutes; reminder times. Before Phase 107: the go / no-go date for the May event; whether subcontractor drivers install the app.
- [v7.0] Not proven yet: locked-screen position without "Always" permission (spike in Phase 103, decides Phase 107.1); how a store reviewer reaches the position prompt on a demo ride (Phase 104); Czech rules on monitoring drivers' location (ask a lawyer or DPO).

## Deferred Items

Items acknowledged and deferred at milestone v6.0 close on 2026-12-25 (override close by the owner: "закрой милистоун с незакрытыми фазами"):

| Category | Item | Status | Deferred At | Milestone |
|----------|------|--------|-------------|-----------|
| uat_gap | Phase 99: 99-UAT.md | testing, 13 pending scenarios | 2026-12-25 | v6.0 |
| uat_gap | Phase 100: 100-UAT.md | testing, 8 pending scenarios | 2026-12-25 | v6.0 |
| verification_gap | Phase 99: 99-VERIFICATION.md | human_needed | 2026-12-25 | v6.0 |
| verification_gap | Phase 100: 100-VERIFICATION.md | human_needed | 2026-12-25 | v6.0 |
| verification_gap | Phase 101: 101-VERIFICATION.md | human_needed | 2026-12-25 | v6.0 |
| deferred_item | Phase 95: plan 95-13, test timeouts under full-suite load | open | 2026-12-25 | v6.0 |
| deferred_item | Phase 98: plan 98-16, two BookingsTable cancel-dialog tests | open | 2026-12-25 | v6.0 |
| deferred_item | Phase 99: plan 99-01, booking-status-migration test cannot load | open | 2026-12-25 | v6.0 |
| deferred_item | Phase 99: plan 99-05, six email-policy-block / stripe-webhook tests | open | 2026-12-25 | v6.0 |
| deferred_item | Phase 99: plan 99-06, two BookingsTable cancel-dialog tests | open | 2026-12-25 | v6.0 |

Phase 102 (Certification Run & Pilot) closed unfinished: 7 of 13 plans done, parked in Backlog 999.16.

Items acknowledged and deferred at milestone v2.0 close on 2026-06-18:

| Category | Item | Status | Reason |
|----------|------|--------|--------|
| uat_gap | Phase 53: 53-HUMAN-UAT.md | passed (0 pending) | Pre-v2.0 phase, all tests passed |
| verification_gap | Phase 55: 55-VERIFICATION.md | human_needed | 5/5 truths verified; runtime checks (404, sitemap) require live env |
| verification_gap | Phase 56: 56-VERIFICATION.md | human_needed | 11/11 truths verified; Google Rich Results Test requires third-party tool |
| verification_gap | Phase 57: 57-VERIFICATION.md | human_needed | 8/8 truths verified; OAuth/OTP live round-trips require third-party auth |
| verification_gap | Phase 58: 58-VERIFICATION.md | human_needed | 9/9 truths verified; all requirements satisfied per UAT/SECURITY/VALIDATION |
| verification_gap | Phase 59: 59-VERIFICATION.md | human_needed | 9/9 truths verified; all requirements satisfied per UAT 7/7 |

v2.1 deferred to v2 (per REQUIREMENTS.md):

| Category | Item | Reason |
|----------|------|--------|
| v2 | FOLLOW-01: Automatic reminder email after N hours unpaid | Deferred — follow-up automation, not core payment recovery |
| v2 | FOLLOW-02: Audit log of admin edits per booking | Deferred — nice-to-have, not blocking operator workflow |

Items acknowledged and deferred at milestone v2.1 close on 2026-08-25 (8 newly acknowledged, 0 carried forward):

| Category | Item | Status | Deferred At | Milestone |
|----------|------|--------|-------------|-----------|
| deferred_items | Phase 63: deferred-items.md — pre-existing tests/admin-bookings.test.ts mock failures | acknowledged | 2026-08-25 | v2.1 |
| uat_gaps | Phase 64: 64-UAT.md | partial (0 pending) | 2026-08-25 | v2.1 |
| uat_gaps | Phase 53: 53-HUMAN-UAT.md (archived v2.0) | passed | 2026-08-25 | v2.1 |
| verification_gaps | Phase 55: 55-VERIFICATION.md (archived v2.0) | human_needed | 2026-08-25 | v2.1 |
| verification_gaps | Phase 56: 56-VERIFICATION.md (archived v2.0) | human_needed | 2026-08-25 | v2.1 |
| verification_gaps | Phase 57: 57-VERIFICATION.md (archived v2.0) | human_needed | 2026-08-25 | v2.1 |
| verification_gaps | Phase 58: 58-VERIFICATION.md (archived v2.0) | human_needed | 2026-08-25 | v2.1 |
| verification_gaps | Phase 59: 59-VERIFICATION.md (archived v2.0) | human_needed | 2026-08-25 | v2.1 |

v2.1 carried-forward items now tracked as v2.2 Active requirements (per PROJECT.md/REQUIREMENTS.md): FOLLOW-01, CR-02 follow-up, Nyquist validation gap (62/63/64), red test baseline, AUTH-02/03 OAuth config, BOOK-06 — none scheduled into the v2.2 roadmap (Phases 65-67 cover only DISP-*/DTRIP-*); remain candidates for a future milestone.

Items acknowledged and deferred at milestone v3.0 close on 2026-09-27 (4 newly acknowledged, 8 carried forward):

| Category | Item | Status | Deferred At | Milestone |
|----------|------|--------|-------------|-----------|
| deferred_items | Phase 71: deferred-items.md — worktree-local node_modules breaks 5 next-intl/server test files | acknowledged | 2026-09-27 | v3.0 |
| deferred_items | Phase 75: deferred-items.md — 75-20 production QA sweep (localized emails/confirmation page, allowlist gaps, /ru/fleet overflow, byline dates, RU/AR signed-in path) | acknowledged | 2026-09-27 | v3.0 |
| deferred_items | Phase 75: deferred-items.md — 75-30 (GAP-1 RU/AR signed-in path, catalog residual inventory, Uber-comparison FAQ) | acknowledged | 2026-09-27 | v3.0 |
| deferred_items | Phase 75: deferred-items.md — 75-36 (WR-06, IN-01..IN-05, share-meta notes) | acknowledged | 2026-09-27 | v3.0 |
| deferred_items | Phase 75: deferred-items.md — 75-13 ArticleByline Link | resolved (75-14) | 2026-09-27 | v3.0 |

Owner decision: all v3.0 tech debt deferred until Anthropic API credits are topped up — see ROADMAP.md `## Backlog` 999.1–999.8.

Items acknowledged and deferred at milestone v5.0 close on 2026-12-03 (2 newly acknowledged, 12 carried forward):

| Category | Item | Status | Deferred At | Milestone |
|----------|------|--------|-------------|-----------|
| verification_gaps | Phase 89: 89-VERIFICATION.md — live items D2–D13 deferred by owner | human_needed | 2026-12-03 | v5.0 |
| deferred_items | Phase 92: deferred-items.md — 92-28 zh-hant blog sync lags the branch; lib/lastmod.ts broad Turbopack pattern | acknowledged | 2026-12-03 | v5.0 |

## Session Continuity

Last session: 2026-12-26T03:28:47.000Z
Stopped at: v7.0 roadmap created, awaiting owner approval
Resume file: None

## Performance Metrics

| Phase | Plan | Duration | Notes |
|-------|------|----------|-------|
| Phase 57 P02 | 629 | 3 tasks | 9 files |
| Phase 58 P01 | 322 | 2 tasks | 4 files |
| Phase 58 P02 | 45min | 3 tasks | 3 files |
| Phase 58 P03 | 5min | 2 tasks | 1 file |
| Phase 58 P04 | 2min | 2 tasks | 3 files |
| Phase Phase 58 PP05 | 7min | 4 tasks | 4 files |
| Phase 59 P02 | 3min | 3 tasks | 4 files |
| Phase 59-booking-flow-redesign-blacklane P01 | 30min | 2 tasks | 13 files |
| Phase 59-booking-flow-redesign-blacklane P03 | 10min | 3 tasks | 6 files |
| Phase 59-booking-flow-redesign-blacklane P04 | 8min | 2 tasks | 3 files |
**Per-Plan Metrics:**

| Plan | Duration | Tasks | Files |
|------|----------|-------|-------|
| Phase 62 P02 | 45min | 2 tasks | 8 files |
| Phase 62 P03 | 25min | 2 tasks | 7 files |
| Phase 63 P01 | 15min | 3 tasks | 4 files |
| Phase 63 P02 | 10min | 2 tasks | 3 files |
| Phase 63 P03 | 15min | 2 tasks | 2 files |
| Phase 63 P04 | 12min | 2 tasks | 2 files |
| Phase 63 P05 | ~15min | 2 tasks | 1 files |
| Phase 64 P01 | 30min | 2 tasks | 10 files |
| Phase 64 P02 | 20min | 2 tasks | 5 files |
| Phase 64 P03 | 15min | 2 tasks | 2 files |
| Phase 65 P01 | 52min | 3 tasks | 4 files |
| Phase 65 P02 | 7min | 2 tasks | 4 files |
| Phase 65 P03 | 4min | 2 tasks | 4 files |
| Phase 65 P04 | 15min | 2 tasks | 4 files |
| Phase 66 P01 | ~7min | 4 tasks | 6 files |
| Phase 66 P02 | 5min | 3 tasks | 6 files |
| Phase 68 P01 | 55min | 2 tasks | 118 files |
| Phase 68 P02 | ~19min | 3 tasks | 6 files |
| Phase 69 P01 | 15min | 3 tasks | 16 files |
| Phase 69 P02 | 11min | 2 tasks | 10 files |
| Phase 69 P03 | 22min | 2 tasks | 12 files |
| Phase 69 P04 | 25min | 2 tasks | 9 files |
| Phase 69 P05 | 20min | 2 tasks | 11 files |
| Phase 70 P01 | 5min | 3 tasks | 10 files |
| Phase 70 P03 | 22min | 3 tasks | 24 files |
| Phase 70 P04 | 4min | 3 tasks | 15 files |
| Phase 70 P05 | 6min | 3 tasks | 16 files |
| Phase 70 P07 | 20min | 3 tasks | 12 files |
| Phase 70 P08 | 15min | 3 tasks | 15 files |
| Phase 72 P01 | 55min | 3 tasks | 12 files |
| Phase 72 P02 | 20min | 2 tasks | 6 files |
| Phase 72 P03 | 16min | 3 tasks | 7 files |
| Phase 72 P04 | ~60min (Task1 55min + Task3 5min continuation) | 3 tasks | 2 files |
| Phase 73 P01 | 17min | 3 tasks | 10 files |
| Phase 73 P03 | 15min | 3 tasks | 5 files |
| Phase 73 P04 | 15min | 3 tasks | 31 files |
| Phase 73 P05 | ~10min | 2 tasks | 3 files |
| Phase 73 P06 | 45min | 3 tasks | 4 files |
| Phase 73 P07 | 10min | 3 tasks | 2 files |
| Phase 73 P08 | 25min | 3 tasks | 5 files |
| Phase 73 P10 | ~3min | 2 tasks | 4 files |
| Phase 73 P11 | 20min | 3 tasks | 11 files |
| Phase 73 P09 | ~15min | 2 tasks | 32 files |
| Phase 73 P13 | 30min | 2 tasks | 32 files |
| Phase 73 P14 | 20min | 2 tasks | 3 files |
| Phase 75 P01 | 45min | 3 tasks | 8 files |
| Phase 75 P02 | 48min | 2 tasks | 8 files |
| Phase 75 P03 | 30min | 2 tasks | 1 files |
| Phase 75 P04 | 40min | 3 tasks | 11 files |
| Phase 75 P06 | 16min | 2 tasks | 11 files |
| Phase 75-e2e-verification-launch P07 | 25min | 2 tasks | 11 files |
| Phase 75 P08 | 20min | 2 tasks | 11 files |
| Phase 76 P02 | 39min | 2 tasks | 3 files |
| Phase 76 P03 | 35min | 2 tasks | 6 files |
| Phase 76 P04 | ~2h20m | 3 tasks | 9 files |
| Phase 76 P05 | 50min | 2 tasks | 7 files |
| Phase 76 P06 | ~35min | 2 tasks | 8 files |
| Phase 76 P08 | 32min | 2 tasks | 9 files |
| Phase 76 P06 | ~40min (continuation) | 3 tasks | 5 files |
| Phase 76 P07 | 20min | 1 tasks | 2 files |
| Phase 76 P09 | 49min | 4 tasks | 3 files |
| Phase 95 P14 | 5min | 2 tasks | 2 files |
| Phase 95 P01 | ~15min | 2 tasks | 4 files |
| Phase 95 P02 | 12min | 2 tasks | 4 files |
| Phase 95 P04 | 25min | 3 tasks | 7 files |
| Phase 95 P05 | 10min | 2 tasks | 5 files |
| Phase 95 P06 | 10min | 2 tasks | 9 files |
| Phase 95 P03 | 3 min | 2 tasks | 5 files |
| Phase 95 P09 | 5 min | 3 tasks | 9 files |
| Phase 95 P10 | 12 min | 3 tasks | 5 files |
| Phase 95 P11 | 25 min | 2 tasks | 7 files |
| Phase 95 P08 | 25 min | 3 tasks | 8 files |
| Phase 95 P12 | 20 min | 3 tasks | 8 files |
| Phase 95 P13 | 40min | 3 tasks | 8 files |
| Phase 96 P01 | 12min | 3 tasks | 4 files |
| Phase 96 P02 | 15min | 3 tasks | 5 files |
| Phase 96 P03 | 8 min | 2 tasks | 2 files |
| Phase 96 P04 | 10min | 2 tasks | 4 files |
| Phase 96 P05 | 20min | 3 tasks | 12 files |
| Phase 96 P07 | 25min | 3 tasks | 3 files |
| Phase 96 P08 | 25min | 3 tasks | 6 files |
| Phase 96 P09 | 20min | 2 tasks | 2 files |
| Phase 96 P96-10 | 4 min | 3 tasks | 8 files |
| Phase 96 P11 | 25min | 2 tasks | 6 files |
| Phase 96 P12 | 15min | 2 tasks | 4 files |
| Phase 96 P13 | 9 min | 2 tasks | 2 files |
| Phase 96 P15 | 6 min | 2 tasks | 4 files |
| Phase 96 P16 | 8 min | 3 tasks | 8 files |
| Phase 96 P17 | 25min | 2 tasks | 7 files |
| Phase 96 P18 | 12min | 2 tasks | 6 files |
| Phase 96 P19 | 25min | 3 tasks | 4 files |
| Phase 96 P20 | 20min | 3 tasks | 9 files |
| Phase 96 P21 | 15min | 3 tasks | 8 files |
| Phase 96 P22 | 12min | 2 tasks | 2 files |
| Phase 96 P96-23 | 35min | 3 tasks | 8 files |
| Phase 97 P01 | 45min | 3 tasks | 3 files |
| Phase 97 P02 | 5min | 3 tasks | 6 files |
| Phase 97 P12 | 15min | 2 tasks | 8 files |
| Phase 97 P04 | 40min | 2 tasks | 4 files |
| Phase 97 P05 | 25min | 3 tasks | 7 files |
| Phase 97 P06 | 25min | 2 tasks | 8 files |
| Phase 97 P11 | 20min | 2 tasks | 4 files |
| Phase 97 P07 | 25min | 3 tasks | 7 files |
| Phase 97 P08 | 25min | 3 tasks | 10 files |
| Phase 97 P09 | 25min | 3 tasks | 7 files |
| Phase 97 P10 | 20min | 3 tasks | 6 files |
| Phase 97 P13 | 25min | 3 tasks | 6 files |
| Phase 97 P14 | 30min | 3 tasks | 13 files |
| Phase 97 P16 | 25min | 3 tasks | 9 files |
| Phase 97 P17 | 30min | 3 tasks | 9 files |
| Phase 98 P01 | 5 min | 3 tasks | 3 files |
| Phase 98 P02 | 12min | 3 tasks | 5 files |
| Phase 98 P03 | 7 min | 2 tasks | 4 files |
| Phase 98 P04 | 14min | 3 tasks | 9 files |
| Phase 98 P05 | 9 min | 3 tasks | 4 files |
| Phase 98 P06 | 12min | 3 tasks | 8 files |
| Phase 98 P07 | 12 min | 3 tasks | 11 files |
| Phase 98 P08 | 21 min | 3 tasks | 15 files |
| Phase 98 P09 | 6min | 2 tasks | 6 files |
| Phase 98 P15 | 9 min | 2 tasks | 8 files |
| Phase 98 P16 | 11 min | 3 tasks | 14 files |
| Phase 98 P10 | 28min | 3 tasks | 11 files |
| Phase 98 P11 | 25min | 3 tasks | 8 files |
| Phase 98 P12 | 8 min | 3 tasks | 8 files |
| Phase 98 P13 | 22min | 3 tasks | 9 files |
| Phase 98 P14 | 12min | 3 tasks | 10 files |
| Phase 98 P19 | 10min | 2 tasks | 4 files |
| Phase 98 P20 | ~15min | 2 tasks | 10 files |
| Phase 98 P21 | 10min | 2 tasks | 6 files |
| Phase 99 P01 | 8 min | 3 tasks | 3 files |
| Phase 99 P02 | 4 min | 3 tasks | 2 files |
| Phase 99 P03 | 3min | 2 tasks | 4 files |
| Phase 99 P04 | 8 min | 3 tasks | 3 files |
| Phase 99 P05 | 9 min | 2 tasks | 6 files |
| Phase 99 P06 | 6 min | 2 tasks | 6 files |
| Phase 99 P07 | 4 min | 2 tasks | 3 files |
| Phase 99 P08 | 6 min | 2 tasks | 7 files |
| Phase 99 P09 | 6min | 2 tasks | 6 files |
| Phase 99 P10 | 5min | 2 tasks | 5 files |
| Phase 99 P12 | 2min | 3 tasks | 1 files |
| Phase 99 P13 | 4min | 3 tasks | 3 files |
| Phase 99 P18 | 4 min | 2 tasks | 11 files |
| Phase 99 P14 | 5min | 2 tasks | 3 files |
| Phase 99 P20 | 4min | 2 tasks | 5 files |
| Phase 99 P15 | 5 min | 3 tasks | 7 files |
| Phase 99 P16 | 6min | 2 tasks | 8 files |
| Phase 99 P17 | 8 min | 3 tasks | 9 files |
| Phase Phase 99 PP19 | 6min | 3 tasks | 11 files |
| Phase 100 P01 | 5 min | 3 tasks | 2 files |
| Phase 100 P03 | 4min | 3 tasks | 5 files |
| Phase 100 P06 | 5 min | 3 tasks | 4 files |
| Phase 100 P07 | 2min | 2 tasks | 5 files |
| Phase 100 P08 | 4 min | 3 tasks | 4 files |
| Phase 100 P02 | 5 min | 3 tasks | 3 files |
| Phase 100 P04 | 5 min | 3 tasks | 2 files |
| Phase 100 P09 | 4 min | 3 tasks | 9 files |
| Phase 100 P10 | 5 min | 3 tasks | 6 files |
| Phase 100 P13 | 5min | 3 tasks | 4 files |
| Phase 100 P16 | 7 min | 3 tasks | 8 files |
| Phase 100 P20 | 3 min | 3 tasks | 9 files |
| Phase 100 P22 | 5 min | 3 tasks | 6 files |
| Phase 100 P05 | 7min | 3 tasks | 3 files |
| Phase 100 P11 | 4min | 3 tasks | 7 files |
| Phase 100 P12 | 5 min | 3 tasks | 6 files |
| Phase 100 P14 | 8 min | 3 tasks | 6 files |
| Phase 100 P17 | 6 min | 3 tasks | 9 files |
| Phase 100 P21 | 5 min | 3 tasks | 7 files |
| Phase 100 P23 | 4 min | 2 tasks | 3 files |
| Phase 100 P25 | 8 min | 3 tasks | 2 files |
| Phase 100 P15 | 9min | 3 tasks | 7 files |
| Phase 100 P18 | 5 min | 3 tasks | 7 files |
| Phase 100 P24 | 6 min | 2 tasks | 7 files |
| Phase 100 P19 | 3min | 2 tasks | 5 files |
| Phase 100 P28 | 4 min | 2 tasks | 7 files |
| Phase 100 P29 | 6min | 3 tasks | 4 files |
| Phase 100 P30 | 4 min | 2 tasks | 31 files |
| Phase 100 P43 | 4 min | 2 tasks | 5 files |
| Phase 100 P31 | 5 min | 3 tasks | 3 files |
| Phase 100 P32 | 7min | 3 tasks | 3 files |
| Phase 100 P33 | 7 min | 3 tasks | 2 files |
| Phase 100 P34 | 5min | 2 tasks | 3 files |
| Phase 100 P37 | 8 min | 3 tasks | 8 files |
| Phase 100 P35 | 9 min | 3 tasks | 6 files |
| Phase 100 P36 | 8 min | 3 tasks | 6 files |
| Phase 100 P38 | 13 min | 3 tasks | 8 files |
| Phase 100 P40 | 9 min | 3 tasks | 3 files |
| Phase 100 P41 | 5min | 2 tasks | 6 files |
| Phase 100 P39 | 5min | 3 tasks | 4 files |
| Phase 100 P42 | 8 min | 2 tasks | 9 files |
| Phase 100 P27 | 6min | 3 tasks | 2 files |
| Phase 101 P01 | 3 min | 2 tasks | 2 files |
| Phase 101 P02 | 6 min | 3 tasks | 3 files |
| Phase 101 P03 | 8 min | 3 tasks | 5 files |
| Phase 101 P13 | 6min | 2 tasks | 2 files |
| Phase 101 P04 | 4 min | 2 tasks | 4 files |
| Phase 101 P14 | 5min | 2 tasks | 2 files |
| Phase 101 P05 | 8 min | 2 tasks | 4 files |
| Phase 101 P06 | 10 min | 3 tasks | 2 files |
| Phase 101 P07 | 6 min | 3 tasks | 5 files |
| Phase 101 P08 | 6 min | 3 tasks | 3 files |
| Phase 101 P09 | 4min | 3 tasks | 4 files |
| Phase 101 P10 | 8 min | 3 tasks | 2 files |
| Phase 101 P12 | 5min | 3 tasks | 2 files |
| Phase 101 P15 | 5min | 2 tasks | 3 files |
| Phase 101 P16 | 5 min | 2 tasks | 2 files |
| Phase 101 P17 | 3min | 2 tasks | 2 files |
| Phase 101 P18 | 5min | 3 tasks | 2 files |
| Phase 101 P19 | 9 min | 4 tasks | 4 files |
| Phase 101 P20 | 4min | 3 tasks | 6 files |
| Phase 101 P21 | 5 min | 3 tasks | 5 files |
| Phase 101 P22 | 6 min | 2 tasks | 2 files |
| Phase 101 P23 | 5 min | 3 tasks | 3 files |
| Phase 102 P01 | not recorded | 2 tasks | 3 files |
| Phase 102 P02 | 2 min | 2 tasks | 4 files |
| Phase 102 P03 | 7min | 2 tasks | 1 files |
| Phase 102 P04 | 6 min | 3 tasks | 1 files |
| Phase 102 P05 | 7min | 3 tasks | 1 files |
| Phase 102 P06 | 8 min | 3 tasks | 5 files |
| Phase 102 P07 | 6 min | 3 tasks | 3 files |

## Operator Next Steps

- Approve the v7.0 roadmap, then /gsd-discuss-phase 103 (or /gsd-plan-phase 103)
