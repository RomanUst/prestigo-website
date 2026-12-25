# Project Retrospective

*A living document updated after each milestone. Lessons feed forward into future planning.*

---

## Milestone: v2.0 — Blacklane-style Booking + Customer Accounts

**Shipped:** 2026-06-18
**Phases:** 5 (57–61) + Phase 60 as single commit | **Plans:** 22 | **Sessions:** ~8

### What Was Built

- **Customer auth foundation** — Supabase Auth for customers (email magic-link + password, Google/Apple OAuth scaffolded), `customer_profiles` table with RLS, nullable `user_id` FK on bookings, admin session isolation maintained
- **Auth-aware header + account dashboard** — Sign in / account dropdown in Nav, /login + /account pages, "My trips" empty-state shell, full profile editing (contact, corporate fields, saved passengers)
- **Blacklane booking redesign** — Unified EntryBar (5-step from 6), 15-min AM/PM time-slot picker, inline flight number for airport routes, Google Maps JS route visualization with animated copper dot + time labels, VehicleCard with photo + "What's included" list, VehicleSlideshow auto-play (1.5s) with hover-pause
- **Auth-in-checkout + guest path** — user_id linking via Stripe metadata (server-side, never client-trusted), passenger pre-fill from customer_profiles, "Continue as guest" always available, real "My trips" history
- **Analytics preservation + E2E verification** — all GA4 funnel events confirmed, OAuth login GA4 event wired, Meta Pixel/CAPI code-verified; adversarial security review resolved 15+ SEC findings

### What Worked

- **Wave-0 TDD** — writing RED test scaffolds before implementation gave confidence during refactoring and caught integration issues early (e.g., `useBookingStore.getState()` vs stale closure)
- **Phase 59 independent of 57/58** — parallelizability enabled overlapping auth and booking work; no blocking dependency chains
- **Supabase MCP for live DB verification** — querying live schema, checking migration state, and confirming RLS rules eliminated "works on my machine" gaps during Phase 57
- **Security review as a dedicated session** — front-loading a full adversarial review (SEC-01..19) before shipping caught CSRF, IDOR, open-redirect, and webhook idempotency issues cleanly
- **Single-commit Phase 60** — keeping auth-in-checkout as one focused commit (`921a15b`) rather than a full 5-plan phase kept scope tight and avoided over-engineering

### What Was Inefficient

- **ENOSPC on temp filesystem** — `/private/tmp/claude-501/` filled up, blocking sed and other tools; needed workaround with Python file I/O and `CLAUDE_CODE_TMPDIR=/tmp`
- **SessionStorage step-injection for testing** — BookingWizard resets `currentStep` to 1 on mount, making preview testing of Step 3+ require UI click-through chains rather than direct state injection
- **Phase 60 no formal GSD directory** — delivered as a single commit without PLAN/SUMMARY files; required retroactive 60-01-SUMMARY.md creation for milestone close tool
- **Audit timing** — milestone audit ran on 2026-06-16 before Phase 59/60/61 were done, generating 9 open items that were mostly "not yet started" rather than real gaps; running audit after all phases would have been cleaner

### Patterns Established

- **`useBookingStore.getState()` for fresh reads inside `useEffect`** — stale closure issue in Zustand; always use `getState()` for non-reactive reads in effects
- **`vi.hoisted()` for mock hoisting in Vitest** — required for mocking modules that use ESM imports above the test scope
- **`authenticatedUserId` from server session only in payment intent creation** — never trust `userId` from client request body; strip and re-derive server-side
- **`safeReturnTo()` open-redirect guard** — relative-only check, rejects `//` and `http://` prefixes; use in all OAuth and email redirect paths
- **Nav uses `onAuthStateChange` subscription (client-only)** — marketing pages stay static; auth state only visible after hydration

### Key Lessons

1. **Run milestone audit AFTER all phases are done** — auditing mid-milestone creates noise from "not yet started" items vs real gaps
2. **Phase 60 as single commit is a valid pattern** — for small focused features, skip the GSD plan scaffolding and document in a SUMMARY.md only
3. **OAuth "code complete" ≠ "live"** — Google/Apple OAuth requires Supabase Dashboard credential config separate from code; track this explicitly in REQUIREMENTS.md
4. **Analytics blocked by third-party = deferred, not failed** — live OTP/OAuth/payment event verification can't be automated; mark as `blocked_by: third-party` in UAT and close the phase
5. **Guest checkout must be continuously tested** — adding auth in checkout risks accidentally gating guests; the "Continue as guest" button in Step3Auth is the guard

