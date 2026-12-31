# Architecture Research

**Domain:** Native driver app (iOS + Android) on the existing Next.js + Supabase chauffeur platform (milestone v7.0)
**Researched:** 2026-12-25
**Mode:** Integration architecture for a subsequent milestone: only what the new app needs
**Confidence:** HIGH for codebase integration points (read from source in `Prestigo-wt-phase97`, branch `docs/v7-milestone`). External claims (Expo, Apple, Google, Supabase, Vercel) are tagged LOW by the GSD confidence seam (official pages read through a fetch or search summariser); re-check them before they drive an irreversible choice.

This file replaces the v5.0 architecture research (recoverable from git, commit `bb63edd9`).

**Assumption:** the app is Expo / React Native in TypeScript (STACK.md owns that choice). Everything about the server holds for any stack.

---

## Executive position (read first)

1. **No cabinet route works for a native client as it stands.** `/api/driver/cabinet/*` is in `CSRF_STRICT_ORIGIN_REQUIRED` (`middleware.ts`), so a POST with no `Origin` gets 403. Build `/api/driver/v1/*` as thin bearer-token adapters over the same `lib/` functions. Do not relax the middleware and do not fake `Origin` in the app.
2. **Reuse `driver_sessions`, not a new token system.** Same 256-bit opaque token, same sha256 hash, sent as `Authorization: Bearer`. No refresh token; sliding expiry for app sessions only.
3. **The largest server refactor is the trip screen.** Its data assembly lives inside a server component (`app/(internal)/driver/trip/[token]/TripScreenForToken.tsx`). Extract it into a loader used by both the page and the API.
4. **Native push plugs in under one existing function.** All five senders call `sendDriverPush(supabase, driverId, payload)`. Fan out inside it; each caller only adds a routing field to its payload.
5. **Phase 106 in the draft mixes both releases.** Push belongs to release 1; position and the offline queue belong to release 2, which comes after Phase 107. Split it.
6. **A staging API is for test builds, not for store review.** The reviewed binary is the production binary. Give reviewers an `is_test` demo driver on production.
7. **The repo cannot create a database from zero.** `supabase/migrations/` starts at 038 and never creates `bookings`, `drivers`, `driver_assignments` or `pricing_globals`. Staging needs a schema dump from production.

---

## Standard Architecture

### System Overview

```
┌──────────────────────────────┐        ┌───────────────────────────────────┐
│ apps/driver (NEW)            │        │ Web cabinet /driver/* (UNCHANGED) │
│ screens · secure token       │        │ server pages · cookie session     │
│ R2: step queue · location    │        │ web push (sw.js)                  │
└──────┬───────────────▲───────┘        └───────────┬───────────────────────┘
       │ Bearer, JSON  │ push                       │ cookie
┌──────▼───────────────┼────────────┐   ┌───────────▼───────────────────────┐
│ /api/driver/v1/*  (NEW, adapters) │   │ /api/driver/cabinet/*, /trip/*    │
└──────┬───────────────┼────────────┘   └───────────┬───────────────────────┘
       └───────────────┼──────────────┬─────────────┘
┌──────────────────────┼──────────────▼─────────────────────────────────────┐
│ lib/ (shared rules): driver-cabinet/{auth,offers,rides,ride-detail,       │
│ profile} · driver-offer · driver-trip-step · no-show · stop-marks ·       │
│ booking-status-service · gnet-position* · driver-cabinet/push (MODIFIED:  │
│ fans out to web + device) ────────► Expo push ─► APNs / FCM               │
└──────────────────────────────────┬────────────────────────────────────────┘
┌──────────────────────────────────▼────────────────────────────────────────┐
│ Supabase: driver_sessions (+3 cols) · driver_devices (NEW) ·              │
│ driver_push_deliveries (NEW) · driver_step_events (NEW, R2)               │
│ RPCs unchanged: advance_booking_status · driver_mark_stop ·               │
│ driver_position_report / _result · consume_driver_login_code              │
└───────────────────────────────────────────────────────────────────────────┘
```

