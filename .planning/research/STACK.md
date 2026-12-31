# Stack Research

**Domain:** Store-published driver app (iOS + Android) on top of the existing Next.js / Supabase product
**Milestone:** v7.0 Mobile App (additions only)
**Researched:** 2026-12-25 (all versions and store pages below were checked on this date)
**Confidence:** HIGH for versions (npm registry) and store rules (Apple/Google pages); MEDIUM for locked-screen position and shared-folder setup until proven on real devices

How to read the confidence marks: HIGH = official page or package source read today; MEDIUM = official but incomplete, or my design judgement; LOW = community report or memory. Web pages were read through a fetch tool that extracts text, so re-check any quote at the source before pasting it into a store form. (The GSD `classify-confidence` seam returns LOW for every web provider, so these marks are by source type. Context7 was not available to this agent.)

## Recommendation

**Build a new Expo (React Native) app in a standalone `mobile/` folder of this repo. Do not wrap the web cabinet with Capacitor.**

Why (HIGH unless marked):

1. **The cabinet cannot be bundled.** Its lists are server-rendered pages reading a cookie. Capacitor ships a static `webDir`; loading the live site via `server.url` is documented as "not intended for use in production". So Capacitor also needs a JSON API and a rewritten client UI, which removes its only advantage.
2. **Review risk.** Apple 4.2: "Your app should include features, content, and UI that elevate it beyond a repackaged website." A remote-URL wrapper of the cabinet is the textbook case. A native UI with native push, secure sign-in, offline name sign and trip tracking is not (MEDIUM: review is a human judgement).
3. **Offline and locked screen.** Release 2 needs a local queue and position with the screen off. In a WebView, Android throttles HTTP from the background after about 5 minutes (documented by the Capacitor background-geolocation plugin), so both would have to be written natively anyway.
4. **Team fit.** TypeScript and React, cloud builds, no Xcode or Android Studio project to maintain by hand.

## Three findings that affect the roadmap

### F-1. Release 2 probably does not need "background location" permission at all (MEDIUM-HIGH)

Start position tracking from the driver's "On the way" tap, as a trip-scoped foreground service, and stop it at trip end. Then:

- **Android:** a location foreground service started while the app is visible keeps access with only "while in use" permission. Do **not** declare `ACCESS_BACKGROUND_LOCATION`. `expo-location` source (58.0.24, `LocationModule.kt`) says so explicitly: a user-initiated foreground service "does NOT require the background location permission".
- **iOS:** "When In Use" plus the `location` background mode is enough; the blue indicator shows. Same source on iOS only checks foreground permission.
- **Still required:** Google Play's foreground-service declaration (App content) with a description, user impact, a demo video and use case "Navigation" (its own example: ride tracking for a rideshare app). Apple review notes explaining the background mode (2.5.4).
- **Conflict to resolve on devices:** Expo's documentation page says iOS background location needs "Always"; the package source and Apple's Core Location material indicate When In Use suffices for a session started in the foreground. Prove it in the first phase on one real iPhone and two Android phones.
- **Limits:** tracking cannot be started from a push while the app is closed, and it stops if the driver swipes the app away (iOS) or a vendor battery killer ends it (some Android). Keep the dispatcher's "no position" signal.

Google still says that foreground-service use "equivalent to background access" falls under the background rules, so the tracking must be visibly user-started and end with the trip. This does not change the owner's two-release split, but the reason for it (Google's separate background-location review) likely disappears.

### F-2. Release 1 has a parity hole: partner-trip position

The web trip screen has sent the driver's position to GNet since 2026-12-25 (screen open), and stop marks record a one-shot position. A release 1 app with no location at all would make GNet trips worse than the web cabinet.

**Recommendation (owner decision):** release 1 includes **foreground-only** location (app open, screen kept awake), reusing `POST /api/driver/trip/[token]/position` and the stop-mark `geo` field. No background mode, no foreground service, no extra Google declaration for background access.

### F-3. Store deadlines that land inside this milestone (HIGH)

| Date | Rule | Effect |
|------|------|--------|
| 2027-01-27 | Google: every app requesting `ACCESS_FINE_LOCATION` must file a precise-location declaration; Android 17 targets must use the location button for one-time or infrequent requests | Applies to release 1 if it has any location. Declare "Live tracking" |
| April 2027 | Apple: uploads must be built with the iOS 27 SDK or later and target iOS 15+ | Release 2 and every update. Build on iOS 27 from day one |
| 2026-08-31 (in force) | Google: new apps and updates target API 36+ | Met by SDK 58 and 59 |
| August 2027 | Google: target API 37 (announced; search result, MEDIUM) | SDK 59 already targets 37 |