### Cost Observations

- Model mix: primarily Sonnet 4.6 throughout
- Sessions: ~8 development sessions across 8 weeks
- Notable: security review + adversarial audit caught 19 issues that would have shipped without dedicated session

---

## Milestone: v2.1 — Admin Booking Management & Payment Recovery

**Shipped:** 2026-08-26
**Phases:** 3 (62-64) | **Plans:** 13 | **Tasks:** 28

### What Was Built
Abandoned/unpaid checkout capture with a no-duplicate webhook reconcile and an admin revenue-recovery queue (62); full admin booking editing across schedule/vehicle/route/passenger with server-authoritative price recompute, a per-field edit audit log, and optional branded change-notification email (63); admin-originated bookings with an optional Stripe Payment Link + client email that reconciles the same booking row on `checkout.session.completed` incl. round-trip both legs, plus a no-link cash/invoice path (64).

### What Worked
- **One webhook, two reconcile paths** — Phase 64's payment-link reconcile deliberately reused Phase 62's status-gated "update existing row, no duplicate" pattern; the integration checker confirmed both branches coexist cleanly in a single handler.
- **Server-authoritative money** — price and payment-link amounts are always recomputed server-side; the code-review found no client-trust gaps in the core reconcile logic.
- **Tracer-first phase shape** — 64-01 proved the entire create→link→pay→reconcile path end-to-end before expanding to attach-later and round-trip, keeping later plans low-risk.

### What Was Inefficient
- **Payment-link lifecycle blind spots** — the code review surfaced 2 blockers (round-trip sibling double-link; stale link after price edit / manual confirm) that the plans missed; caught and fixed post-hoc rather than designed in.
- **Live-infra gating** — the final phase (64-04) was pure operational work (apply migration, confirm Stripe webhook, live E2E) that stalled twice on a disconnected Supabase connector and a deferred prod test.

### Patterns Established
- Operational "close the live gap" plans (`files_modified: []`) applying migrations via Supabase MCP + information_schema probe, then gating the real payment on a blocking-human checkpoint.
- Code-review `--fix` on money logic run conservatively: prefer application-level guards + loud alerts over speculative external-API calls, defer the deeper fix.

### Key Lessons
- Design the *lifecycle* of a payment artifact (create/edit/cancel/expire), not just its happy-path creation — most blockers lived in the "what happens to the link afterwards" gap.
- A green unit suite (mocks) is not evidence a payment feature works live; the migration + webhook subscription + a real payment are separate, verification-blocking facts.

### Cost Observations
- Model mix: Opus orchestration + Sonnet executors/reviewers/fixers.
- Notable: one code-review pass caught 2 money-logic blockers that unit tests (all green) never would have.

### Cost Observations
- Model mix: Opus orchestration + Sonnet integration checker/security auditor.
- Notable: the whole milestone shipped with zero code gaps at verification — the only open items at each phase were human-only visual/ergonomic UAT checks the plans deliberately deferred.

---

## Milestone: v2.2 — Dispatch & Driver Trip Portal

**Shipped:** 2026-09-02
**Phases:** 3 (65-67) | **Plans:** 8 | **Tasks:** 23

### What Was Built
Future-first admin bookings list with a persistent default-horizon setting (Future / Last N days / All) plus in-session past/all overrides that never write back the default, KPI counters kept decoupled (65); a permanent, unguessable per-assignment `trip_token` opening a noindex trip sheet presentable to police control, delivered via driver email CTA + admin copy-link, with the accept/decline flow left byte-for-byte unchanged (66); token-gated driver trip-progress marking (en route→arrived→on board→completed/no-show) + optional note, written to dedicated `driver_assignments` columns structurally isolated from `booking.status`/GNet and surfaced live to admin (67).