### Component Responsibilities: new vs modified

| Component | New / Modified | Responsibility |
|---|---|---|
| `apps/driver/` | NEW | The app |
| `shared/driver-api/` | NEW | Zod request/response schemas and constants; no `@/` or `node:` imports |
| `app/api/driver/v1/**/route.ts` | NEW | Bearer auth, rate limit, validate, call lib, JSON |
| `lib/driver-cabinet/trip-detail.ts` | NEW (extracted) | Assemble the trip view; used by the page and v1 |
| `lib/driver-trip-action.ts` | NEW (extracted) | The `switch` now in the progress route |
| `lib/driver-position-handler.ts` | NEW (extracted, R2) | Body of the position route |
| `lib/driver-push/` (or beside `push.ts`) | NEW | Device transport, delivery rows, receipts |
| `lib/driver-cabinet/auth.ts` | MODIFIED | Add `getDriverSessionFromBearer(request)` sharing the session lookup |
| `lib/driver-cabinet/push.ts` | MODIFIED | Fan out to web and device; VAPID absence must not disable device sends |
| `TripScreenForToken.tsx` | MODIFIED | Becomes a renderer over the new loader |
| `app/api/driver/trip/[token]/progress`, `position` | MODIFIED | Delegate to the extracted handlers; same behaviour |
| `lib/rate-limit.ts` | MODIFIED | Keys for v1 routes |
| `lib/payments/cancel.ts`, `app/api/cron/reminder-24h`, `reminder-2h` | MODIFIED | Add push where only email goes today |
| `public/.well-known/`, `middleware.ts` matcher | NEW files / MODIFIED | Universal links / App Links |
| `tsconfig.json`, `vitest.config.ts`, `eslint.config.mjs`, `.vercelignore` | MODIFIED | Keep `apps/` out of the web toolchain |
| `middleware.ts` CSRF lists, web cabinet pages, `public/driver/sw.js`, SQL status writer | UNCHANGED | |

## Recommended Project Structure

```
repo root (Next.js app, unchanged location)
├── apps/driver/            # own package.json, lockfile, eas.json, app config
│   ├── app/                # screens
│   ├── src/{api,auth,push,queue,location}/
│   └── metro.config.js     # watchFolders: ../../shared; resolve zod from the app
├── shared/driver-api/      # contract, imported by both sides
├── app/api/driver/v1/      # API
└── lib/                    # rules (stay here; the app never imports lib/)
```

### Structure Rationale

- **Same repo, not a separate one.** An API change, its schema and the app change land in one PR, and the existing tests and GSD phases cover both. A second repo means copied types that drift.
- **No npm workspaces.** Workspaces would change the root lockfile and hoisting of the production site, and the Expo SDK pins its own React version while the site pins `react 19.2.3`. Keep two independent installs and one source folder of contracts. Pin the same `zod` version (`4.3.6`) on both sides. Metro resolution of `zod` from a file outside the app root is the one thing to prove in Phase 103.
- **Isolation is mandatory in the first commit.** `tsconfig.json` includes `**/*.ts` and excludes only `node_modules`, so `next build` would type-check `apps/driver` and fail the production deploy. Add `apps` to `tsconfig.json` `exclude`, vitest `exclude`, ESLint `globalIgnores` and `.vercelignore` (never ignore `shared/`). Set a Vercel "Ignored Build Step" so app-only merges do not redeploy the site.
- `eas.json` lives in `apps/driver/` and `eas build` runs from there (Expo monorepo build docs, LOW). Add a root `.easignore` if the upload is heavy.

---

## 1. Driver API

### Reuse or twin

All v1 paths are under `/api/driver/v1/`.