## Recommended Stack

### Core Technologies

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Expo SDK (`expo`) | **59.x** once stable (today `59.0.7` on `next`, beta since 2026-12-16, stable planned early January 2027). Fallback: `58.1.5` (stable) | App framework, native modules, config plugins | Starting a new app in January on 59 avoids an upgrade in the middle of review. It targets Android API 37 |
| React Native | `0.89.1` (SDK 59) / `0.88.2` (SDK 58) | Runtime | Fixed by the SDK; never choose it separately |
| React | `19.3.0` | UI | Fixed by the SDK. The web app pins `19.2.3`, which is why the app must not share `node_modules` |
| `expo-router` | `~59.0.7` / `~58.1.2` | Screens, deep links from push | File-based routes, same mental model as App Router |
| EAS Build + EAS Submit (`eas-cli`) | `28.5.0` | Cloud build, signing, upload to both stores | No local Xcode needed (see Build pipeline) |
| Node | 24 (already required by the repo) | Tooling | SDK 58 needs 22.13+ / 24.3+; same is true of 59 |

(Expo now markets these as "Expo Build/Submit/Update"; the CLI is still `eas`.)

### Supporting Libraries (mobile)

Install all `expo-*` and React Native packages with `npx expo install`, which picks the SDK-matched version. Versions shown as SDK 59 / SDK 58.

| Library | Version | Purpose | Release |
|---------|---------|---------|---------|
| `expo-notifications` | `~59.0.3` / `~58.1.12` | APNs + FCM permission, token, channels, tap handling | 1 |
| `expo-secure-store` | `~59.0.1` / `~58.0.4` | Session token in Keychain / Keystore | 1 |
| `expo-location` | `~59.0.4` / `~58.0.24` | Position (foreground in 1, foreground service in 2) | 1 (see F-2), 2 |
| `expo-task-manager` | `~59.0.2` / `~58.0.17` | Task that receives locked-screen positions | 2 |
| `expo-sqlite` | `~59.0.3` / `~58.0.20` | Cached rides and name sign (1); step queue (2) | 1, 2 |
| `@react-native-community/netinfo` | `12.1.2` / `12.0.1` | Reconnect trigger, offline banner | 1 or 2 |
| `expo-keep-awake`, `expo-brightness`, `expo-screen-orientation` | `~59.0.0` each / `~58.0.x` | Name sign: landscape, bright, never sleeps | 1 |
| `react-native-webview` | `17.1.0` / `14.0.1` | Help chat only | 1 |
| `@sentry/react-native` | `~8.28.1` (SDK-pinned; npm latest is 8.41.0, do not force it) | Crash and error reporting with source maps | 1 |
| `expo-updates` | `~59.0.3` / `~58.0.25` | Over-the-air JS fixes | 1 |
| `expo-font`, `expo-splash-screen`, `expo-haptics`, `expo-constants`, `expo-dev-client` | SDK-matched | Brand fonts, launch, tap feedback, EAS project id, dev builds | 1 |
| `lucide-react-native` + `react-native-svg` | `1.96.0` + SDK-matched | Same icon set as the web (`lucide-react`) | 1 |
| `@tanstack/react-query` | `5.108.10` | Reads only: refetch on foreground and push tap, retry, loading states | 1 |
| `zod` | `4.3.6` (same pin as web) | Validate API answers with the shared schemas | 1 |

Navigation needs no library: `Linking.openURL` with the existing builders in `lib/driver-nav-url.ts` (Google Maps, Waze), plus an Apple Maps link on iOS. Phone calls: `tel:`.

### Server additions (web app)

| Addition | Version | Purpose |
|----------|---------|---------|
| `expo-server-sdk` | `8.1.0` (ESM, Node >= 22.12; repo is on 24) | Send pushes, read receipts. **The only new web dependency** |
| `/api/driver/v1/*` | new routes | Bearer-token JSON API over the existing `lib/driver-cabinet/*` |
| 2-3 migrations (next is 126) | SQL | Device tokens, push delivery ledger, step idempotency keys |

### Development Tools

