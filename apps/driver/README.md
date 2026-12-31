# Prestigo Chauffeur

The driver app for iPhone and Android (Expo SDK 58, React Native). Release 1 is a
foundation: one screen with the version, a diagnostics screen and crash reporting.
Trips are still run in the web cabinet.

## How this folder relates to the website

- It is outside the website's build. The site's type check, tests, linter, Tailwind
  scan and Vercel deploys do not look into `apps/`.
- It has its own `package.json`, its own lockfile and its own `node_modules`. The
  repository is not an npm workspace.
- Code shared with the site lives in `shared/` at the repository root and is imported
  as `@shared/*`. The app never imports from `lib/`, `app/` or `components/`.

## Commands

Run in `apps/driver` (packages are installed with `npm ci --ignore-scripts`):

| What | Command |
|------|---------|
| Type check | `npm run typecheck` |
| Bundle for iPhone | `npm run export:ios` |
| Bundle for Android | `npm run export:android` |
| Permission check | `node scripts/check-permissions.mjs` (first line must be `OK permissions`) |
| Ready for a store build? | `node scripts/check-release-config.mjs` |

Run in the repository root:

| What | Command |
|------|---------|
| Tests that guard this folder | `npx vitest run driver-app driver-shared driver-crash` |
| The website is unchanged | `bash scripts/qa/driver-app-site-check.sh compare <baseline file>` |
| Render the app icon again | `node scripts/render-driver-app-icons.mjs` |

## How a build is made

Builds are made in the cloud by EAS (this Mac cannot build current iOS), and only
from a fresh clone of `main`, never from a working folder.

1. Once: the owner runs `bash apps/driver/scripts/setup-eas.sh` in his Terminal. It
   signs in to Expo, links the project and stores the Sentry upload token in the
   build service.
2. Per build: clone `main` into a new folder, `npm ci --ignore-scripts` in
   `apps/driver`, then `bash apps/driver/scripts/first-build.sh ios` or
   `... android`. The script refuses uncommitted changes, a clone whose `origin` is
   not the website's repository on GitHub, code that is not on `origin/main`, a
   failed release or permission check, and a missing Expo sign-in.

The scripts hold no secret and read none. Passwords, codes and tokens are typed
by the owner into the build tool's own prompts. The build tool is always
`eas-cli` at the one version written in the scripts.

Alerts on Android need the Firebase file. It is not in git: the build service keeps
it as a file variable `GOOGLE_SERVICES_JSON`, and `app.config.js` hands it to the
build. Without it the app works, but the phone gets no push token and the profile
says that it is not connected to the alerts yet.

## Never

- No npm workspaces, and no install from the repository root that includes this folder.
- No import from `lib/` or any other site folder: only from `shared/`.
- No generated `ios/` or `android/` folder in git. They are made anew on every build.
- No background location in release 1 builds: no task-manager or background
  package, plugin, permission or mode. `expo-location` is the one location package,
  with every background switch off (the tests and both check scripts fail on more).
- No trial code here. Spikes live in their own throwaway project outside the
  repository, with their own app id.
- No key, certificate or store credential file in the repository (the pre-commit
  hook stops them by name).
- No user, context, extra value or trail entry handed to the crash tool, and no data
  in an error text: app errors are fixed `PD-` codes.

## When you change this folder

A new package, a new permission or a new piece of driver or passenger data goes
together, in the same commit, with an update of
`docs/driver-app/data-inventory.md`. A test fails when a package of
`package.json` has no row there. Keys and certificates are listed in
`docs/driver-app/keys-inventory.md`.