| Today | App route | Verdict | Reused logic |
|---|---|---|---|
| `POST cabinet/request-code` | `POST auth/code` | Twin (strict Origin) | `issueLoginCode`, same two rate-limit keys |
| `POST cabinet/verify` (sets cookie) | `POST auth/verify` returns `{token, expiresAt}` | Twin; **never sets a cookie** | `verifyLoginCode`, `createDriverSession`, same limit key |
| `POST cabinet/sign-out` | `POST auth/sign-out` | Twin | delete by token hash |
| `you/page.tsx` | `GET me` | New | `getDriverProfile`, `getDriverStats` |
| `(tabs)/offers/page.tsx` | `GET offers` | New | `listLiveOffers` |
| `POST cabinet/offers/[id]/respond` | `POST offers/[assignmentId]/respond` | Twin, plus replay | `respondToOffer` (session caller), `after(runEffects)` |
| `(tabs)/rides/page.tsx` | `GET rides?view=&month=` | New | `loadDriverRides`, `upcomingGroups`, `pastMonthView` |
| `rides/[assignmentId]/page.tsx` | `GET rides/[assignmentId]` | New | `resolveCabinetRide` + extracted trip loader |
| `POST trip/[token]/progress` | `POST rides/[assignmentId]/actions` | Twin | `driverTripRequestSchema` + extracted dispatcher |
| `POST trip/[token]/position` | `POST rides/[assignmentId]/position` (R2) | Twin | extracted handler, same RPCs |
| `POST cabinet/help`, `trip/[token]/help` | `POST help` (optional `assignmentId`) | Twin | `buildDriverWidgetConfig`, `driverHelpWidgetEnv` |
| `sign/[token]` page | field `nameSign` in trip detail | New field | `lib/name-sign.ts` |
| `POST cabinet/push` | `PUT/DELETE devices` | New | section 2 |
| none | `GET config` | New | minimum supported app version, feature flags |
| `POST /api/driver/respond` | none | Stays email-only | |

The three `trip/[token]` routes would accept a native POST today (protected but not strict). Still use v1: the app then never holds the permanent `trip_token`, disabling a driver cuts access on the next request (token routes do not check `cabinet_enabled`), and the web page stays free to change its contract.

### Trip detail loader

Move everything between the token lookup and the JSX of `TripScreenForToken.tsx` into `loadDriverTripView(token, { showDriverFee })`, returning the view state (`active | completed | ended`) and the `TripScreen` props. It must keep, in one place:

- the phone gate (`loadDriverReservationContent`: numbers only from pickup minus 1 h). The app refetches at `phonesUnlockAt`;
- the start gate (`buildTripView`), no-show availability, cash label, stops and stop marks, partner-change block;
- `positionSharing` (`booking_source === 'gnet' && isGnetPositionEnabled()`);
- money rules: only the driver's fee and the cash label, as formatted strings.

Existing tests read source files as text (`tests/driver-cabinet-security.test.ts`, `tests/driver-cabinet-isolation.test.ts`). Moving selects will need them updated, and v1 must be added to their scan roots so the same column and write gates apply.

Return ISO dates, not only server labels: `pragueDayLabel` yields relative words that go stale in a cached screen.

### Versioning

- `/api/driver/v1/` in the path. Inside v1, changes are additive only; the app ignores unknown fields and treats unknown enum values as "update the app".
- `GET config` returns `minVersion`; the app sends `X-App-Version`. Ship the forced-update screen in release 1: an installed app cannot be rolled back.
- A breaking change means `/v2` beside `/v1` until old builds are gone.
- The contract schemas are shared, but the server still validates every request. Note that `driverTripRequestSchema` is `.strict()`: strip envelope fields (`actionId`, `ageMs`) before passing the body in.

### Token auth

| Question | Recommendation |
|---|---|
| Token | Existing: `randomBytes(32).base64url`, only sha256 stored in `driver_sessions` |
| Transport | `Authorization: Bearer <token>`; validate with `isDriverSessionTokenShape` |
| Storage | `expo-secure-store` with `keychainAccessible: AFTER_FIRST_UNLOCK`. The default `WHEN_UNLOCKED` would break the locked-screen sender in R2 |
| Expiry | Web keeps fixed 30 days. For `client='app'`, slide: when under 23 days remain, set `expires_at = now + 30 d` (at most one write a week) |
| Refresh token | None. The token is opaque and checked in the database on every request, so a second token adds nothing |
| Revocation | Already works: `cabinet_enabled=false` is checked per request and `app/api/admin/drivers/[id]/cabinet/route.ts` deletes sessions |
| 401 | App returns to sign-in and keeps the R2 queue for the same driver |

