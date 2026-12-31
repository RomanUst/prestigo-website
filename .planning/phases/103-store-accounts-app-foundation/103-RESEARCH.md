# Phase 103: Store Accounts & App Foundation - Research

**Researched:** 2026-12-28
**Domain:** Expo / React Native app foundation inside a Next.js repo, store account readiness, cloud builds, crash reporting
**Confidence:** HIGH for repo isolation and bundling (reproduced this session); MEDIUM for EAS, store process and Sentry (official docs, no account or device used)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Locked by the owner
- D-01: The app is for **drivers** (not clients). Two releases; first submission about 1 March 2027.
- D-02: Drivers' phones are about half iPhone, half Android: both platforms get the same care, a real phone of each is used in this phase.
- D-03: iPhone distribution will be **unlisted** (install from a link); Google Play an ordinary listing. In this phase only TestFlight and Play internal testing are used.
- D-04: Release 1 sends position only while the trip screen is open. **No background-location permission or mode in the Prestigo driver app itself** (its app config, its bundle id / package name, any build of it, test builds included, anything uploaded to TestFlight or Play). Clarified 2026-12-28 after phase research: the locked-screen position spike runs as a **separate throwaway app** with its own bundle id and package name, in its own folder or branch outside `apps/driver/`, installed directly on the test phones, never uploaded to TestFlight or Play and deleted after the spike. If that cannot be done on iPhone without the store, the iPhone half of the spike moves to Phase 107.1.
- D-05: No map on the trip screen in release 1 (no maps SDK to add in the foundation).
- D-06: The web cabinet stays unchanged and is the fallback. The site's production build must not change behaviour.
- D-07: Seller is chelautotrans s.r.o. The app name and the readiness of both store accounts are the owner's own actions; the plans give him a plain Russian checklist and wait for his confirmation.
- D-08: Passwords, store credentials and signing secrets are never typed by the assistant. Anything that needs the owner's secret runs as a script in his Terminal that prompts for it, or is done by him in the console.
- D-09: Deploys/merges to `main`, DB migrations and other outward-facing actions need the owner's go-ahead each time.

#### From research (recommended, not yet contradicted)
- D-10: Expo / React Native app in `apps/driver/`; shared contract in `shared/driver-api/`; no npm workspaces; the app imports only from `shared/`, never from `lib/`.
- D-11: Isolation edits land in the same commit that adds the app folder: `tsconfig.json`, `vitest.config.ts`, `eslint.config.mjs`, `.vercelignore` (never `shared/`), plus a Vercel ignored-build step.
- D-12: iOS and Android builds are made in the cloud (EAS); this Mac (Intel, macOS 15) cannot build current iOS locally.
- D-13: Expo SDK **58** (`expo@58.1.5`): phase research found SDK 59 still in beta with no cloud build image. One upgrade is planned after release 1.

### Claude's Discretion
- Crash reporting tool, exact folder layout inside `apps/driver/`, how the staging target is built, the form of the two inventories, how the throwaway spikes are organised.

### Specific Ideas (from CONTEXT.md)
- The owner is not a programmer and reads Russian: every step he must do himself is written as a short Russian checklist with what to click and what answer to send back.
- Throwaway spikes on real phones wanted by the research: a test push, the help chat in a web view, a short locked-screen position test (informs release 2; its code must not stay in the release 1 app).

### Deferred Ideas (OUT OF SCOPE)
- Links from emails that open the app (`.well-known` files, middleware matcher exclusion) — FUT-01.
- Notification health check — FUT-02.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| FND-01 | The owner's Apple and Google accounts are checked and ready to publish: agreements accepted, organisation verified, membership valid past the release, seller name and app name settled. | "Store account checklist" (owner-only items, in order, with long lead times first) |
| FND-02 | A signed test build of the app installs on a real iPhone (TestFlight) and a real Android phone (Play internal testing) from a cloud build. | SDK decision, `eas.json`, "First build to each store", Metro config reproduced on both platforms |
| FND-03 | Adding the app to the repository does not change the website: the production build, the tests and the linter of the site ignore the app folder, and a site deploy is not triggered by app-only changes. | "Repo isolation" (reproduced leak and fix, including a fourth tool D-11 does not list: Tailwind) |
| FND-04 | A crash in the app on a driver's phone is reported to the team with the app version and the device model, without passenger data. | "Crash reporting" (Sentry EU, scrubbing, test crash, canary check) |
| FND-05 | Signing keys, certificates and store credentials are listed in one inventory with where each is kept and when it expires. | "Inventories" (key rows), pre-commit and `.gitignore` gates |
| FND-06 | A data inventory states every piece of driver and passenger data the app handles, for the stores' privacy forms. | "Inventories" (data rows, dependency drift test) |
</phase_requirements>

## Summary

Start the app on **Expo SDK 58** (`expo@58.1.5`). On 2026-12-28 SDK 59 is still a beta on the npm `next` tag (stable announced for "early January") and Expo's build-image page lists no SDK 59 image, so D-13 resolves to 58. [VERIFIED: npm registry dist-tags] [CITED: expo.dev/changelog/sdk-59-beta] [CITED: docs.expo.dev/build-reference/infrastructure]

The two technical risks were reproduced in a throwaway copy this session. (1) Without configuration, the app's bundler cannot see `shared/`; with `watchFolders` plus `nodeModulesPaths` it bundles for iOS and Android and takes `zod` from the app, not from the site. (2) Adding an `apps/` folder to the repo does leak into the site today: `tsc` type-checks it, `vitest` runs its tests, and **Tailwind scans it and changes the site's CSS**. D-11 lists neither `app/globals.css` nor Tailwind; the plan must add `@source not "../apps";` to the isolation commit.

Most calendar risk is in accounts, not code: a D-U-N-S number can take up to 30 days and nothing signed can be produced without both developer accounts. The owner checklist goes first in the plan. For crash reporting use Sentry in the EU region with breadcrumbs off; the JavaScript `beforeSend` hook does not run for native crashes, so "no passenger data" has to be secured at the source, not only by scrubbing.

**Primary recommendation:** Plan this order: owner account checklist (day 1) → isolation commit with tests → app scaffold on SDK 58 with `shared/` → crash reporting → cloud builds to TestFlight and Play internal testing → spikes (separate throwaway project) → the two inventories.

**D-04 was clarified on 2026-12-28 (see 103-CONTEXT.md):** the locked-screen trial runs as a separate throwaway app outside the repository, so there is no open conflict left for the owner.

## Project Constraints (from CLAUDE.md)

`CLAUDE.md` is not tracked in git and is absent from this worktree; it lives in the main checkout. Its directives still apply.

- Merge to `main` = production deploy of Vercel project `prestigo-site`.
- Type check `npx tsc --noEmit`; tests `npx vitest run` (`vitest related` crashes; grep `tests/`); lint `npx eslint --quiet <files>`; full gate is the `verify` skill.
- No hard-coded `€` prices in `app/` or `components/`. No secrets or `.env*` files in commits. Never read `.env.local`.
- New EN strings in `messages/en.json` need real translations in all locales (this phase adds no site strings).
- Security work: run tests, commit with `security:` prefix.
- Vercel Preview deploys always fail (missing Supabase env), non-blocking.
- Dev server via `preview_start` `prestigo`, never `npm run dev`.

