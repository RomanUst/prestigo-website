# Project Research Summary

**Project:** Prestigo, milestone v7.0 "Mobile App" (driver app for iOS and Android, published in the App Store and Google Play)
**Domain:** Store-published native client added to a shipped Next.js + Supabase chauffeur platform
**Researched:** 2026-12-25
**Confidence:** MEDIUM-HIGH

Details: `STACK.md`, `FEATURES.md`, `ARCHITECTURE.md`, `PITFALLS.md` in this folder. Scope and owner decisions: `.planning/milestones/v7.0-DRAFT-CONTEXT.md`.

## Executive Summary

This is a native driver app over the existing web cabinet, which stays as the fallback. Build it with Expo (React Native) and TypeScript in its own folder of this repo, fed by a new bearer-token API (`/api/driver/v1/*`) that calls the same `lib/` rules as the cabinet. Do not wrap the web pages in a shell: Apple guideline 4.2 rejects repackaged websites, the cabinet lists are server-rendered, and release 2 needs native position and a local queue anyway. The server decides every gate (start time, phone visibility, no-show, money); the app renders what it is told.

Most of the work and risk is on the server and in store process, not in the screens. There is no JSON API yet, the trip screen's data assembly sits inside a server component, the cabinet routes reject native requests (no `Origin` header), reviewers cannot receive the email sign-in code, and the only alert channel a phone gets today is web push. Three things must be designed now although they look like later work: the reviewer demo account, the idempotency key and tap time on the step endpoint, and a minimum-version gate (installed apps cannot be rolled back).

The main schedule risks are a first-submission rejection (no reviewer access, public listing for an invite-only app) and late discovery of device behaviour. Mitigate by putting signed builds with push on real phones by the end of phase 103, asking Apple for unlisted distribution, submitting by about 1 March with room for two rejection rounds, and keeping release 2 native code off the release branch until release 1 is approved. The May event must not depend on any store approval.

## Key Findings

### Recommended Stack

See `STACK.md`. No Capacitor, no npm workspaces (the app needs React 19.3, the site pins 19.2.3, and merge to `main` is a production deploy). Builds run in the cloud: this Mac cannot build with the current Xcode.

**Core technologies:**
- **Expo SDK 59** (beta today, stable expected early January 2027), fallback **58.1.5**: start on 59 if it is stable and EAS has a build image for it when phase 103 starts; otherwise start on 58 and upgrade once after release 1, before August 2027 (Android API 37).
- **expo-router, expo-secure-store, expo-sqlite, expo-notifications, expo-location**: screens, session token, offline cache and later the queue, push, position. Token storage uses "after first unlock" so release 2 can read it with the screen locked.
- **EAS Build + Submit + Update**: signing and upload; over-the-air updates for bug fixes only. Free tier queues are slow; budget the paid plan for the submission month.
- **Expo Push Service + `expo-server-sdk` 8.1.0**: the only new web dependency. Receipts checked through the existing QStash.
- **Sentry** (crash reporting, no PII, scrub trip tokens from URLs), **zod 4.3.6** on both sides.
- Help chat is a WebView of the existing Chatwoot widget. No in-app map in release 1; navigation hands off to Google Maps, Waze or Apple Maps.

### Expected Features

See `FEATURES.md`.

**Must have (release 1):**
- Parity: email-code sign-in that stays signed in, offers, rides, trip screen with all six writes (`step`, `note`, `request_no_show`, `ack_partner_change`, `confirm_cash`, `stop_mark`), passengers and phones, navigation, name sign that works offline, help chat, profile.
- Native push for offers, changes, cancellations and reminders. Office cancel of a direct booking and the 24 h / 2 h reminders send no push today.
- Tracking of sent / accepted / seen / opened, with an office warning when an offer or change is not seen in time.
- Cached rides readable offline; a failed step is visible with Retry, never silently lost.
- Foreground position for partner (GNet) trips, pending the owner decision below. Without it release 1 is a step back from the web cabinet.
- Forced-update screen, crash reporting, test alert, driver privacy text, account deletion request, reviewer demo account.

**Should have:** email links that open the app (universal / app links), notification health check (permission off, channel muted, maker battery killer).

**Release 2:** position with the screen locked during an active trip, offline step queue, accept from the notification, Live Activity.