Migration (next number is 126): `driver_sessions` + `client text not null default 'web' check in ('web','app')`, `app_version text`, `last_seen_at timestamptz`.

### Middleware and CSRF

- `checkCsrf` only acts on listed prefixes. `/api/driver/v1` matches none of `/api/driver/respond`, `/api/driver/trip`, `/api/driver/cabinet`, so native POSTs with no `Origin` pass. Leave it unlisted.
- This is safe only because v1 is **bearer-only**: it must never call `cookies()` and never set one. React Native's HTTP stack keeps cookies, so a stray `Set-Cookie` would be replayed silently. Add a source-gate test for both rules.
- `/api/*` still passes through `updateSession`; with no Supabase cookies it changes nothing.
- No CORS headers are needed for a native client.

### Rate limits

`checkRateLimit` **allows everything for a path that has no entry in `LIMITS`**. Every v1 route needs a key. Key signed-in routes by `sessionId`, not IP (mobile carriers put many phones behind one address). Sign-in routes keep IP + hashed email, fail-closed, sharing the cabinet's keys so the guessing budget does not double.

### Replay safety (needed already in release 1)

`respondToOffer` answers `not_available` when the assignment is no longer `pending`. A lost response on "Accept" followed by a retry would tell the driver the offer is gone. In the v1 adapter: if the driver's own newest assignment already has the requested status, answer `200 {replay: true}` without re-running effects.

---

## 2. Native push

### Tables

```sql
driver_devices (
  id uuid pk, driver_id uuid not null → drivers on delete cascade,
  session_id uuid not null unique → driver_sessions on delete cascade,
  platform text check in ('ios','android'), push_token text not null unique,
  app_version text, permission text check in ('granted','denied','undetermined'),
  last_seen_at, created_at, updated_at )          -- RLS on, no policies

driver_push_deliveries (
  id uuid pk, driver_id, device_id → driver_devices on delete set null,
  kind text, booking_id uuid, assignment_id uuid,  -- no FK, see below
  provider_ticket_id text, status text check in
    ('queued','accepted','failed','provider_ok','opened'),
  error_code text, sent_at, receipt_checked_at, opened_at )
```

The `session_id` cascade removes the token on sign-out and on driver disable with no extra code. Sessions that merely expired are not deleted; the sender still sends (payloads carry no personal data) and the tap leads to sign-in.

**Purge and erasure:** `gnet_test_purge_scan` (migration 122) stops on an `unknown_dependent` foreign key to `bookings` or `driver_assignments` from a table outside its list. So either keep `booking_id` / `assignment_id` without foreign keys and add the table to the purge lists by name, or add the FK and update the purge functions in the same migration. Also add both new tables to the driver-data retention note.

### One sender

Keep the signature `sendDriverPush(supabase, driverId, payload) → {sent, pruned}` and its never-throws contract. Inside: `Promise.allSettled([sendWeb(...), sendDevices(...)])`. Callers keep the same call: `lib/driver-cabinet/offer-notify.ts`, `lib/gnet-partner-notify.ts` (2), `lib/fleet-release-notify.ts`, `app/api/admin/bookings/[id]/vehicle/route.ts`.

- Extend `DriverPushPayload` with `kind` and optional `assignmentId` / `bookingId` (one added line in each caller above; web push behaviour unchanged). The app routes on those, never on the web `url`.
- Keep the D-12 rule: no passenger name, fee, reference or token on a lock screen. (The partner-cancel push body includes the booking reference today; keep it or align it deliberately.)
- Transport: Expo Push Service with its access-token security switched on. `DeviceNotRegistered` deletes the device row, the twin of today's 404/410 prune.
- A driver with both web push and the app gets two alerts. Accept that during beta; the driver turns the web toggle off. Do not add suppression logic that could silence the fallback.