Note: CLAUDE.md and the `verify` skill state a baseline of 8 old `tsc` errors. This worktree has **25**, all under `tests/`. [VERIFIED: `tsc --noEmit --incremental false` run this session] Plans must compare counts before and after, not expect 8.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Driver app shell, diagnostics screen | Native client (`apps/driver`) | — | New tier; no API calls in this phase |
| Shared contract | `shared/` (pure TS + zod) | API/backend consumes it from Phase 104 | Must run under Metro and Next |
| Keeping the app out of the site toolchain | Repo build config (root) | CDN/hosting (Vercel ignore step) | The leak is in the site's tools |
| Signing and build | EAS cloud build | Apple / Google consoles | D-12 |
| Crash collection | Native client SDK | External SaaS (Sentry EU) | Data minimisation happens on the phone |
| Account readiness, inventories | Owner + `docs/` | — | D-07, D-08 |

## Standard Stack

### Core (real app, this phase)

| Library | Version | Purpose | Why |
|---------|---------|---------|-----|
| `expo` | `~58.1.5` | SDK | Stable; D-13 |
| `react-native` | `0.88.2` | Runtime | Fixed by the SDK |
| `react` | `19.3.0` | UI | Fixed by the SDK; the site pins 19.2.3, so no shared install |
| `expo-router` | `~58.1.2` | Screens (`src/app`) | Template default |
| `expo-constants` `~58.0.16`, `expo-linking` `~58.0.18`, `expo-status-bar` `~58.0.6`, `react-native-screens` `~4.31.0`, `react-native-safe-area-context` `~5.11.1` | as shown | Router peers | SDK-matched |
| `expo-device` `~58.0.5`, `expo-application` `~58.1.2` | as shown | Show model and version on the diagnostics screen | Proves FND-04 values |
| `expo-dev-client` | `~58.0.23` | Development builds | For Phase 105 work on a real phone |
| `@sentry/react-native` | `~8.28.1` | Crash reporting | SDK-pinned version; do not take npm latest (8.41.0) |
| `zod` | `4.3.6` exact | Contract validation | Same exact pin as the site |
| `typescript` `~6.0.3`, `@types/react` `~19.3.0` (dev) | as shown | Types | Template versions (the site stays on TS 5) |

SDK-matched versions were read from `expo@58.1.5`'s `bundledNativeModules.json` and the `expo-template-default@latest` manifest. [VERIFIED: npm registry] The site's pin is `"zod": "4.3.6"` [VERIFIED: package.json:55, value `"zod": "4.3.6"`].

**Not in the real app in this phase:** `expo-location`, `expo-notifications`, `expo-secure-store`, `expo-sqlite`, `react-native-webview`, `expo-updates`, any maps SDK. Each arrives with its phase. Push and location appear only in the throwaway spike project.

### Supporting (throwaway spike project only)

`expo-notifications ~58.1.12`, `react-native-webview 14.0.1`, `expo-location ~58.0.24`, `expo-task-manager ~58.0.17`.

### SDK and Node versions (question 1)