| Tool | Notes |
|------|-------|
| `jest-expo` (`~59.0.3` / `~58.0.18`) + `@testing-library/react-native` `14.1.1` | App tests. Keep pure logic in `shared/` so the root vitest covers it |
| `npx expo-doctor` | Run in the verify step before each build |
| Two or three real phones | Push, locked-screen position and OEM battery behaviour cannot be proven in a simulator |

## Integration with the existing repo

### Folder layout: standalone folder, no npm workspaces

```
/              Next.js app (unchanged, Vercel root)
/mobile/       Expo app: own package.json, own package-lock.json, eas.json
/shared/       pure TypeScript: API schemas and types, trip step order, nav URL builders, formatting
```

- **Why not workspaces:** RN 0.88/0.89 needs React `^19.3.0`, the web pins `19.2.3`; hoisting risks duplicate React (Expo: "will cause runtime errors") and would change the Vercel install, where merge to `main` is a production deploy.
- **Metro:** add `../shared` to `watchFolders` and point `resolver.nodeModulesPaths` at `mobile/node_modules`. Expo's "remove watchFolders" advice applies to workspace setups, which this is not. MEDIUM: prove with one EAS build in the first phase.
- **`shared/` rules:** no `next/*`, no `node:*`, no Supabase client, no `process.env`, relative imports only, `zod` the only dependency. Test date formatting under Hermes (`Intl` time zone `Europe/Prague`).

**Required root changes in the same commit that creates `mobile/`** (HIGH, read from repo config):

| File | Change | Otherwise |
|------|--------|-----------|
| `tsconfig.json` | add `"mobile"` to `exclude` | `include: **/*.ts` pulls the app into `next build` and the production build fails |
| `eslint.config.mjs` | add `mobile/**` to `globalIgnores` | Web lint runs on RN code |
| `vitest.config.ts` | exclude `mobile/**` | Jest tests run under vitest and fail |
| `.vercelignore` | add `mobile` | App sources uploaded with every deploy |

### Auth and API

- Reuse `driver_sessions` (hashed opaque token) and the email code. Return the token in the JSON body; the app stores it with `expo-secure-store` using `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`, so the location task can read it with the screen locked (the default "when unlocked" cannot).
- **Do not call `/api/driver/cabinet/*` from the app.** It is in `CSRF_STRICT_ORIGIN_REQUIRED`; native requests send no `Origin` and get 403. A new `/api/driver/v1/*` prefix is outside both CSRF lists. It must accept **only** the `Authorization` header, never cookies.
- Rate-limit by session, not only by IP (mobile carriers share addresses).
- Send app version and platform on each request and support a server-side "please update" answer. Old installs live for months.
- Longer or sliding session expiry: a fixed 30-day logout before a 05:00 pickup is a real failure.
- **Store review login (blocker if forgotten):** Google requires reusable credentials that bypass one-time codes; Apple 2.1 requires a demo account. Add an env-gated fixed code for exactly one `is_test` driver with seeded rides that never reach GNet, the calendar or real clients.
- Universal links (email button opens the app) are optional. If added, exclude `/.well-known/` in the `middleware.ts` matcher: `assetlinks.json` and `apple-app-site-association` are not in the excluded extensions and next-intl would 404 them.

### Push with delivery tracking

Use **Expo Push Service** from Vercel (free; 600/s; 100 per request). Direct APNs/FCM gives the same level of proof for far more code.

What can be proven (HIGH, Expo docs):

| State | Source | Meaning |
|-------|--------|---------|
| `sent` | push ticket | Expo accepted. "not that it was received by the user" |
| `handed_over` | push receipt, check after ~15 min, gone after 24 h | APNs/FCM accepted. Still not device delivery |
| `shown_in_app` / `opened` | app foreground listener, notification response listener | Device had it |
| `seen` | the offers endpoint returned this offer to the driver's device | The fact the business cares about |