**Gaps in "alerts":** an office cancel (`lib/payments/cancel.ts`) and the 2 h / 24 h driver reminders (`app/api/cron/reminder-*`) send email only. Add push there.

### Delivery tracking

State honestly what each step proves (Expo docs, LOW):

| Status | Proves |
|---|---|
| `accepted` (ticket) | Expo took the message |
| `provider_ok` (receipt, about 15 min later, gone after 24 h) | APNs or FCM took it, **not** that the phone got it |
| `opened` (app calls `POST v1/notifications/[id]/ack`) | The driver reacted |

For the office, the useful signal is "has the driver seen this offer": record when `GET offers` first returns an assignment, or on `opened`. Email remains the guaranteed channel.

Receipts: schedule a delayed QStash call (the pattern in `lib/qstash.ts`) to a new secret-protected `/api/cron/push-receipts`, with a daily sweep as backstop (Vercel crons here are daily).

---

## 3. Position (release 2)

**Reuse the rules completely; add only an entry point.** `driver_position_report` still decides identity, window and pacing, and `relayPosition` still runs in `after()`. The v1 route reads the assignment by `(id, session driver_id)`, takes its `trip_token` server-side and calls the extracted handler. Constants and `positionBodySchema` move to (or are re-exported from) `shared/driver-api/`. No migration.

Rules the background sender must honour (`lib/gnet-position-rules.ts`):

- only when `positionSharing` is true: partner (GNet) trips, `en_route` or `on_location`. Site bookings are never tracked;
- send the newest fix only, at most every 30 s plus jitter; `ageMs` at most 60 000; accuracy at most 1000 m. **Never queue or batch positions**;
- iOS has no time interval in `expo-location`, so throttle in the task; a standing car may produce no events;
- `closed` / `unavailable` stop the watch; report `denied` / `unavailable` state as the web hook does.

**Likely no "Always" permission needed.** `expo-location` `startLocationUpdatesAsync` checks only foreground permission on iOS, and skips the background check on Android when a `foregroundService` option is given (module sources, LOW). Start it from the "On my way" tap while the app is visible, stop it when the window closes, show the iOS indicator and the Android notification, and keep `ACCESS_BACKGROUND_LOCATION` out of the manifest. Google then asks for a foreground-service-type declaration with a demo video instead of the background-location review (Play help, LOW). This would remove most of the reason for the schedule risk; prove it on real phones in the first release 2 spike before relying on it. Limits: iOS updates stop if the user swipes the app away; Android vendors differ.

---

## 4. Offline step queue (release 2)

### What the server already guarantees

`driverTripStep` is idempotent by state: if `booking.status` already equals the step's target it answers `200 {replay: true}`. Otherwise only the one next step is accepted, then written by compare-and-set through `advance_booking_status`. Stop marks, cash confirm, no-show request and partner "Seen" are replay-safe too. **Do not add a second idempotency mechanism into the status writer.**

### Queue rules