**Defer / do not build:** background "Always" location, critical alerts, full-screen offer, self-registration or social sign-in, geofence auto-steps, built-in turn-by-turn, analytics or ad SDKs, tablet / CarPlay / watch, shifts and event jobs (v8.0).

**Cut order if March gets tight:** notification health screen, universal links, automated office warning (keep recording and show it in admin).

### Architecture Approach

See `ARCHITECTURE.md`. Two thin adapters (web cookie, app bearer) over one rule set, into one `driver_sessions` table. No booking-status flow changes; only `advance_booking_status` writes status. Every write answers success when the wanted state already holds.

**Major components:**
1. **App folder** (`apps/driver/`): native screens, secure token, offline cache; imports only from `shared/`, never from `lib/`.
2. **`shared/driver-api/`**: zod contracts and constants used by both sides.
3. **`app/api/driver/v1/*`**: bearer-only (never reads or sets a cookie), validated, rate limited by session. Every route needs a `LIMITS` key, because a missing key allows everything.
4. **Extracted `lib/` loaders and handlers**: trip view loader (from `TripScreenForToken.tsx`, the largest refactor), trip action dispatcher, position handler.
5. **Push fan-out inside `sendDriverPush`**: web and device, plus `driver_devices` (tied to the session, cascade delete) and `driver_push_deliveries`.

Next migration is 126. New tables that reference bookings or assignments must be handled by the GNet test purge functions.

### Critical Pitfalls

See `PITFALLS.md`.

1. **Reviewer cannot get in or has nothing to do**: fixed code for one test driver, self-renewing demo rides, dry run on a clean phone.
2. **Native client hits web-only security**: new bearer-only prefix; do not loosen CSRF lists, do not fake `Origin`, do not accept cookie and bearer on one route.
3. **Push treated as delivery**: APNs keeps one stored notification for an offline phone. Server state is the truth, the app re-reads on every open, "seen" drives escalation, email stays.
4. **Offline flush writes wrong money and partner data**: all times are server-stamped at arrival, so queued taps would give zero waiting minutes and bunched GNet statuses. Fix the contract in release 1.
5. **Website 404s the app link files**: the `middleware.ts` matcher does not exclude `.well-known/`. Exclude it and test.

Also: keep web and app from drifting (shared view models, additive API, parity rule in `CLAUDE.md`); sessions expire after a fixed 30 days today and `sendDriverPush` does not check that a driver is still enabled; keep account and signing keys inventoried.

## Implications for Roadmap

The draft phases 103-105 and 107 hold. **Draft phase 106 must be split** (all four researchers): push belongs to release 1; position with the screen locked and the offline step queue belong to release 2, after the release 1 beta and review phase (107).

### Phase 103: Store Accounts and App Foundation
**Rationale:** account, signing and device surprises must appear in January, not in March.
**Delivers:** account checks (agreements, DSA trader status, seller name, app name, membership expiry); distribution decision; app folder with **repo isolation in the same commit**; `shared/` contract proven through Metro in one cloud build; signed builds with push and crash reporting on real iPhone and Android phones in TestFlight and Play internal testing; key inventory; data inventory; `.well-known` matcher exclusion; staging decision.
**Spikes:** push token on a real phone, help chat in a WebView, short locked-screen position test (throwaway build, informs release 2).
**Repo isolation (required):** exclude the app folder in `tsconfig.json`, `vitest.config.ts`, `eslint.config.mjs` and `.vercelignore` (never `shared/`), or `next build` type-checks the app and the production deploy fails. Add a Vercel "Ignored Build Step". Build the app from a clean checkout (this checkout holds untracked scripts).
**Avoids:** pitfalls on distribution, keys, timeline.

### Phase 104: Driver API
**Rationale:** everything depends on it, and the trip loader extraction carries the most regression risk for the web cabinet.
**Delivers:**
- `/api/driver/v1/*`, **bearer-only**, because `/api/driver/cabinet/*` is in the strict-Origin CSRF list and answers 403 to a native client.
- Migration 126: session columns (`client`, `app_version`, `last_seen_at`), `driver_devices`, step event record. Sliding expiry for app sessions.
- Reads, writes with replay (including "Accept" retried after a lost response), `config` with minimum version, rate limit keys, source-gate tests, web cabinet regression.
- **Step endpoint takes an idempotency key (`action_id`) and the tap time from release 1.** The request schema is strict, so fields cannot be added later without breaking installed apps.
- **Reviewer demo account:** fixed sign-in code (server secret, one address, only an `is_test` driver, off when unset, `security:` commit) and **self-renewing demo rides that trigger no client email, card hold or GNet push**. Verify which side effects a test booking still has (not traced). Demo rides always offer one pending offer, one upcoming ride and one ride with an open start gate.
- Foreground position route, if the owner says yes.
**Avoids:** CSRF weakening, web/app drift, reviewer lock-out, breaking API change for release 2.