| Item | Value | Source |
|------|-------|--------|
| SDK 58 minimum Node | `^22.13.0 \|\| ^24.3.0 \|\| ^26` | [VERIFIED: npm view expo@58.1.5 engines] |
| Android / iOS platform levels | compileSdk 37, targetSdk 36, iOS 16.4+ | [CITED: docs.expo.dev/versions/latest] |
| EAS Android image `sdk-58` | `ubuntu-26.04-jdk-17-ndk-r27b-sdk-58`, Node 22.23.2 | [CITED: infrastructure page] |
| EAS iOS image `sdk-58` | `macos-tahoe-26.6-xcode-27.1`, Node 22.23.3 (iOS 27 SDK) | [CITED: infrastructure page] |
| Node to pin in `eas.json` | `"24.14.1"` (matches this Mac and the repo's `.nvmrc` = `24`), so `npm ci` on EAS reads a lockfile written by the same npm major | recommendation |

Set `"image": "sdk-58"` explicitly: the Android `latest` alias currently points at the SDK 57 image. [CITED: infrastructure page] One upgrade after release 1, before August 2027 (API 37 date is [ASSUMED]; the official target-SDK page states only the 2026 rule of API 36).

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| SDK 58 | SDK 59 beta | Beta, no build image listed |
| Sentry | Expo Observe | Native crash capture, GA December 2026, but the docs describe no before-send hook and no data region [CITED: docs.expo.dev/eas/observe/errors] |
| Sentry | Firebase Crashlytics | Needs Firebase config files and a second native SDK set in the app; data region and iOS build friction not researched [ASSUMED] |
| `apps/driver/src/...` tests with `jest-expo` now | Put pure logic in `shared/` and test with the site's vitest | No second test runner in this phase |

**Installation** (versions picked by the SDK):

```bash
npx create-expo-app@latest apps/driver --template default@sdk-58   # then strip the demo screens and unused deps
cd apps/driver
npx expo install expo-dev-client expo-device expo-application @sentry/react-native
npm install --save-exact zod@4.3.6
```

Project memory records that `npm install` is blocked inside `gsd-executor` subagents: give install steps to the orchestrator.

## Package Legitimacy Audit

Seam run this session for npm. Every `SUS` below has the single reason `too-new` (the newest release is days or weeks old); all have millions of weekly downloads, the expected source repository and **no postinstall script**.

| Package | Weekly downloads | Source repo | Verdict | Disposition |
|---------|------------------|-------------|---------|-------------|
| react, react-dom | 296M / 281M | react/react | OK | Approved |
| zod | 463M | colinhacks/zod | OK | Approved |
| expo-constants, expo-device, expo-application, expo-build-properties, react-native-safe-area-context | 8M-22M | expo/expo, appandflow | OK | Approved |
| create-expo-app | 118k | expo/create-expo-app-legacy | OK | Approved |
| expo, expo-router, react-native, expo-dev-client, expo-status-bar, expo-linking | 10M-25M | expo/expo, react/react-native | SUS (too-new) | Flagged |
| @sentry/react-native | 6.0M | getsentry/sentry-react-native | SUS (too-new) | Flagged |
| react-native-screens | 18M | software-mansion | SUS (too-new) | Flagged |
| eas-cli | 2.5M | expo/eas-cli | SUS (too-new) | Flagged |
| typescript, @types/react | 481M / 271M | microsoft, DefinitelyTyped | SUS (too-new) | Flagged |
| Spikes: expo-notifications, expo-location, expo-task-manager, react-native-webview | 3M-13M | expo/expo, react-native-webview | SUS (too-new) | Flagged |

**Removed as SLOP:** none.
**SUS:** the planner adds `checkpoint:human-verify` before install. One consolidated checkpoint listing all names and exact resolved versions is enough; commit `apps/driver/package-lock.json`.
Expo package names are those in Expo's official documentation. [CITED: docs.expo.dev]

## Architecture Patterns

### System Architecture Diagram

```
 git commit (worktree) ──► eas build (owner or assistant after go-ahead)
        │                        │ uploads repo root filtered by .easignore
        │                        ▼
        │               EAS build server: npm ci in apps/driver
        │               Metro ◄── watchFolders ── shared/
        │                        │ signs (keys held by EAS / Play App Signing)
        │                        ├── .ipa ──► App Store Connect ──► TestFlight ──► iPhone
        │                        └── .aab ──► Play Console ──► internal testing ──► Android
        │                                                             │
        │                                           crash ──► scrub ──► Sentry (EU)
        ▼
 git push ──► Vercel: ignoreCommand
               only apps/ changed? ── yes ──► deployment CANCELED (site untouched)
                                   └─ no ───► next build (tsconfig, .vercelignore, @source not)
```

### Recommended Project Structure

```
apps/driver/
├── app.json              # static config, so a site-side test can read it
├── eas.json
├── metro.config.js
├── tsconfig.json
├── package.json          # own lockfile
├── src/
│   ├── app/              # expo-router screens: index (name, version), diagnostics
│   └── crash/            # Sentry init and DSN constant
└── scripts/              # owner-run shell scripts, .so alignment check
shared/
├── driver-api/           # zod contract (first export: API version constant + one schema)
└── crash-scrub.ts        # pure function, tested by the site's vitest
docs/driver-app/
├── keys-inventory.md     # FND-05
└── data-inventory.md     # FND-06
.easignore  .vercelignore   (repo root)
```

Rules for `shared/`: imports are relative or `zod` only; never `@/…` (in the app `@/` means `apps/driver/src`), no `next/*`, `node:*`, `process.env`, DOM or Supabase.

### Pattern 1: shared folder without workspaces (question 2)

Reproduced this session with `expo@58.1.5`, `expo-router`, `@sentry/react-native@8.28.1`, a git repo with its own root `package.json`:

| Configuration | Result |
|---------------|--------|
| No custom Metro config | FAIL: cannot resolve `../../shared/driver-api` |
| `watchFolders` only | FAIL: cannot resolve `zod` from `shared/` |
| `watchFolders` + `nodeModulesPaths` | PASS, iOS and Android, Hermes bytecode; a fake different `zod` at repo root was not bundled |
| + `@shared/*` alias in tsconfig | PASS for bundling and `tsc` |

```js
// apps/driver/metro.config.js   [VERIFIED: expo export, this session]
const path = require('path')
const { getSentryExpoConfig } = require('@sentry/react-native/metro')

const config = getSentryExpoConfig(__dirname)
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../../shared')]
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')]

module.exports = config
```

Expo's monorepo guide says to delete these options; that advice is for workspace setups, which this is not. [CITED: docs.expo.dev/guides/monorepos]

```jsonc
// apps/driver/tsconfig.json   [VERIFIED: tsc + expo export, this session]
{
  "extends": "expo/tsconfig.base",
  "compilerOptions": {
    "strict": true,
    "paths": {
      "@/*": ["./src/*"],
      "@shared/*": ["../../shared/*"],
      "zod": ["./node_modules/zod"]   // without this: TS2307 for zod inside shared/ when the site's node_modules is absent
    }
  },
  "include": ["**/*.ts", "**/*.tsx", ".expo/types/**/*.ts", "expo-env.d.ts"]
}
```

Import only from `'zod'` (not `zod/v4` or other subpaths) so the one `paths` entry is enough.

The site imports the same folder as `@/shared/driver-api`, which already works through `"@/*": ["./*"]` [VERIFIED: tsconfig.json:21-23] and vitest's `'@': path.resolve(__dirname, '.')` [VERIFIED: vitest.config.ts:19-21]. A test importing `@/shared/driver-api` passed in the repo copy.

### Pattern 2: repo isolation (question 3)

Reproduced on a `git archive` copy of this branch with a fake `apps/driver` containing a type error, a failing test and unique Tailwind classes.

| Tool | Before | After edit |
|------|--------|-----------|
| `tsc` | 2 errors from `apps/` | 0; `shared/` still checked |
| `vitest` | 1 test file under `apps/` | 0; contract test passes |
| `eslint` | would lint `apps/` | 0 files from `apps/`; `shared/` still linted |
| Tailwind build of `app/globals.css` | 101891 bytes, contains the fake app classes | 101805 bytes, identical to no `apps/` folder |

Current values [VERIFIED, read this session]:
- `tsconfig.json:33` — `"exclude": ["node_modules"]`
- `vitest.config.ts:7-17` — `test:` block with `environment: 'jsdom'`, no `exclude`
- `eslint.config.mjs:9-17` — `globalIgnores([ ".next/**", "out/**", "build/**", "next-env.d.ts", ".vercel/**", ])`
- `app/globals.css:1-3` — `@import "tailwindcss";` `@source "../components/**/*.tsx";` `@source "../app/**/*.tsx";` (automatic scanning stays on alongside `@source`)
- `vercel.json:1-29` — `framework`, `regions`, `crons`; **no `ignoreCommand`**
- `.vercelignore` — **does not exist** in the branch or on `origin/main`; create it

Exact edits (all in the same commit that adds `apps/driver/`, D-11):

```jsonc
// tsconfig.json
"exclude": ["node_modules", "apps"]
```
```ts
// vitest.config.ts
import { configDefaults, defineConfig } from 'vitest/config'
// inside test:
exclude: [...configDefaults.exclude, 'apps/**'],
```
```js
// eslint.config.mjs, inside globalIgnores([...])
"apps/**",
```
```css
/* app/globals.css, after the two @source lines */
@source not "../apps";
```
```
# .vercelignore  (new file; never list shared/)
/apps
```
```jsonc
// vercel.json
"ignoreCommand": "git diff --quiet \"${VERCEL_GIT_PREVIOUS_SHA:-HEAD^}\" HEAD -- . ':(exclude)apps' || exit 1"
```

The command was run in temporary git repos this session: app-only change exits 0; a `shared/` change, a mixed change and an unknown previous SHA exit 1. [VERIFIED]
Exit 0 cancels the build, exit 1 builds; `ignoreCommand` overrides the dashboard setting. Vercel clones with depth 10, and `VERCEL_GIT_PREVIOUS_SHA` is the last successful deployment of the branch. If the SHA is missing from the shallow clone, git fails and `|| exit 1` builds (safe side). Canceled builds still count against deployment quotas. [CITED: vercel.com/docs/project-configuration/project-settings, /vercel-json]
Whether `.vercelignore` applies to Git-triggered builds is not stated in the docs [ASSUMED it does]; nothing depends on it, because the other edits already isolate the build.

`npx eslint apps` (a directory argument) now errors "all files are ignored"; do not put `apps` in lint commands.

**`.gitignore` additions**
```
# Driver app: signing material and store credentials never enter git
*.p8
*.p12
*.pfx
*.pem
*.key
*.jks
*.keystore
*.mobileprovision
*.cer
credentials.json
google-services.json
GoogleService-Info.plist
*service-account*.json
# Expo output (native folders are generated, never committed)
.expo/
expo-env.d.ts
apps/driver/dist/
apps/driver/ios/
apps/driver/android/
*.apk
*.aab
*.ipa
```
No tracked file matches these patterns today. [VERIFIED: git ls-files]

**Pre-commit gate.** The existing content scan only reads added text lines, so binary `.p12`, `.jks`, `.keystore` pass it. It already catches `BEGIN [A-Z ]*PRIVATE KEY` (.p8 and service-account JSON) and `AIza…` keys (which includes `google-services.json`) [VERIFIED: .husky/pre-commit:63]. Add a filename gate after the `.env` gate (lines 51-61):

```sh
KEY_FILES=$(git diff --cached --name-only --diff-filter=ACMR \
  | grep -iE '\.(p8|p12|pfx|pem|key|jks|keystore|mobileprovision|cer)$|(^|/)(credentials\.json|google-services\.json|GoogleService-Info\.plist)$|service[-_]?account[^/]*\.json$' \
  || true)
if [ -n "$KEY_FILES" ]; then
  echo "ERROR: key / certificate / store credential file(s) staged:"; echo "$KEY_FILES"; exit 1
fi
```
Optionally add to `SECRET_RE`: `"type": *"service_account"` and Sentry token prefixes `sntry[su]_` (prefixes are [ASSUMED]).

**`.easignore` (repo root).** EAS uploads the **git repository root**, and tracked files here total about 196 MB, above the 150 MiB warning. `.easignore` **replaces every** `.gitignore`, so it must repeat the ignore rules. [CITED: docs.expo.dev/build-reference/project-upload, /easignore]

```
/*
!/apps/
!/shared/
node_modules
.env*
.expo/
dist/
apps/driver/ios/
apps/driver/android/
# + the whole key/certificate block from .gitignore
```
Verify before the first real build: `npx eas-cli build:inspect --platform android --profile production --stage archive --output <scratch dir>` and check that only `apps/` and `shared/` are present and no key or `.env` file is. The allow-list form is [ASSUMED] until that check passes. The archive also carries a shallow `.git` directory.

### Pattern 3: EAS setup from zero (question 4)

**Accounts:** owner creates an Expo account with a company email and an organisation on expo.dev; project `prestigo-driver` under the organisation; `eas init` writes `extra.eas.projectId`.

**Signing:** EAS-managed (`credentialsSource` defaults to `remote`) [CITED: docs.expo.dev/eas/json] plus Google Play App Signing with a Google-generated key. Do not hand-manage keystores. After the first build, the owner downloads a backup of the Android upload keystore (`eas credentials`) to a place outside the repo.

```jsonc
// apps/driver/eas.json
{
  "cli": { "version": ">= 28.5.0", "requireCommit": true, "appVersionSource": "remote" },
  "build": {
    "base":        { "node": "24.14.1", "image": "sdk-58" },
    "development": { "extends": "base", "developmentClient": true, "distribution": "internal", "environment": "development" },
    "preview":     { "extends": "base", "distribution": "internal", "environment": "preview", "android": { "buildType": "apk" } },
    "production":  { "extends": "base", "environment": "production", "autoIncrement": true }
  },
  "submit": { "production": { "ios": {}, "android": { "track": "internal", "releaseStatus": "draft" } } }
}
```
`image` as one shared value for both platforms is [ASSUMED]; if EAS rejects it, move it under `android` / `ios`.

Only the **`production`** profile (store distribution) can go to TestFlight and Play. `preview` is ad hoc / APK. (This corrects the milestone STACK.md, which mapped `preview` to TestFlight.) [CITED: docs.expo.dev/submit/testflight]

`requireCommit: true` makes the archive a clone of the last commit [CITED: project-upload]. Build from a dedicated clean worktree or clone: this worktree has untracked files and the main checkout has many untracked scripts.

**App config essentials**

```jsonc
// apps/driver/app.json
{ "expo": {
  "name": "Prestigo Driver", "slug": "prestigo-driver", "scheme": "prestigodriver", "version": "1.0.0",
  "ios": { "bundleIdentifier": "com.rideprestigo.driver", "supportsTablet": false,
           "config": { "usesNonExemptEncryption": false } },
  "android": { "package": "com.rideprestigo.driver",
    "blockedPermissions": ["android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.READ_EXTERNAL_STORAGE", "android.permission.WRITE_EXTERNAL_STORAGE"] },
  "plugins": ["expo-router", ["@sentry/react-native/expo", { "organization": "<org>", "project": "<project>" }]]
} }
```
With these, config introspection showed Android permissions `INTERNET` and `VIBRATE` (others marked remove), no `UIBackgroundModes`; `expo-dev-client` adds `NSLocalNetworkUsageDescription` and libraries add `ACCESS_NETWORK_STATE` / `CHANGE_WIFI_MULTICAST_STATE`. [VERIFIED: `expo config --type introspect`] `usesNonExemptEncryption: false` is correct only for HTTPS-only encryption [CITED: submit/testflight].

**First build to each store**

| Step | Who | How | Secret involved |
|------|-----|-----|-----------------|
| `eas login` | Owner, Terminal script | CLI prompts (password, 2FA); the session then lets the assistant run non-secret commands after go-ahead | Expo password |
| First iOS build `eas build -p ios --profile production` | Owner, Terminal script | CLI prompts for Apple ID, password, 2FA; creates distribution certificate and profile | Apple ID |
| App Store Connect API key for later submits | Owner | `eas credentials -p ios` → App Store Connect API Key (EAS creates it); needs Account Holder or Admin | Apple ID |
| iOS upload | Owner or assistant | `eas submit -p ios` (creates the app record if missing) → TestFlight processing about 10-15 min → Internal Testing group → add owner and office as testers | — |
| First Android build | Anyone logged in | EAS generates the keystore | none typed |
| First Android upload | **Owner, by hand (recommended)** | Play Console → Create app → Internal testing → tester email list → Create release → Google-generated signing key → upload the `.aab` → copy the opt-in link | Google password (browser) |
| Later Android uploads (optional in this phase) | `eas submit -p android` | Needs a Google service-account key created in Google Cloud and uploaded to EAS (dashboard) | service-account JSON |

**"The first Android upload must be manual" is not confirmed.** Expo's current page (modified 2026-11-02) says the first submission with `eas submit` works and creates the first release on internal testing; manual upload is optional. [CITED: docs.expo.dev/submit/android] Manual is still recommended here because it needs no service-account key and lets the owner see the console once.

TestFlight internal testers must be App Store Connect users (max 100, no Beta review); drivers will need external testing later, which requires Beta App Review. Builds expire after 90 days. [CITED: submit/testflight]

**Free tier:** up to 15 Android + 15 iOS builds, low-priority queue, 1 macOS concurrency, 45-minute timeout. Starter $19/month: $45 build credit, high priority, 2-hour timeout. [CITED: expo.dev/pricing] Free is enough for this phase (real app plus a few spike builds).

**Secrets on EAS:** `SENTRY_AUTH_TOKEN` as a `secret`-visibility environment variable (owner adds it in the expo.dev dashboard, or a script using `read -rs` then `eas env:set`; the latter passes the value as a process argument). Sentry's wizard writes the token to `.env.local`; do not use the wizard. [CITED: guides/using-sentry, eas/environment-variables]

### Store account checklist (question 5) — every item is owner-only

Ask first: **do these accounts already exist?** Order by lead time.

**Common**
1. D-U-N-S number of chelautotrans s.r.o. (look up before requesting; free at Dun & Bradstreet; up to 30 days per Google). Legal name and address in D&B must match exactly what is entered in both consoles. [CITED: support.google.com/.../13628312]
2. Public website on the company domain, work email on that domain, a company phone that receives codes. [CITED: developer.apple.com/programs/enroll]

**Apple**
3. Apple Account with two-factor authentication, legal first and last name; the person has authority to bind the company and becomes Account Holder. [CITED: enroll]
4. Organisation enrolment, USD 99 per year. Seller name on the store is the legal entity name. [CITED: enroll]
5. Membership expiry after summer 2027; auto-renew on. A lapsed membership removes apps and blocks updates (milestone PITFALLS 13).
6. App Store Connect → Business: no agreement awaiting acceptance.
7. EU DSA trader status: select "trader", phone and email (verified by code), upload a business document; address comes from D-U-N-S and is shown publicly on EU product pages. Account Holder or Admin. [CITED: App Store Connect DSA help]
8. Second Admin user (recommended).
9. App name (2-30 characters; reserve by creating the app record) and bundle id `com.rideprestigo.driver` (cannot change after the first upload). [CITED: App information reference]
10. Unlisted distribution: **decide and record only.** The request is filed in Phase 107: the app must be submitted to App Review with a Review Note stating unlisted is intended; beta builds are declined. Leave distribution on Public, not Private/Custom. [CITED: developer.apple.com/support/unlisted-app-distribution]

**Google**
11. Play Console **organisation** account (not personal): D-U-N-S, organisation phone and website, verified contact and developer email/phone, payments profile. Public: legal name, D-U-N-S, address, developer email and phone, trader status. [CITED: 13628312]
12. No pending verification task on Play Console home (identity, website via Search Console, developer verification / package registration). [CITED: search results of developer.android.com developer-verification pages; MEDIUM-LOW]
13. 12 testers / 14 days: the page names **personal** accounts created after 2023-11-13 only and says nothing about organisation accounts. [CITED: 14151465] Exemption is therefore confirmed only by looking: after the app exists, Production must allow "Create new release" with no "Apply for production access" gate.
14. Developer Distribution Agreement and declarations accepted.
15. Package name `com.rideprestigo.driver`: at least two segments, each starting with a letter, only letters, digits, underscore; never change after publishing. [CITED: developer.android.com/build/configure-app-module]

**Other accounts needed this phase:** Expo organisation; Sentry organisation created **in the EU region** (cannot be changed later) [CITED: docs.sentry.io data-storage-location]; a Google/Firebase project (push spike, reused in Phase 106).

**Phones:** iPhone on iOS 16.4 or later with TestFlight installed; Android phone whose Google account is on the internal-testing list.

### Crash reporting (question 6)

**Use Sentry** (`@sentry/react-native ~8.28.1`, EU organisation). It is Expo's documented integration, adds app version and device model by itself, and offers scrubbing controls. Free developer plan: 5,000 events/month, 1 user [CITED: guides/using-sentry for events; 1-user limit from milestone STACK.md].

```ts
// apps/driver/src/crash/init.ts
import * as Sentry from '@sentry/react-native'
import { scrubEvent } from '@shared/crash-scrub'
import { SENTRY_DSN } from './config'            // public by design; host must be *.ingest.de.sentry.io

Sentry.init({
  dsn: SENTRY_DSN,
  sendDefaultPii: false,
  maxBreadcrumbs: 0,                 // no console, fetch or navigation trail, JS and native
  enableAutoSessionTracking: false,
  enableCaptureFailedRequests: false,
  attachScreenshot: false,
  attachViewHierarchy: false,
  beforeSend: (event) => scrubEvent(event),
})
// no tracing, no session replay, no Sentry.setUser / setContext with trip data
```

Facts that shape the design:
- The JS `beforeSend` does **not** run for native crashes; the SDK strips it before native init. [VERIFIED: `dist/js/wrapper.js:162` of 8.28.1 removes `beforeSend, beforeBreadcrumb, …`]
- Android native init honours `maxBreadcrumbs` [VERIFIED: `RNSentryStart.java:106-107`]; on iOS it passes through the Cocoa options parser [ASSUMED]; the canary check below proves it.
- In Sentry project settings (owner): "Prevent storing of IP addresses" on, server-side data scrubbing on, plus rules for `/driver/trip/…`, `/driver/sign/…`, e-mail and phone patterns. [CITED: docs.sentry.io sensitive-data; exact UI labels ASSUMED]

`scrubEvent` (pure, in `shared/`): delete `user`, `request`, `extra`, `breadcrumbs`, `server_name`, `contexts.device.name`; replace every exception `value` and `message` with `[removed]` **unless** the type is `TypeError`, `ReferenceError` or `RangeError`, or the message is an app error code (`PD-…`); run URL-token, e-mail and phone redaction over whatever is kept. Regexes cannot find names or street addresses, so the default is removal. Coding rule: app errors use constant codes, never interpolated data.

**Test crash and verification**
- Diagnostics screen (long-press the version label), present in the TestFlight and Play builds: (a) throw an unhandled JS error, (b) `Sentry.nativeCrash()` (exported by 8.28.1 [VERIFIED: `dist/js/index.d.ts:12`]). Show app version, build number and model on the same screen for comparison.
- Before crashing, the button plants canaries: `console.log` and a failing `fetch` containing `CANARY` name, phone, street and `/driver/trip/CANARYTOKEN`; an error message containing a canary phone and trip URL.
- Reopen the app (a native crash is sent on next launch). Then an owner-run script (prompts for a Sentry token with event read scope) fetches the event JSON from the EU API and asserts: `release`/version present, device model present, zero occurrences of `CANARY`.
- Do it on both phones, both crash kinds. Source maps: the build must show a successful Sentry upload, otherwise JS stacks are unreadable.
- Also record that TestFlight and Play Console collect their own crash reports.

### Android 16 KB pages and target API (question 7)

| Rule | Status for this app |
|------|---------------------|
| New apps and updates target API 36+ (since 2026-08-31) [CITED: developer.android.com/google/play/requirements/target-sdk] | SDK 58 targets 36: met |
| Apps targeting Android 15+ must support 16 KB pages; from **2027-02-01** non-compliant updates cannot be released [CITED: developer.android.com/guide/practices/page-sizes] | Expected met: RN 0.88 and Expo prebuilt libraries [ASSUMED]. Verify on the built artifact |
| Precise-location declaration from 2027-01-27 (milestone research) | Not this phase (no location in the app) |

The native libraries arrive through Gradle, not npm, so they cannot be checked before a build. [VERIFIED: no `.so` in the installed packages] Plan one check on the first production `.aab`: unzip `base/lib/arm64-v8a` and `x86_64`, assert every `LOAD` segment alignment is at least 16384 (script below; no NDK or Java needed on this Mac), and confirm Play Console's bundle explorer shows no 16 KB warning. NDK r27 images can also raise the RELRO end-alignment case described on Google's page; Play Console's verdict is the authority.

### Staging target (question 8)

**No staging is needed in Phase 103** (the app calls no API). Record the decision now; build it as the first task of Phase 104.

| Option | Needs | Assessment |
|--------|-------|------------|
| Persistent Supabase branch + second Vercel project | Pro plan (the project is on Pro since 2026-12-14, per project memory); a dashboard branch replays the base project's migration history; about $10/month compute | Preferred **only if** `list_migrations` on production creates `bookings`, `drivers`, `driver_assignments`. The repo's files start at 038 and do not [CITED: milestone ARCHITECTURE.md]; the remote history was not checked |
| Second Supabase project from a schema-only dump + second Vercel project | Owner's DB connection string (script that prompts), `pg_dump` (no `supabase` CLI, Docker or `pg_dump` on this Mac), seed `pricing_globals`, separate env, no live GNet/Stripe/CRM keys | Recommended fallback; most reliable |
| Production with `is_test` drivers | Nothing | Acceptable for read-only work and store review, not for destructive tests |

[CITED: supabase.com/docs/guides/deployment/branching for plan and migration replay]

### Throwaway spikes (question 9)

Keep them **outside the repository** (for example `~/Desktop/prestigo-spikes/driver-spike/`, its own git init, own EAS project, bundle id / package `com.rideprestigo.driver.spike`). Nothing to revert, nothing for the site tools to see, no permission can reach `apps/driver`. Only a findings note is committed: `.planning/phases/103-.../103-SPIKES.md`.

Install route: `preview` profile, internal distribution. iOS: `eas device:create` (owner opens the link on the iPhone), ad hoc build, enable Developer Mode (iOS 16+). Android: APK link. No TestFlight or Play upload for spike builds (a location foreground service on a Play track would trigger declarations). [CITED: build/internal-distribution, guides/ios-developer-mode]

| Spike | Build | Steps and pass criterion |
|-------|-------|--------------------------|
| S1 push | 1 | `expo-notifications`; create an Android channel first, then ask permission, then `getExpoPushTokenAsync({ projectId })` [CITED: notifications docs]. Owner: Firebase project, `google-services.json` for the spike package (keep out of git), FCM V1 service-account key uploaded to EAS; APNs key created by EAS at build. Send from expo.dev/notifications with the app killed. Pass: arrives on both phones. Do not write tokens into the repo |
| S2 help chat | 1 | (a) WebView on `https://rideprestigo.com/driver/login`, sign in, You → "Chat with the office": tests the real embed (keyboard, send, receive, attachment). (b) WebView on `https://chat.rideprestigo.com/widget?website_token=<driver inbox token>` with injected `window.postMessage('chatwoot-widget:{"event":"set-user",…}')`, the technique of Chatwoot's own RN widget. Tell the office a test message will arrive |
| S3 locked screen | 2 (add `expo-location`, `expo-task-manager`) | Android: `isAndroidForegroundServiceEnabled: true`, `isAndroidBackgroundLocationEnabled: false`, `foregroundService` passed to `startLocationUpdatesAsync`. iOS: `isIosBackgroundLocationEnabled: true`, "When In Use" only. Log fixes on-device (no server), start by tap, lock, drive or walk 15-30 minutes, count gaps; repeat after swiping the app away |

How the web cabinet embeds chat today [VERIFIED: files read this session]: a tokenless page `/driver/trip/help` loads the Chatwoot SDK and reads its configuration from `sessionStorage` under `DRIVER_HELP_STORAGE_KEY = 'prestigo_driver_help'` (`lib/driver-help-contract.ts:43`); the configuration is `{ enabled, baseUrl, websiteToken, user, conversation }` (`:58-64`) with an HMAC `identifierHash`. It comes from cookie-session or trip-token routes. So the app cannot simply open the page; variant (b) with a future bearer route is the likely Phase 105 design. Record which variant works.

### Inventories (FND-05, FND-06)

Markdown tables in `docs/driver-app/`, no secret values, only names, places, dates.

**Key inventory columns:** item · what it is for · where kept · who can rotate · expires · backup.
**Rows:** Apple membership; Apple Account Holder; App Store Connect API key (`.p8`, key id, issuer id); APNs key; iOS distribution certificate and provisioning profile (about 1 year [ASSUMED]; ad hoc spike profile to be revoked); Android upload keystore (EAS + offline copy); Play app signing key (Google); Google service account(s) (FCM, Play submit); `google-services.json`; Expo account / access token; Sentry account, DSN, auth token; Firebase project; Play Console account and payments profile.

**Data inventory columns:** data · whose (driver/passenger) · purpose · kept where (phone/server) · sent to · retention · Apple label category · Google Data safety category · release/phase.
**Rows:** driver email, name, phone, car and plate, sign-in token, device push token, device model/OS/app version, crash data, foreground location and stop-mark position (to GNet on partner trips), tap times, trip notes, chat messages and attachments, fee and cash amounts; passenger name, phone (only from one hour before pickup), pickup/destination addresses, flight number, notes, name-sign text. **Recipients:** Vercel, Supabase, Resend, Expo push, APNs, FCM, Sentry (EU), Chatwoot, GNet, Google Maps / Waze (address in the navigation link). Mark rows not yet built as "planned, Phase N". Store category names are filled from the consoles' forms in Phase 107 [ASSUMED until then].

### Anti-Patterns to Avoid
- npm workspaces or a root install that includes the app.
- `@/` imports inside `shared/`.
- `npx expo prebuild` output committed (`apps/driver/ios`, `android`).
- Building from the main checkout or any dirty tree.
- Adding spike packages or config to `apps/driver` "temporarily".
- Loosening any web CSP, CSRF or middleware rule for the chat spike.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Signing keys and provisioning | keytool / Keychain scripts | EAS remote credentials + Play App Signing | Loss or expiry blocks updates |
| Build numbers | manual bumps | `appVersionSource: remote` + `autoIncrement` | Store rejects duplicates |
| Crash collection | own error endpoint | Sentry | Native crashes, symbolication, offline queue |
| Keeping native folders | edit `ios/`/`android/` | Expo config + plugins (prebuild on EAS) | Regenerated each build |
| Permission audit | reading Gradle by eye | `expo config --type introspect --json` + assertion | Scriptable, no native build |
| Folder sync app/site | copying schemas | `shared/` + Metro config above | Drift |

## Common Pitfalls

1. **Tailwind scans the app folder.** Site CSS changes with no error. Fix: `@source not "../apps";`. Detect: byte compare of compiled CSS.
2. **Works locally, fails on EAS (or the reverse).** This Mac has the site's `node_modules` above the app; EAS does not. Keep `nodeModulesPaths` and the `zod` path entry; test once with a clean clone.
3. **`preview` build expected in TestFlight.** Only store distribution uploads.
4. **`.easignore` silently replaces `.gitignore`.** Secrets or 196 MB of site can be uploaded. Inspect the archive once.
5. **EAS Node 22 vs local Node 24.** Lockfile errors on `npm ci`; pin `node` in `eas.json`.
6. **Native crash bypasses JS scrubbing.** No breadcrumbs, no user/context data, server-side rules, canary test on both crash kinds.
7. **Sentry upload fails the build** when `SENTRY_AUTH_TOKEN` is missing. Add the EAS secret before the first build (spikes: no Sentry).
8. **Sentry organisation created in US region.** Irreversible; test asserts the DSN host contains `.de.sentry.io`.
9. **Waiting on D-U-N-S** after the code is ready. Checklist first.
10. **Ignored Build Step proven only on paper.** After merge, an app-only commit must show a canceled deployment; a mixed commit (app + `shared/`) must build.

## Code Examples

### Ignore-command behaviour test (runs the real string from `vercel.json`)

```ts
// @vitest-environment node
// tests/driver-app-isolation.test.ts
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const { ignoreCommand } = JSON.parse(readFileSync('vercel.json', 'utf8'))

function exitFor(files: string[]): number | null {
  const cwd = mkdtempSync(join(tmpdir(), 'ignore-'))
  const git = (...a: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.hooksPath=/dev/null', ...a], { cwd })
  git('init', '-q')
  git('commit', '-q', '--allow-empty', '-m', 'base')
  for (const f of files) { mkdirSync(join(cwd, dirname(f)), { recursive: true }); writeFileSync(join(cwd, f), 'x') }
  git('add', '-A'); git('commit', '-q', '-m', 'change')
  return spawnSync('bash', ['-c', ignoreCommand], { cwd, env: { ...process.env, VERCEL_GIT_PREVIOUS_SHA: '' } }).status
}
// app only -> 0 (skip); shared/ or app/ -> 1 (build)
```

### 16 KB alignment check

```python
# apps/driver/scripts/check_16k.py  — run: python3 -I check_16k.py <unzipped aab dir>/base/lib/{arm64-v8a,x86_64}/*.so
import struct, sys
bad = []
for p in sys.argv[1:]:
    d = open(p, 'rb').read()
    if d[:4] != b'\x7fELF' or d[4] != 2:
        continue
    phoff = struct.unpack_from('<Q', d, 0x20)[0]
    size, num = struct.unpack_from('<HH', d, 0x36)
    loads = [struct.unpack_from('<Q', d, phoff + i * size + 48)[0]
             for i in range(num) if struct.unpack_from('<I', d, phoff + i * size)[0] == 1]
    if min(loads) < 16384:
        bad.append(p)
print('FAIL' if bad else 'OK', *bad)
sys.exit(1 if bad else 0)
```
The script must also fail when no `.so` argument matched.

### Owner script shape (no secret ever passes through the assistant)

```bash
#!/usr/bin/env bash
# apps/driver/scripts/first-ios-build.sh — run by the owner in his Terminal
set -euo pipefail
cd "$(dirname "$0")/.."
npx eas-cli@28.5.0 whoami || npx eas-cli@28.5.0 login
npx eas-cli@28.5.0 build --platform ios --profile production   # asks for Apple ID, password, 2FA code
```

## State of the Art

| Old Approach | Current Approach | When | Impact |
|--------------|------------------|------|--------|
| First Play upload by hand is mandatory | `eas submit` can create it | Expo docs, 2026-11 | Manual becomes a choice |
| Metro monorepo settings by hand | Automatic for workspaces (SDK 52+) | — | We are not a workspace, so settings stay |
| AppDelegate life cycle | UIScene (required by iOS 27 SDK) | SDK 58 | Handled by Expo; no hand-edited native code |
| `eas env:create` | `eas env:set` in current docs | 2026 | Check `--help` of 28.5.0 before scripting |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `.vercelignore` applies to Git builds | Isolation | None for correctness; app files uploaded to build |
| A2 | `.easignore` allow-list form works and EAS needs no root files | Isolation | First build fails or uploads too much; caught by `build:inspect` |
| A3 | `image` may sit in the shared profile; `eas env:set` flags | EAS | Config error on first run |
| A4 | RN 0.88 / Expo / Sentry binaries are 16 KB aligned | Q7 | Library upgrade needed before release |
| A5 | iOS native layer honours `maxBreadcrumbs: 0` | Crash | URLs in native crash reports; canary test detects |
| A6 | API 37 required August 2027 | SDK | Upgrade timing |
| A7 | Certificate lifetime about 1 year; Sentry token prefixes | Inventories / hook | Wrong reminder date / weaker scan |
| A8 | Crashlytics drawbacks | Alternatives | Recommendation still holds on EU region and no-Firebase simplicity |
| A9 | Store privacy category names | Inventories | Rework in Phase 107 |

## Open Questions (RESOLVED)

1. **D-04 versus the iPhone locked-screen test.** D-04: no background-location mode "in any build of this phase, test builds included". The iOS test needs `UIBackgroundModes: location` (the Android one needs only a foreground-service permission, not background location). The roadmap guardrail words it as "any **release 1** build".
   - Recommendation: ask the owner one Russian question before planning S3: "Отдельная пробная программа (не наше приложение, в TestFlight и Google Play не загружается) может один раз запросить геолокацию с заблокированным экраном на iPhone?" If no: run S3 on Android only and move the iPhone test to Phase 107.1. Do not run the iOS variant without a yes.
   - RESOLVED: by the clarified D-04 (103-CONTEXT.md, 2026-12-28). The test runs as a separate throwaway app with its own id, outside the repository, never uploaded to a store (plans 103-10 and 103-11); if the iPhone half cannot be done that way, it moves to Phase 107.1.
2. **Do the Apple organisation membership, Play organisation account and D-U-N-S already exist?** Decides the critical path. Ask first.
   - RESOLVED: asked of the owner in plan 103-01, Task 2 (points А1 to А3); the answers go into 103-ACCOUNTS.md.
3. **Which Android phone is available** (maker matters for later battery behaviour) and the iPhone's iOS version (16.4+).
   - RESOLVED: asked of the owner in plan 103-01, Task 2 (point А4); the answers go into 103-ACCOUNTS.md.
4. **Does production's migration history create the base tables?** Decides branch versus dump in Phase 104 (`list_migrations`).
   - RESOLVED: decided in plan 103-02, Task 3 by a fixed rule from the real migration history; the decision goes into 103-STAGING.md.
5. **`expo-updates` in Phase 103?** Milestone research mentions configuring OTA early; no success criterion needs it. Recommendation: leave it out; add before the beta, since it needs a native rebuild only.
   - RESOLVED: left out of Phase 103; the config test of plan 103-13 refuses the package.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node / npm | app tooling | yes | 24.14.1 / 11.11.0 | — |
| eas-cli | builds | not installed | 28.5.0 on npm | `npx eas-cli@28.5.0` |
| Xcode | local iOS build | no (Command Line Tools only, Intel, macOS 15.7.4) | — | EAS (D-12) |
| Java / Android build | local Android build | no | — | EAS |
| adb | Android device logs, APK install | yes | 1.0.41 | install by link |
| Supabase CLI, Docker, pg_dump | staging (Phase 104) | no | — | branch via dashboard/MCP, or install then |
| gh, vercel CLI | deploy checks | yes | — | — |
| Disk | app `node_modules` | 21 GB free | — | — |
| Apple, Google, Expo, Sentry, Firebase accounts | FND-01/02/04 | unknown | — | none: blocking |
| iPhone and Android phone | FND-02/04 | owner | — | none: blocking |

**Missing with no fallback:** store and service accounts (owner), two physical phones.

## Validation Architecture

(`workflow.nyquist_validation` is not set in `.planning/config.json`: enabled.)

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 4.1.5 (site); app checks are scripts, no second test runner |
| Config file | `vitest.config.ts` |
| Quick run command | `npx vitest run driver-app driver-shared driver-crash` |
| Full suite command | `npx vitest run` and `npx tsc --noEmit` (compare with baseline 25) |
| App check | in `apps/driver`: `npx tsc --noEmit && npx expo export --platform ios && npx expo export --platform android` |

### Phase Requirements → Test Map

| Req / criterion | Behaviour | Type | Automated | Human with phone or console |
|-----------------|-----------|------|-----------|-----------------------------|
| FND-01 / SC1 | Accounts ready, name settled | manual-only | none (no console access by design) | Owner answers the Russian checklist item by item; production button check |
| FND-02 / SC2 | Bundle builds with shared contract | smoke | app check above | — |
| FND-02 / SC2 | Signed store builds finished | smoke | `eas build:list --json`: one FINISHED production build per platform | Install from TestFlight and Play; app shows version and contract version on screen |
| FND-02 | Permissions and identifiers | unit | `driver-app-config`: bundle ids, `blockedPermissions`, no `expo-location`, no background keys, `requireCommit`, `node`, exact `zod` equal to root; plus introspect check in the app | — |
| FND-03 / SC3 | Configs isolate `apps/`, keep `shared/` | unit | `driver-app-isolation`: the six edits; `.easignore` keeps `shared/` | — |
| FND-03 | Tools really ignore the app | integration | `tsc --listFilesOnly` has no `/apps/`; `vitest list --filesOnly` has none; CSS identical with and without `apps/` | — |
| FND-03 | Deploy skip logic | integration | ignore-command test (above) | — |
| FND-03 | Production unaffected | smoke | `npm run build` passes | After merge (owner go-ahead): app-only push shows a canceled deployment |
| FND-03 | Shared folder rules | unit | `driver-shared-contract`: import via `@/shared/driver-api`; only relative or `zod` imports | — |
| FND-04 / SC4 | Scrubber | unit | `driver-crash-scrub` | — |
| FND-04 | Crash arrives with version and model, no canary | e2e | owner-run Sentry API assertion script | Trigger both crash kinds on both phones |
| FND-05 / SC5 | Key inventory complete, no secrets | unit | `driver-app-inventory`: required rows, columns, no secret patterns | Owner confirms places and dates |
| FND-06 / SC5 | Data inventory covers dependencies | unit | `driver-app-inventory`: every dependency in `apps/driver/package.json` that sends data is named | Owner reads it |
| Key files cannot be committed | hook | integration | `driver-app-secret-scan`: run `.husky/pre-commit` in a temp repo with a staged fake `.p12`, expect exit 1 | — |
| 16 KB | alignment | smoke | `check_16k.py` on the `.aab` | Play Console bundle explorer |

### Sampling Rate
- Per task commit: quick command; app check for tasks touching `apps/` or `shared/`.
- Per wave merge: full suite, `tsc`, app check.
- Phase gate: full suite green, `npm run build`, both phone installs and crash checks recorded.

### Wave 0 Gaps
- [ ] `tests/driver-app-isolation.test.ts`, `tests/driver-app-config.test.ts`, `tests/driver-shared-contract.test.ts`, `tests/driver-crash-scrub.test.ts`, `tests/driver-app-secret-scan.test.ts`, `tests/driver-app-inventory.test.ts`
- [ ] Record the site baseline (tsc count, vitest result, compiled CSS size) before the isolation commit
- [ ] No framework install needed

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (Phase 104) | 2FA on Apple, Google, Expo, Sentry accounts |
| V3 Session Management | no | — |
| V4 Access Control | yes (accounts) | Least-privilege roles; second admin |
| V5 Input Validation | contract only | zod schemas in `shared/` |
| V6 Cryptography / key management | yes | EAS-managed credentials, Play App Signing, key inventory |
| V8 Data Protection | yes | Crash minimisation, EU region, data inventory |
| V14 Configuration | yes | Repo isolation, secret gates, blocked permissions |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Key or credential committed or uploaded to the build service | Information disclosure | `.gitignore`, filename gate, `.easignore`, archive inspection, `requireCommit` |
| Passenger data or trip link in a crash report | Information disclosure | No breadcrumbs or user data, default message removal, server scrubbing, canary test |
| Store or Expo account takeover ships a malicious build | Spoofing / Tampering | 2FA, company-owned identities, no shared passwords, assistant never types them |
| Malicious or typo-squatted package | Tampering | SDK-matched installs, consolidated human verify, committed lockfile, no postinstall |
| Unneeded Android permissions | Elevation of privilege | `blockedPermissions`, introspection assertion |
| Secret embedded in the app bundle | Information disclosure | Only the public DSN in the app; tokens as EAS secrets |

Commit the pre-commit and `.gitignore` changes with the `security:` prefix.

## Sources

### Primary (HIGH: reproduced or read this session)
- Throwaway prototype (SDK 58 app + `shared/`) and repo copy in the session scratchpad: Metro, tsc, vitest, eslint, Tailwind behaviour, permission introspection
- Repo files: `tsconfig.json`, `vitest.config.ts`, `eslint.config.mjs`, `vercel.json`, `app/globals.css`, `.gitignore`, `.husky/pre-commit`, `package.json`, `next.config.ts`, `lib/driver-help-contract.ts`, `app/(internal)/driver/trip/help/*`
- npm registry (`npm view`, legitimacy seam); package sources of `@sentry/react-native@8.28.1`, `@chatwoot/react-native-widget@0.0.21`

### Secondary (MEDIUM: official pages, read through a fetch tool)
- Expo: changelog (sdk-58, sdk-59-beta), versions/latest, build-reference (infrastructure, project-upload, easignore, build-with-monorepos), eas/json, submit (android, android-manual, ios, testflight), build/internal-distribution, guides (monorepos, customizing-metro, using-sentry, ios-developer-mode), eas/observe/errors, eas/environment-variables, pricing, notifications
- Vercel: project-settings, vercel-json, vercel-ignore, build-features
- Tailwind: detecting-classes-in-source-files
- Apple: programs/enroll, unlisted-app-distribution, DSA trader help, App information reference
- Google / Android: answers 13628312 and 14151465, target-sdk, page-sizes, configure-app-module
- Sentry: sensitive-data, data-storage-location; Supabase: branching

### Tertiary (LOW)
- Web search summaries on Android developer verification and `.vercelignore` behaviour

Context7 was not available to this agent (no tools exposed, no `ctx7` CLI); official pages were fetched directly. Not done: no store, Expo, Sentry or Vercel account was accessed, no cloud build was run, no device was used, `expo-doctor` and `npm run build` were not run.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (registry and SDK manifest)
- Shared folder and isolation: HIGH (reproduced); the same on EAS servers: MEDIUM until the first build
- EAS, stores, Sentry, Vercel skip: MEDIUM (docs only)
- Locked-screen behaviour: LOW until the spike

**Research date:** 2026-12-28
**Valid until:** 2027-01-11 for SDK versions and images (SDK 59 release expected); about 30 days for store rules