- One persistent FIFO per assignment, one request in flight, next only after a definite answer.
- `200` (including replay): drop. Network, `408`, `429`, `5xx`: keep, back off. `401`: hold, sign in, resume only for the same driver.
- `409 step_conflict`: take the server's `status`; drop queued steps already at or behind it, show "the office updated this trip", continue with the rest only if the next one is now valid.
- `400 invalid_token` / not available (reassigned, cancelled, declined): drop the whole queue for that assignment and say so.
- `409 too_early`: drop and show the unlock time.
- Each entry carries `actionId` (UUID) and `ageMs` (elapsed since the tap, computed by the app; never send the phone's clock, the same rule as positions).

### The timestamp problem (owner decision)

Times are stamped by the server at **sync**: `completed_at`, the status log, stop marks (`driver_mark_stop` has no time parameter on purpose), no-show countdown from arrival, GNet status times. Recommendation: keep authoritative times as they are and record `received_at - ageMs` as evidence in a new `driver_step_events(action_id pk, assignment_id, action, age_ms, received_at, outcome)` table shown to the office. Do not let a phone-supplied time drive fees. Same purge-list note as section 2.

### Interactions

- While a step is queued, the server still shows the old status, so a position request answers `closed`. The app must **not** stop location on `closed` while that assignment has queued steps; pause sending, flush, then resume.
- Flush from: connectivity restored, app foreground, and the location task while a trip is running.
- A burst of four steps at reconnect is within the 20/min limit; key that limit by session.
- An office rollback of a status can let an older queued step apply again. Cap queue age (for example 12 h) and show the office the `ageMs` evidence.
- Offline reading needs a cached trip view (including the name sign text). Wipe it on sign-out and reassignment. Phones are absent until the server releases them.

---

## 5. Where the code lives

`apps/driver` in this repo, contracts in `shared/driver-api/` (see Project Structure). The app imports only from `shared/`, never from `lib/` (which pulls in `server-only` code, `next/headers` and the service client). The server imports `@/shared/driver-api`.

---

## 6. Environments

| Environment | API | Database | Used by |
|---|---|---|---|
| dev | local `preview_start` or staging | staging | simulator, dev builds |
| staging | second Vercel project on a stable domain | second Supabase project | internal test builds, destructive tests |
| production | rideprestigo.com | production | beta with real drivers, **store review**, release |

**Staging build-up**
- Schema: `supabase db dump` (schema only) from production as the baseline, then seed `pricing_globals` and fixtures. Include storage buckets and check triggers. The calendar trigger returns early when its Vault secrets are absent (migration 063); leave them and the outbox-kick secrets unset, and confirm the outbox kick behaves the same.
- Vercel: custom environments need Pro; a second project tracking a `staging` branch works on any plan. Preview deployments are unsuitable (they fail here for missing Supabase env, and deployment protection would block the app).
- Env: separate Upstash, QStash and VAPID; Resend restricted to team addresses; no GNet, live Stripe or EspoCRM/Chatwoot credentials.
- Supabase Free allows two active projects and pauses an idle one after about a week (LOW). Confirm which plan production is on.

**Demo driver for reviewers (on production)**
- `drivers.is_test = true`, `cabinet_enabled = true`. Phase 100 already guarantees a test driver takes only test bookings and test trips stay out of statistics and the office calendar.
- The reviewer cannot read the mailbox that gets the code. Add a fixed code from env (`DRIVER_DEMO_EMAIL`, `DRIVER_DEMO_CODE`), accepted only when the driver row is `is_test`, constant-time compare, existing fail-closed limits, off when unset. Ship it as a `security:` change.
- Test bookings today come from GNet test senders. Add a small seeder (cron or script) that keeps a live offer, an accepted ride with pickup about an hour ahead (the start gate locks "On my way" earlier) and a past ride, and recreates them after a reviewer finishes.
- Verify which side effects a test booking still triggers (client email, CRM sync, payment engine) before review, and use internal addresses with no payment data.
- Apple asks for working demo access and a live backend (guideline 2.1, LOW).

**Distribution flag for the roadmap:** a public App Store app meant only for one company's drivers risks rejection under guideline 3.2. Plan **unlisted distribution** (submit for review with a note, then file Apple's request form). Beta or prerelease builds are refused, and anyone with the link can install, which the invite-only sign-in already covers (LOW).

---

## Data Flow

### Key Data Flows

1. **Sign-in:** `auth/code` → email → `auth/verify` → token in secure store → `PUT devices` with push token.
2. **Offer:** admin assign → `notifyCabinetDriverOfOffer` → email + `sendDriverPush` → web and device → tap → app routes by `kind` → `GET offers` → respond → `runEffects` (unchanged emails).
3. **Step:** tap → `POST rides/[id]/actions` → `driverTripStep` → `advance_booking_status` → `trip_progress` mirror, GNet push, emails as today.
4. **Step offline (R2):** tap → local queue → later the same route with `ageMs` → same writer, plus a `driver_step_events` row.
5. **Position (R2):** location task → `rides/[id]/position` → `driver_position_report` → `after(relayPosition)`.