### Phase 105: Driver App Core
**Rationale:** needs the API; can start on sign-in while reads finish.
**Delivers:** native sign-in, offers, rides, trip screen, stops, no-show, passengers, navigation, offline name sign, cached rides, help chat, forced update, foreground position with disclosure and purpose string (if yes), privacy and deletion entries in the app and on the site, universal links. Early external TestFlight build.
**Avoids:** 4.2 wrapper rejection, parity gaps (check the list against route and component files).

### Phase 106: Alerts (release 1 only)
**Rationale:** tap routing needs screens; the server half can run beside 105.
**Delivers:** device registration, fan-out in `sendDriverPush`, delivery ledger and receipts, tap routing, seen/opened acknowledgement, office warning, Android channels (fix sound and importance before first beta), missing pushes (office cancel, reminders).
**Avoids:** push treated as delivery, pushes to disabled drivers, personal data on lock screens.

### Phase 107: Beta, Review and Release 1
**Delivers:** own drivers' test builds 1-2 weeks before submission; manifest and `Info.plist` audit (no background location permission or mode); privacy labels and Data safety form from the data inventory; screenshots with demo data and no prices; unlisted request; submit about 1 March, iOS and Android a few days apart; written go/no-go date after which the May event uses the web cabinet.

### New phase after 107: Position with Screen Locked and Offline Queue (release 2)
**Rationale:** must not delay or endanger release 1. Plan it small, since v8.0 starts at first submission and competes for time.
**Delivers:** trip-scoped foreground-service position started by "On the way" and stopped at trip end; persisted FIFO step queue per assignment with conflict handling; server-side "no position" signal; store declarations (Play foreground service type with video, Apple background mode notes); update built with the SDK required at that date. Road test two hours locked on each driver phone model. Ship at least six weeks before the event, or decide the event runs on release 1 plus web.

### Phase Ordering Rationale
- Isolation first, or the next merge to `main` can break the production build.
- API before screens and push.
- Contract fields and reviewer account in the API phase, because both are expensive to retrofit.
- Release 2 after approval, so its permissions and native code never reach a release 1 build.

### Owner Decisions Needed (before phase 104 freezes the API)

| Decision | Recommendation |
|----------|----------------|
| Foreground-only position in release 1: yes or no? | **Yes** (app open, screen awake, partner trips only). If no, tell drivers to run GNet trips from the web until release 2 |
| Unlisted App Store distribution (drivers install from a link we send)? | **Yes.** Apple decides on approval. Google Play: ordinary listing |
| How are offline tap times treated? | **Evidence only.** Server times stay authoritative; the tap time is stored and shown to the office, large gaps flagged; it does not drive fees or waiting charges |
| Which phones do drivers and subcontractors use? | Needed in phase 103 to pick test devices and maker-specific battery guides |
| Who gets the "offer not seen" warning, how, after how many minutes; which reminder times? | Needed for phase 106 |
| Do subcontractor drivers install the app? | Decides who needs cabinet access |
| Release 2 position: partner trips only, or all trips? | Partner trips only; all trips is new data collection with staff-monitoring questions |

### Where the Researchers Disagree