### What Worked
- **Isolation-by-omission as a verifiable contract** — DTRIP-04's "never touch booking.status / GNet" was enforced by the write route importing none of those modules; grep gates returning 0 made the boundary auditable, and the integration checker confirmed it structurally end-to-end.
- **Single shared validity predicate** — `isTripLinkValid()` used by both the trip-sheet render and the write route meant zero drift between "what a driver can see" and "what a write accepts", with the check re-run live (TOCTOU-closed).
- **Disjoint columns for coexisting flows** — the new `trip_token` sitting beside the legacy accept/decline `token` (no shared mutable state) let DTRIP-07 coexistence be proven by construction, not regression luck.

### What Was Inefficient
- **Deploy-gated UAT** — both phases' final UAT checks were pure visual/ergonomic items that could only be run against production; the milestone's human verification stalled until the branch was merged and promoted.
- **"Live" semantics under-specified** — DTRIP-05's admin visibility shipped as a mount-only fetch; the requirement's word "live" implied realtime, surfaced as tech debt in the audit rather than settled at plan time.

### Patterns Established
- Token-as-credential write routes hardened as a checklist: CSRF prefix + fixed-literal rate-limit key + `enforceMaxBody` + zod `.max()` + uniform `invalid_token` (no enumeration oracle) + isolation grep gates.
- Human-only UAT items harvested from the plan's own `<human-check>` blocks into VERIFICATION.md, routing the phase to `human_needed` until run via `/gsd-verify-work` post-deploy.

### Key Lessons
- Pin down ambiguous requirement adjectives ("live", "instant") to an observable behavior at plan time, or they resurface as audit tech debt.
- For token-gated public write surfaces, isolation is most trustworthy when it's the *absence* of an import, checked by a grep gate — not a runtime guard that could be bypassed.

### Cost Observations
- Model mix: Opus orchestration + Sonnet integration checker.
- Sessions: security review short-circuited (register authored at plan time, ASVS-1) → L1 grep verification, no auditor subagent needed; 11 threats closed directly.

---

## Milestone: v3.0 — Site Internationalization (i18n)

**Shipped:** 2026-09-27
**Phases:** 8 (68-75) | **Plans:** 85 | **Tasks:** 176

### What Was Built
next-intl `app/[locale]/` routing with EN at root and every EN URL byte-identical, composed into the CSP/Supabase/CSRF middleware (68); UI chrome and the whole booking/account/auth surface moved into message catalogs (69-70); route, service, marketing, legal pages and blog moved into a per-locale content model (71); a re-runnable AI translation pipeline with glossary, DNT list, hash manifest and fail-closed verifier, producing RU/ES/FR (72) and AR/HI/ZH with RTL logical properties, bidi-isolated prices and per-locale Noto fonts (73); hreflang/sitemap/metadata/JSON-LD from one `getAlternates()`, language switcher and consent-modal language suggestion (74); a production E2E + EN-leak QA harness across 7 locales with two gap rounds (75).

### What Worked
- **Byte-parity as the safety net** — every externalization plan proved English output unchanged (snapshot/golden HTML), so a 133k-line restructure never regressed the ranked EN site.
- **One source for alternates** — pages and sitemap both call `getAlternates()`, so hreflang clusters cannot diverge.
- **Measuring leaks on production, not in theory** — the rendered EN-leak, share-meta and 404 scanners found classes of leaks (twitter meta, JSX-split text, English dates, raw-SSR 404 titles) that code review missed, and then proved them gone (0/0).
- **Fail-closed translation verifier** — broken DNT/ICU/rich-tag output is excluded from both the tree and the manifest, so re-runs self-heal.

### What Was Inefficient
- **Phase 75 ballooned to 36 plans** — E2E "verification" turned into two rounds of fixing; leak classes should have been scanned per-phase (71-74) instead of discovered at launch.
- **Middleware matcher bit three times** — .avif photos, then robots/sitemap/llms.txt 404'd in prod since Phase 68; static-extension exclusions needed a test from day one.
- **Array-leaf catalog corruption** — JSON-parse-back turned arrays into strings in RU/ES/FR (`pillars.map is not a function`); value-type parity should have been a gate, not a gap.
- **External dependency on API credit** — the translation pipeline and GH workflow stalled when Anthropic credit ran out; later translations were done in-session and the remaining debt is blocked on billing.
- **`--dry-run` wrote stub placeholders** over real content — a footgun in our own tool.