The one new behaviour in the data model is that a driver's identity now arrives two ways (cookie, bearer) into one session table. No booking-status flow changes.

---

## Architectural Patterns

### Pattern 1: Two thin adapters, one rule set

**What:** web route and v1 route differ only in authentication, addressing and envelope; both call one `lib/` function. `respondToOffer` already does this with `caller.kind`.
**Trade-offs:** a few extracted files now; no drift later.

```typescript
export async function POST(request: Request, ctx: { params: Promise<{ assignmentId: string }> }) {
  const session = await getDriverSessionFromBearer(request)   // never cookies()
  if (!session) return json({ error: 'unauthorized' }, 401)
  // rate limit by session.sessionId (key must exist in LIMITS)
  // load assignment by (assignmentId, session.driverId), then the SAME driverTripStep / markStop / ...
}
```

### Pattern 2: Server decides, app renders

**What:** gates (start time, phone visibility, no-show, position window, money) are evaluated on the server and sent as facts (`unlocksAt`, `phonesUnlockAt`, `positionSharing`, formatted labels).
**Why:** a store app updates slowly; a rule changed on the server takes effect at once.

### Pattern 3: Retry-safe by state, not by key

**What:** every write answers success when the desired state already holds. `actionId` is for evidence and logs only.

## Scaling Considerations

A few dozen drivers; load is not the constraint. What breaks first:

1. **Database headroom** (production has hung on memory before): keep list endpoints to the existing queries, poll no faster than the web cabinet's 30 s, refetch on push and foreground.
2. **Position writes** in R2: one gate call per driver per 30 s plus two reads in v1. Fine at this size.
3. **Shared IP limits:** solved by session-keyed limits.

## Anti-Patterns

| Anti-pattern | Why wrong | Instead |
|---|---|---|
| Wrapping `/driver` in a WebView | Apple 4.2 minimum functionality; no native token or queue | Native screens over v1 (WebView for help chat only) |
| Adding v1 to the CSRF lists, or letting v1 accept the cookie | Breaks native, or opens CSRF | Bearer only, unlisted |
| App talking to Supabase directly | All rules and RLS posture assume the service-role server | v1 only |
| Trip token as the app's key | Permanent link, no revocation by session | `assignmentId` + bearer |
| Syncing statuses by writing the latest status | Skips steps, emails, GNet order | Replay each step in order |
| A second status writer for offline sync | Breaks the single-writer invariant | `advance_booking_status` via `driverTripStep` |
| npm workspaces "for type sharing" | Changes the production install | Plain `shared/` folder |

## Integration Points

### External Services

| Service | Pattern | Notes |
|---|---|---|
| Expo Push → APNs/FCM | Server-side send + receipts | Access token in env; new credentials for both stores |
| QStash | Delayed receipts check | Existing pattern |
| Chatwoot | WebView of the chat with the HMAC identity from `POST help` | `/driver/trip/help` reads config from `sessionStorage`, so a WebView must inject it, or use Chatwoot's React Native widget. Spike in Phase 103 (LOW) |
| Google / Waze navigation | Reuse `lib/driver-nav-url.ts` URLs (move to `shared/`) | |
| Maps in the app | Separate keys restricted to bundle id / package | Do not reuse the web key |

### Universal links (recommended for release 1)

Offer emails link to `/driver/offers`; with links set up they open the app, and the web cabinet still serves anyone without it. Files go in `public/.well-known/`. **The current matcher excludes `.txt` but not `.json`, and `apple-app-site-association` has no extension**, so both files would fall into locale routing and 404. Exclude `.well-known/` in `middleware.ts` and extend `tests/middleware-matcher.test.ts`. Claim only `/driver/offers` and `/driver/rides*`, not the police-presentable `/driver/trip/[token]` or `/driver/sign/[token]`.