| Topic | Positions | Recommendation |
|-------|-----------|----------------|
| App folder | `mobile/` + `shared/` (STACK) vs `apps/driver/` + `shared/driver-api/` (ARCHITECTURE) | `apps/driver/` + `shared/driver-api/`: names the app, leaves room for a client app. Where STACK says `mobile`, read `apps/driver` (and `../../shared` in Metro) |
| SDK | 59, fallback 58 (STACK only) | As under Recommended Stack; decide at the start of 103 |
| API prefix | `/api/driver/v1` (STACK, ARCHITECTURE) vs `/api/driver/app/v1` (PITFALLS, as an example) | `/api/driver/v1` |
| Tap time on the wire | Client timestamp `occurred_at` (STACK, FEATURES, PITFALLS) vs elapsed `ageMs`, never the phone clock (ARCHITECTURE) | Send `ageMs`; server derives and stores `occurred_at`, with bounds |
| Idempotency | De-duplicate on the key (STACK, PITFALLS) vs replay by state, key as evidence only (ARCHITECTURE) | Accept and record the key from release 1, de-duplicate in the v1 adapter; no second mechanism in the status writer |
| Position route | In release 1 if foreground position ships (STACK, FEATURES, PITFALLS) vs release 2 (ARCHITECTURE) | Move the route and handler extraction into 104 if the owner says yes |
| Delivery proof | On-device receipt required, iOS notification extension (PITFALLS) vs not in scope, rely on "seen" (STACK, ARCHITECTURE) | "Seen/opened" plus escalation for release 1; call it that, and have the owner confirm it meets "delivery tracking" |
| Web push plus app push | Stop web push (FEATURES), skip when a recent device receipt exists (PITFALLS), no suppression (ARCHITECTURE) | No automatic suppression in beta; driver turns web push off; revisit with data |
| Account deletion | Not required (STACK) vs add a request anyway (FEATURES, PITFALLS) | Add it; low cost |

### Research Flags

Phases likely needing deeper research during planning:
- **103:** SDK 59 and EAS image availability, Metro with `shared/`, staging (the migrations cannot build a database from zero; needs a schema dump), unlisted distribution, 16 KB page support.
- **104:** side effects of test bookings; demo location screen (position is only shared on GNet trips, but demo rides must not reach GNet).
- **106:** Expo receipts, Android channels, per-maker behaviour.
- **Release 2:** whether "While in use" is enough on iOS with `expo-location` (docs and source disagree), how Google classifies a trip-scoped location service, offline time rules against GNet and money.

Standard patterns (skip research):
- **105:** ordinary Expo screens over a defined API.
- **107:** store requirements are already collected in `FEATURES.md` and `PITFALLS.md`; re-read the official pages before filling forms.

### Dates That Bear on the Plan

- 2027-01-27: Google precise-location declaration for apps requesting fine location (release 1, if it has position).
- 2027-02-01: Google updates without 16 KB page support are blocked.
- April 2027: Apple uploads must use the iOS 27 SDK (hits release 2 and every update).
- August 2027: Google target API 37 (MEDIUM).

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | HIGH for versions and store rules; MEDIUM for locked-screen position and shared folder | npm registry and official pages; device behaviour unproven |
| Features | MEDIUM-HIGH | Official store pages, read through a summarising fetch tool; competitor evidence thin |
| Architecture | HIGH for codebase integration points; LOW for external claims | Read from source in this worktree |
| Pitfalls | MEDIUM-HIGH | Official pages and repo; risk levels and device effects are inference |

**Overall confidence:** MEDIUM-HIGH. Re-open any store rule at its source before quoting it in a form. Context7 was not used by the stack researcher.

### Gaps to Address

- Locked-screen position without "Always" / background permission: probable, not proven. Spike on real phones; prepare the background declaration material as a fallback.
- Apple's unlisted approval and review turnaround: unknown; buffer in the schedule.
- Play Console testing requirement for this organisation account: confirm the production button is enabled.
- Supabase and Vercel plans: decide how staging is built.
- Employee and contractor location monitoring under Czech law: ask a lawyer or DPO.
- Czech or Russian UI: no stated need; ship English with strings in one file.

## Sources

Full lists are in the four research files; all were read on 2026-12-25.

### Primary (HIGH confidence)
- Repository code in worktree `Prestigo-wt-phase97` (`middleware.ts`, `lib/driver-cabinet/`, `lib/driver-trip-step.ts`, `app/api/driver/`, migrations, build configs)
- npm registry and Expo package sources (versions, `expo-location` permission checks)

### Secondary (MEDIUM confidence)
- Apple App Review Guidelines, unlisted distribution, account deletion, upcoming requirements
- Google Play Help: review sign-in details, location and foreground service declarations, testing requirement, target API
- Expo docs: push, location, monorepos, updates

### Tertiary (LOW confidence)
- Developer forum reports on 3.2 rejections and unlisted timing
- dontkillmyapp.com on Android maker battery behaviour
- Competitor app store listings (Blacklane for Chauffeurs, DriverAnywhere)

---
*Research completed: 2026-12-25*
*Ready for roadmap: yes*