- Design escalation on `seen`, not on "delivered": offer not seen in N minutes, alert the operator. Keep the offer email.
- Schedule receipt checks with the **existing QStash** (`@upstash/qstash`); the Vercel crons here are daily.
- `DeviceNotRegistered`: delete the token. Turn on Expo's enhanced push security and keep the access token in Vercel env.
- Android: create an "offers" channel with high importance before asking for permission; send `priority: high`. iOS: `interruptionLevel: time-sensitive` for offers and pickup reminders (add the time-sensitive entitlement in app config; MEDIUM, not covered by Expo's page). Do not request Critical Alerts.
- Do not rely on silent/data-only pushes for state: the OS may drop them, and Apple advises no more than two or three per hour.
- Apple 4.5.4: the app must work with push denied, and pushes should carry no sensitive data. Keep the existing lock-screen rule (no passenger name, fee, reference or token).
- True on-device delivery receipts need an iOS Notification Service Extension and custom Android code. Not in scope.
- Credentials: APNs key (`eas credentials`), Firebase project with FCM V1 service-account key uploaded to EAS, `google-services.json` in the app. The key file never goes into git.

### Offline queue (release 2)

Own small outbox table in `expo-sqlite`: client UUID, trip, step, `occurred_at`, attempts, state. One sequential flusher, triggered by app foreground, NetInfo reconnect, each new tap and each location-task tick. Server side: idempotency key plus `advance_booking_status` compare-and-set; `occurred_at` accepted within bounds; on conflict stop the queue and show the driver. No sync framework, and no `expo-background-task` in the first version (OS decides when it runs).

### Position (release 2)

```jsonc
// app config: release 2
["expo-location", {
  "isIosBackgroundLocationEnabled": true,        // UIBackgroundModes: location
  "isAndroidForegroundServiceEnabled": true,     // FOREGROUND_SERVICE_LOCATION
  "isAndroidBackgroundLocationEnabled": false    // keep false, see F-1
}]
// release 1: all three false
```

Pass `foregroundService` to `startLocationUpdatesAsync`; `timeInterval` is Android-only, so set iOS `distanceInterval` and auto-pause so a standing car still reports. Keep the server's existing pacing. Adding this is a native change: it needs a new store build, not an OTA update.

### Help chat

A `react-native-webview` screen loading a small server page authorised by a short-lived one-time ticket that mounts the existing Chatwoot widget. Do not use `@chatwoot/react-native-widget` (latest `0.0.21`, last published 2024-10-14). Chatwoot replies will not push to the app by themselves; forwarding them through the Chatwoot webhook is a separate, optional task.

### Map on the trip screen

The web screen draws a route map. Recommendation: **no interactive map in release 1** (the driver navigates in Google Maps or Waze); if the owner wants parity, serve a static route image from the API. `react-native-maps` adds a second Google key and SDK for little value. Owner decision.

### Crash reporting

Sentry with its Expo config plugin; `SENTRY_AUTH_TOKEN` as a sensitive EAS variable; run the source-map upload after each OTA update. Free plan: 5,000 errors/month, 1 user, 30 days. `sendDefaultPii: false`, and scrub trip tokens from URLs and breadcrumbs (the position and progress routes carry the token in the path).

### OTA updates

EAS Update with `runtimeVersion: { policy: "fingerprint" }`, so a JS update never lands on an incompatible binary. Use for bug fixes only.

- Apple program licence 3.3.1 B: interpreted code may be downloaded if it "does not change the primary purpose of the Application" and does not bypass OS security.
- Google Device and Network Abuse: no self-update outside Play and no downloaded dex/JAR/.so; code run by an interpreter such as JavaScript is excepted.
- Never use OTA to switch on something reviewers did not see (for example position tracking).

### Build, signing, submission

- Profiles in `eas.json`: `development` (dev client), `preview` (TestFlight and Play internal testing for own drivers), `production` with auto-submit.
- Signing is managed by EAS (iOS certificate and profile, APNs key, Android upload key; Play App Signing). Use an App Store Connect API key and a Google service-account key for submit. The first Android submission lands on internal testing as a draft until the listing is complete.
- Organisation accounts: the 12-tester/14-day closed test applies to **personal** accounts created after 2023-11-13 (official page names personal only; the explicit organisation exemption is from a community guide). Confirm in Play Console.
- Free plan: 15 Android + 15 iOS builds a month, low priority, 90+ minute waits at peaks. Budget Starter ($19/month) for the submission month. OTA on Free covers 1,000 monthly users.
- **This Mac cannot build iOS 27 locally:** it is Intel on macOS 15.7.4 with no Xcode; Xcode 27 needs macOS 26.6+. Plan on cloud builds and physical devices. EAS lists an Xcode 27.1 image for SDK 58; no SDK 59 image was listed yet, check before committing to 59.
- **Upload safety:** EAS uploads the repository, and this checkout style carries untracked local scripts. Build from a clean checkout. If you add `.easignore`, it **replaces** `.gitignore` entirely, so copy every ignore rule (especially `.env*`) into it.

### Distribution choice (decide before submission)

- **Apple: request unlisted distribution.** Apple describes it for limited audiences such as partners and employees, installable from the App Store by direct link, hidden from search. Fits own drivers and subcontractors on personal phones. Submit to App Review first, note it in Review Notes, then file the request; approval time is unknown (forum reports range from days to weeks, LOW), and some developers report public business-only apps being refused under 3.2 (LOW).
- **Google: public listing with login.** Private managed-Play apps need organisation device management, which subcontractors do not have.
- Sign in with Apple is **not** required (4.8 exempts apps using only the company's own sign-in). In-app account deletion is **not** required because the app creates no accounts (Apple 5.1.1(v), Google account-deletion policy). A privacy policy covering driver location and the store privacy forms are required.

## Installation

```bash
# App (run at repo root; use default@sdk-58 if 59 is not stable yet)
npx create-expo-app@latest mobile --template default@sdk-59
cd mobile
npx expo install expo-notifications expo-secure-store expo-location expo-task-manager \
  expo-sqlite expo-keep-awake expo-brightness expo-screen-orientation expo-updates \
  expo-font expo-splash-screen expo-haptics expo-constants expo-dev-client \
  react-native-webview react-native-svg @react-native-community/netinfo @sentry/react-native
npm install @tanstack/react-query zod@4.3.6 lucide-react-native
npx expo install jest-expo jest @testing-library/react-native -- --save-dev

# Web app (repo root): the only new dependency
npm install expo-server-sdk@8.1.0
```

`eas-cli` is run with `npx eas-cli@28.5.0` (or installed globally), not added to the web `package.json`.

## Alternatives Considered

| Recommended | Alternative | Why not / when it would win |
|-------------|-------------|-----------------------------|
| Expo / React Native | **Capacitor 9** (`@capacitor/core` 9.2.1, push 9.0.3, community background geolocation 2.0.1) | Would win if the cabinet were already a static single-page app. It is server-rendered, so see Recommendation points 1-3. Its push plugin gives no better delivery proof |
| Expo | Bare React Native without Expo | Own signing, native projects and upgrades for no gain |
| Expo | Native Swift + Kotlin | Best background reliability, two codebases, no sharing. Not for this team or date |
| Expo | Flutter | New language, nothing shared with the repo |
| Expo | PWA in a store shell (Android TWA) | No iOS path, no locked-screen position |
| `expo-location` | `react-native-background-geolocation` (Transistorsoft, 5.10.0) | Fallback only if road tests show OEM phones dropping positions. Needs a paid licence for Android release builds (LOW: price and terms not verified) |
| Expo Push Service | Direct APNs + FCM, or OneSignal | Direct: if Expo's relay becomes a problem (tokens can be re-collected with `getDevicePushTokenAsync`). OneSignal: another vendor holding driver data |
| Sentry | Store consoles only (Play Vitals, Xcode Organizer) | No JS stack traces or breadcrumbs |

## What NOT to Use

| Avoid | Why | Use instead |
|-------|-----|-------------|
| WebView wrapper of `/driver` (any tool) | Apple 4.2 risk, no offline, `server.url` not for production | Native screens over the v1 API |
| `ACCESS_BACKGROUND_LOCATION`, iOS "Always" | Extra Google approval, prominent disclosure and video; scares drivers | Trip-scoped foreground service (F-1) |
| npm workspaces / Turborepo conversion | Changes the production Vercel install, React version clash | `mobile/` + `shared/` |
| Supabase client or keys in the app | Drivers are not Supabase Auth users; all rules live server-side | Bearer v1 API only |
| `@react-native-firebase/*` | Second push path next to `expo-notifications` | `expo-notifications` |
| Zustand persist, AsyncStorage for tokens or queue | Plain-text token, no transactions | `expo-secure-store`, `expo-sqlite` |
| Redux, WatermelonDB, PowerSync | Sync machinery for a queue of a few rows | Own outbox table |
| NativeWind, UI kits, Reanimated-heavy design | Extra build layer for about eight screens (keep what the router template needs) | `StyleSheet` + a small token file copied from the cabinet theme |
| `react-native-maps`, turn-by-turn SDKs | Keys, size, review surface | External navigation apps |
| Analytics / ads / tracking SDKs | Adds privacy-form declarations and an ATT prompt | None |
| Sign in with Apple / Google, Stripe, in-app purchase | No need; widens review | Email code |
| Expo Go for testing | Remote push unavailable on Android, no iOS background location | Development build |

## Stack Patterns by Variant

**If SDK 59 is not stable, or EAS has no SDK 59 image, when the first phase starts:** use SDK 58 and upgrade once after release 1 is approved, before August 2027 (API 37).

**If the device spike shows When In Use is not enough on iOS:** add "Always" for iOS only, with the purpose string and review notes. Android stays without background permission.

**If the owner rejects location in release 1:** keep partner (GNet) trips on the web cabinet and say so in the driver instructions.

## Version Compatibility

| Package | Compatible with | Notes |
|---------|-----------------|-------|
| `expo@59` | RN 0.89.1, React 19.3.0, targetSdk 37, compileSdk 37 | Beta today. Drops Android badge counts in `expo-notifications`; OkHttp 5 |
| `expo@58.1.5` | RN 0.88.2, React 19.3.0, targetSdk 36 | Built for iOS 27; iOS scene life cycle required; EAS image with Xcode 27.1 |
| `expo-server-sdk@8.1.0` | Node >= 22.12, ESM | Works in the existing Next.js server |
| Web `react@19.2.3` | must stay separate from `mobile/` | No shared `node_modules` |

## Open questions for planning

- Do drivers mostly use iPhone or Android, and which Android vendors? (decides test devices)
- F-2: foreground position in release 1, yes or no?
- Map on the trip screen: none, static image, or interactive?
- Unlisted on the App Store: owner agreement?

## Sources

All checked 2026-12-25.

**Versions (HIGH):** npm registry (`npm view`); `bundledNativeModules.json` of `expo@58.1.5` and `expo@59.0.7`; `libs.versions.toml` of `react-native@0.88.2` and `0.89.1`; `expo-location@58.0.24` source.

**Expo (HIGH):**
- https://expo.dev/changelog/sdk-58 , https://expo.dev/changelog/sdk-59-beta
- https://docs.expo.dev/versions/latest/sdk/location/ , /sdk/notifications/
- https://docs.expo.dev/push-notifications/sending-notifications/ , /faq/ , /push-notifications-setup/
- https://docs.expo.dev/guides/monorepos/ , /guides/using-sentry/ , /eas-update/runtime-versions/ , /submit/android/ , /build-reference/infrastructure/ , /build-reference/easignore/
- https://expo.dev/pricing

**Apple:**
- https://developer.apple.com/app-store/review/guidelines/ (dated 2026-10-16): 2.1, 2.5.2, 2.5.4, 4.2, 4.5.4, 4.8, 5.1.1, 5.1.5
- https://developer.apple.com/support/terms/apple-developer-program-license-agreement/ (3.3.1 B)
- https://developer.apple.com/support/unlisted-app-distribution/
- https://developer.apple.com/app-store/submitting/ (April 2027 SDK minimum)
- https://developer.apple.com/xcode/system-requirements/
- https://developer.apple.com/documentation/corelocation/handling-location-updates-in-the-background

**Google and Android:**
- https://support.google.com/googleplay/android-developer/answer/9799150 (background location)
- https://support.google.com/googleplay/android-developer/answer/13392821 (foreground service declaration)
- https://support.google.com/googleplay/android-developer/answer/16558241 and /17033915 (location permissions, 2027-01-27)
- https://support.google.com/googleplay/android-developer/answer/16559646 (self-update, interpreters)
- https://support.google.com/googleplay/android-developer/answer/15748846 (review sign-in details)
- https://support.google.com/googleplay/android-developer/answer/13327111 (account deletion)
- https://support.google.com/googleplay/android-developer/answer/14151465 (testing requirement)
- https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start
- https://developer.android.com/google/play/requirements/target-sdk

**Other:** https://capacitorjs.com/docs/config , https://github.com/capacitor-community/background-geolocation , https://sentry.io/pricing/

**Repo:** `middleware.ts`, `lib/driver-cabinet/{auth,push,offer-notify}.ts`, `app/api/driver/**`, `useDriverPosition.ts`, `StopMarks.tsx`, `TripMap.tsx`, `package.json`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`.

---
*Stack research for: Prestigo driver app (v7.0)*
*Researched: 2026-12-25*