---

## 7. Suggested build order

| Order | Phase | Contents | Depends on |
|---|---|---|---|
| 1 | **103** Accounts and foundation | Store account checks, distribution decision (unlisted); `apps/driver` **with repo isolation in the same commit**; `shared/driver-api` + Metro proof; staging (schema dump); signed builds, crash reporting; spikes: push token on a real phone, help chat in WebView | none |
| 2 | **104** Driver API | Migration 126 (session columns, `driver_devices`); bearer auth; reads (trip-loader extraction first, under existing tests); writes with replay; `config` + minimum version; rate-limit keys; demo-code sign-in; source-gate tests; web cabinet regression check | 103 (contract folder, staging) |
| 3 | **105** App core | Sign-in, offers, rides, trip screen and actions, navigation, name sign, help chat, forced update, universal links | 104; can start on auth + contract while reads finish |
| 4 | **106** Alerts (release 1 only) | Device registration, fan-out in `sendDriverPush`, deliveries + receipts, tap routing, ack, missing pushes (office cancel, reminders) | 104 (devices), 105 (routing). Server half can run beside 105 |
| 5 | **107** Beta, review, release 1 | Demo seeder, real-driver test builds 1 to 2 weeks before submission, privacy forms, unlisted request, submission (target early March 2027), release | 105, 106 |
| 6 | **Release 2** (split out of the draft's 106; roadmapper numbers it) | Spike: foreground-only location with locked screen; v1 position; step queue, `driver_step_events`, cached trip view; store declarations; update | 107 approved; owner decision on offline timestamps |

**Ordering rationale**
- The isolation edits come first because without them the next merge to `main` can fail the production build.
- The API precedes screens: it is the only hard dependency of everything else, and the trip-loader extraction carries the most regression risk for the web cabinet.
- Push follows core because tap routing needs screens, but push credentials are proved in 103 so they do not surprise the schedule.
- v8.0 starts at the first submission, so release 2 will compete with it. Plan it as a small, separate phase.

**Needs deeper research at planning time:** 103 (distribution, staging, Metro), 104 (side effects of test bookings), 106 (Expo receipts and Android channels), release 2 (location permissions and Play declaration on real devices).

## Open questions

- Which Supabase and Vercel plans are active? It decides how staging is built.
- Does a test booking's status change still send client email or CRM sync? Not traced here.
- Offline step times: evidence only (recommended), or should any of them count for waiting and no-show?

## Sources

**Codebase (HIGH):** `middleware.ts`; `lib/driver-cabinet/{auth,offers,rides,ride-detail,profile,push,offer-notify}.ts`; `lib/{driver-offer,driver-trip-step,booking-status-service,trip-token,name-sign,rate-limit,gnet-position,gnet-position-rules,gnet-test-flag,stop-marks,no-show}.ts`; `app/api/driver/**`; `app/(internal)/driver/**`; `public/driver/sw.js`; migrations 063, 084, 100, 115, 121, 122, 123; `tsconfig.json`, `vitest.config.ts`, `.vercelignore`; driver-cabinet tests.

**External (LOW per the confidence seam):**
- https://docs.expo.dev/push-notifications/sending-notifications/
- https://docs.expo.dev/versions/latest/sdk/securestore/
- https://docs.expo.dev/versions/latest/sdk/location/
- https://docs.expo.dev/build-reference/build-with-monorepos/
- https://github.com/expo/expo (expo-location `LocationModule.kt`, `LocationModule.swift`)
- https://developer.apple.com/app-store/review/guidelines/
- https://developer.apple.com/support/unlisted-app-distribution
- https://support.google.com/googleplay/android-developer/answer/13392821
- https://supabase.com/docs/guides/platform/billing-faq
- https://supabase.com/docs/guides/platform/free-project-pausing
- https://vercel.com/docs/deployments/environments

---
*Architecture research for: Prestigo v7.0 driver app*
*Researched: 2026-12-25*