### Patterns Established
- `interpolateBidi()` + `<bdi>` for DNT tokens (prices, durations) in RTL prose; JSON-LD stays plain strings.
- Force-static pages take locale from `params`, never `getLocale()` (WINDOWS #7).
- next-intl sets `NEXT_LOCALE` on every response — never treat it as a user choice.
- QA harness under `scripts/qa/` (en_leak_rendered, share_meta_audit, notfound_audit, booking_e2e, analytics_locale_audit) with a reasoned allowlist.
- Deviation ledger (`.planning/WINDOWS.md`) for everything recorded-not-fixed.

### Key Lessons
- For i18n, add a rendered-leak scan to every externalization phase's gate, not only to the launch phase.
- Any middleware matcher change needs a test that curls every static/metadata extension.
- Tools that write to the repo must have a true no-write preview mode.
- Budget external API credit for the whole milestone, including follow-up re-runs.

### Cost Observations
- Model mix: Opus orchestration/execution, Sonnet integration checker and some executors.
- Sessions: many; Phase 75 alone consumed the largest share (36 plans, two gap rounds).
- Notable: in-session translation replaced the pipeline once credit ran out — slower but unblocked launch.

---

## Milestone: v4.0 — Helpdesk + CRM

**Shipped:** 2026-11-02 (override closeout: Phases 78/79 parked)
**Phases:** 10 planned, 8 complete (76-77, 80-85), 78 partial (10/17), 79 not started | **Plans:** 110 executed | **Commits:** 803 over 36 days

### What Was Built
A Hostinger VPS with Chatwoot and EspoCRM in pinned Docker stacks behind Caddy, nightly restic backups to B2 with a real restore drill, VPS-independent alerting and a production outage test (76); a Chatwoot inbox for email, a click-to-load site widget with HMAC identity and Telegram, with canned responses, labels, teams and automation as code (77); EspoCRM with Accounts/Contacts, B2B pipeline, read-only booking history and a sales mailbox (80); every lead and site booking persisted and mirrored through a Supabase outbox + QStash (81-82), with de-dup, backfill, outbox health and three-system GDPR erasure; HMAC-verified inbound webhooks with echo-loop protection (83); a read-only Chatwoot Dashboard App (84); and `/admin/stats` on SQL RPCs (85). WhatsApp code, templates and runbook exist but the dedicated number was never onboarded.

### What Worked
- **VPS independence as a tested constraint** — the outage test (stop every VPS container, book and pay on production) turned "the site must not depend on the VPS" into evidence, not a promise.
- **Configuration as code for third-party apps** — `sync.mjs` for Chatwoot and EspoCRM made restores and reviews reproducible; second-run-is-no-op was a cheap correctness check.
- **Outbox + idempotent dispatcher** — one durable table, one dispatcher, ids-only payloads; retries and backfill reused the same path.
- **Structural guards over reviews** — import-closure and recording-tripwire tests prove the webhook paths cannot write bookings, instead of relying on reviewers to notice.
- **Owner-secret scripts** — secrets piped from `~/.config/prestigo/` into Vercel/VPS, never shown in chat or committed.

### What Was Inefficient
- **Go-live surprises in glue config** — QStash was never actually configured, `SITE_URL` carried a trailing newline, EspoCRM assignment ACL and Chatwoot's underscore-header handling each broke the first live run of their phase.
- **Owner-gated Meta onboarding** — WhatsApp stalled at the SIM/Meta-app step and then IG/FB were dropped; ~10 plans of WhatsApp work sit unused until the owner resumes.
- **Verifier digests go stale** — Phases 76 and 80-83 show "stale" verification at close because later phases touched shared files; the digest needs a scope that matches the phase's files.
- **Executors without Supabase MCP** — the orchestrator had to apply migrations and run smoke tests, and one backfill plan could not run its live dry-run.
- **Local admin testing blocked** by the fail-closed Upstash limiter on localhost.

### Patterns Established
- `infra/` tree with owner-run idempotent scripts (`--dry-run`, redacted output, exit codes 0/1/2), never called by the site at runtime.
- Supabase outbox rows carry ids only; the dispatcher re-reads current state before every external write.
- Inbound webhook contract: HMAC over raw body, replay window, delivery dedup table purged by a cron sweep, origin fingerprint on outbound writes.
- SECURITY DEFINER RPCs always `SET search_path = ''` and re-REVOKE from PUBLIC/anon/authenticated after DROP+CREATE.
- Runbook per external system under `infra/vps/runbooks/`, with a "never delete without a fresh backup" rule.

### Key Lessons
- Put an end-to-end "first live event" smoke test in the plan of every integration phase, not in go-live improvisation.
- Sequence owner-gated external onboarding (SIMs, Meta apps, verification) before any code for that channel, or keep the code out of the milestone.
- Scope verifier digests to the phase's own files so later phases do not mark earlier ones stale.
- Give executors the same live-verification tools as the orchestrator, or plan migration/smoke steps as orchestrator tasks explicitly.

### Cost Observations
- Model mix: Opus orchestration and most execution; parallel worktree executors for independent waves.
- Sessions: many; Phases 82 and 83 (16 plans each) and the parked Phase 78 took the largest share.
- Notable: ~10 WhatsApp plans executed before the owner parked the channel — onboarding readiness should gate execution.

---

## Milestone: v5.0 — Payments, Quotes & Day Trips

**Shipped:** 2026-12-03
**Phases:** 9 (86–94) | **Plans:** 185

### What Was Built
- Admin shell (sidebar, light/dark), List / Board / Calendar dispatch views, payment panel
- One status service (CAS RPC) used by every status writer; strict driver step flow with no-show request
- Saved card + scheduled off-session hold + capture on completion; recovery links; cancellation policy, cash guarantee and no-show fees live for all clients
- Multi-stop transfers with waiting fees, airport pickup offset, extra charges
- Multi-trip quotes with deposit / no-deposit / TBC, versions and PDF
- Day-trip catalogue in 7 locales and custom-tour requests answered with quotes
- Driver cabinet PWA with email-code login, offers, rides and push

### What Worked
- Owner-controlled rollout (allowlist flag → canary → public) for money paths
- Attempt-numbered Stripe idempotency keys + ledger event keys: no double charges observed
- Single status writer with a gate test that fails on any new direct `bookings.status` write
- Milestone audit with gsd-integration-checker found 4 real cross-phase warnings; 3 fixed in one PR

### What Was Inefficient
- Phase scope grew mid-milestone (Phase 94 added after the roadmap said 86–93); roadmap and progress tables drifted
- Verification goes "stale" as soon as later phases touch shared files — every phase needed an override at close
- Many human/live checks (Stripe decline/3DS, DST, touch drag) deferred; local Stripe test key is a dead placeholder
- Performance regressions (functions in iad1 far from Supabase, unused Noto fonts, eager client libs) only noticed after the owner complained

### Patterns Established
- Money moves only through CAS-claimed engine functions; webhooks route by `metadata.kind`
- Owner-run scripts prompt for secrets (`read -rs`) in the Terminal panel
- Prices in tour/blog content are live from the admin (`<Price>` / `getFares()`), never typed
- Check region co-location and bundle weight (PageSpeed) at milestone close

### Key Lessons
1. Put the region next to the database from day one — distance cost ~330 ms per query
2. Run PageSpeed and an admin-latency check as part of every milestone audit
3. Keep the roadmap phase list in sync when a phase is inserted
4. Get a working Stripe test key before payment phases so live-path checks are not deferred

### Cost Observations
- Model mix: mostly opus
- Notable: integration checker + audit caught issues cheaply compared with production discovery

---

## Milestone: v6.0 — GNet Farm In Certification

**Closed:** 2026-12-25 (override close by the owner, Phase 102 unfinished)
**Phases:** 8 (95-102) | **Plans:** 176

### What Was Built
A full GNet Farm In provider: idempotent intake with every passenger, address part, stop and note; a per-code delivery ledger for status pushes; a fleet directory with the chauffeur and vehicle on ASSIGNED and charge lines on CLOSE; partner UPDATE and CANCEL; test senders, the exchange log and the evidence view; the driver's position to GNet. The Integration Robot report reached 97 blocking checks passed and 0 failed.

### What Worked
- Running the robot from the owner's own browser, with the assistant driving the admin: every scenario was graded against production, and each gap (meet and greet, name sign link, driver change) was found, fixed and re-run the same day.
- Recording what the robot really does in one facts file, then rewriting the procedure from it. Of 22 guesses about the robot, 4 were wrong.
- Migrations checked as text plus a rolled-back dry run on production before applying.

### What Was Inefficient
- Phases 99-101 were built before anyone had seen the robot, so their human checks (21 UAT scenarios) were written against guesses and never run.
- The procedure (1900 lines) was written before the first live run and had to be rewritten.
- Planning docs lived on an unpushed side branch for days while code shipped from other branches.

### Patterns Established
- "Done" for an integration is the other side's own report, not our tests.
- One facts file per external system, written from what was observed; documents are derived from it.
- Anything a mail app may flatten goes in tables: `lib/email-layout.ts` converts every email right before sending.

### Key Lessons
- See the external grader first, plan second.
- A milestone whose last step depends on a third party (GNet's reviewer, a second test sender) should name that dependency as its own parked item from day one instead of holding the milestone open.
- The owner's mail app, not the browser, is the test for email layout.

### Cost Observations
- Model mix: not measured.
- Notable: the largest single saving was delegating the rewrite of the procedure to a subagent with one source-of-truth file.

## Cross-Milestone Trends

### Process Evolution

| Milestone | Phases | Plans | Standout Pattern |
|-----------|--------|-------|-----------------|
| v1.0 SEO Blog | 3 (54-56) | 9 | MDX hybrid model (static JSX + dynamic MDX route) |
| v2.0 Booking + Auth | 5 (57-61) | 22 | Wave-0 TDD + Supabase MCP live verification |
| v2.1 Admin Booking + Payment | 3 (62-64) | 13 | Tracer-first phases + one webhook, two reconcile paths |
| v2.2 Dispatch + Driver Portal | 3 (65-67) | 8 | Isolation-by-omission + single shared validity predicate |
| v3.0 Site i18n | 8 (68-75) | 85 | Byte-parity EN safety net + production leak-scanning harness |
| v4.0 Helpdesk + CRM | 8 of 10 (76-85; 78/79 parked) | 110 | Outbox + config-as-code + structural write guards |
| v5.0 Payments, Quotes & Day Trips | 9 (86-94) | 185 | Single CAS status writer + idempotent money engine + owner-gated rollout |
| v6.0 GNet Farm In Certification | 8 (95-102) | 176 | External grader as the definition of done; facts file first, procedure second; override close with the third-party step parked |

### Recurring Issues

- **Live environment testing** — OAuth, OTP, payment, and now on-device/visual UAT always block automated verification; accept `blocked_by: third-party`/`release-build` and run UAT post-deploy
- **Under-specified requirement adjectives** — "live" (DTRIP-05) shipped as on-load fetch; nail observable behavior at plan time
- **Launch-phase bloat** — verification phases that discover defects turn into fix phases (v3.0 Phase 75: 36 plans); push scanners earlier
- **Owner-gated external setup** — third-party onboarding (OAuth credentials in v2.0, Meta/WhatsApp in v4.0) stalls phases after code is written; gate execution on onboarding readiness
- **Temp filesystem space** — ENOSPC recurred; keep `CLAUDE_CODE_TMPDIR=/tmp` in muscle memory

### Improving Each Milestone

- v1.0 → v2.0: Added Wave-0 TDD, security review gate, Supabase MCP verification
- v2.0 → v2.1: Plan: run milestone audit after all phases, create Phase 60-style single-commit docs for small scoped fixes
- v2.1 → v2.2: Isolation contracts enforced by grep gates; token-gated write-route hardening as a reusable checklist; human UAT harvested into VERIFICATION and run post-deploy
- v2.2 → v3.0: Byte-parity snapshots as a regression gate for large restructures; production QA scanners + deviation ledger; override closeouts recorded explicitly
- v3.0 → v4.0: Infra as code with owner-run idempotent scripts; real outage and restore drills as acceptance; structural import-closure guards for write isolation
- v4.0 → v5.0: Feature-flag/canary rollout for payments; milestone audit with integration checker before close; performance (region, bundle) checked after close — move it into the audit next time
