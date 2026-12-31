---
phase: 103-store-accounts-app-foundation
plan: 13
status: complete
completed: 2026-12-29
subsystem: testing
tags: [guards, permissions, config, tests, expo, zod, security]

requires:
  - phase: 103-03
    provides: apps/driver (app.json, eas.json, package.json), shared/driver-api, the compare script
provides:
  - tests/driver-app-config.test.ts: guard for app ids, blocked permissions, forbidden kinds of packages, build profiles, zod pin
  - tests/driver-shared-contract.test.ts: guard for the shared contract and the import rules of shared/
  - apps/driver/scripts/check-permissions.mjs: yes-or-no check of the generated phone permissions
affects: [103-04, 103-05, 103-07, 103-08, 103-09, 104, 106]

actuals:
  tokens: 4352      # chars/4 over the three files written (17410 characters)
  tasks: 2
  commits: 2        # measured: git rev-list --count 1c12e75d..HEAD in the CODE TREE
plan_head_before: 1c12e75ddba6d71fa1efa2163056a2f951d23f05
plan_head_after: bb12800ff895e8d760baa190d3e240031de61a5f

tech-stack:
  added: []   # nothing installed
  patterns:
    - "the site's tests read the app's JSON files with fs and never import from apps/"
    - "a forbidden kind of package is found by a word in its name, in plugins and in direct dependencies"
    - "the permission check asks Expo for the generated settings (expo config --type introspect), no native build"

key-files:
  created:
    - tests/driver-app-config.test.ts
    - tests/driver-shared-contract.test.ts
    - apps/driver/scripts/check-permissions.mjs
  modified: []

key-decisions:
  - "The script calls npx with --no-install, so a missing expo ends in an error and never in a download (D-16)"
  - "Forbidden packages are matched as a part of the name (location, task-manager, notifications, maps, updates, background), in app.json plugins and in the four dependency groups of the app's package.json; the lockfile is not scanned, because expo-dev-client brings expo-updates-interface with it"
  - "An empty Android permission list fails the script: without INTERNET the answer cannot be a real one"

requirements-completed: []
requirements-advanced: [FND-02, FND-03]

metrics:
  duration: 6 min
  tasks: 2
  files: 3
---

# Phase 103 Plan 13: Guards for the App's Config, Permissions and the Shared Folder — Summary

**Two site-side test files that go red when the driver app loses its ids, its blocked permissions or its build settings, gains a location, map, notification, update or background package, or when `shared/` imports anything but its own files and zod; plus `check-permissions.mjs`, which asks Expo for the generated native settings and answers "OK permissions" or names what is wrong.**

## Commits

CODE TREE `Prestigo-wt-driver-app`, branch `feat/103-driver-app` (not pushed):

| Commit | Message | Files |
|--------|---------|-------|
| `228aac90` | test(103-13): guard the driver app config and the shared folder | tests/driver-app-config.test.ts, tests/driver-shared-contract.test.ts |
| `bb12800f` | test(103-13): check the generated phone permissions of the driver app | apps/driver/scripts/check-permissions.mjs |

`git rev-list --count origin/main..HEAD` = 3 (one of plan 103-03, two of this plan). `git status --short` is empty.

## What was built

**Task 1**

`tests/driver-app-config.test.ts` (196 lines, 14 tests). Reads `apps/driver/app.json`, `apps/driver/eas.json`, `apps/driver/package.json` and the root `package.json` from disk as JSON.
- app.json: both ids are `com.rideprestigo.driver`; the three blocked Android permissions are listed; `usesNonExemptEncryption` false; `supportsTablet` false; no key named `UIBackgroundModes` and no key starting with `NSLocation` at any depth; `android.permissions`, if someone adds it, holds no location, foreground-service or background entry; no plugin of a forbidden kind. The plugin list itself is not pinned (plan 103-07 adds the Sentry plugin), only `expo-router` must be in it.
- package.json: no dependency of a forbidden kind in `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies`; zod is an exact version and equal to the site's (4.3.6 today); no `workspaces` in the app or in the root; `apps/driver/package-lock.json` exists.
- eas.json: `requireCommit` true, `appVersionSource` remote; every profile except `base` resolves, through `extends`, to node 24.14.1 and image `sdk-58`; production has `autoIncrement` true and no `developmentClient`.
- One test checks the forbidden list itself: it catches `expo-location`, `expo-task-manager`, `expo-notifications`, `react-native-maps`, `expo-maps`, `expo-updates`, `expo-background-task`, `@react-native-community/geolocation`, reads a plugin written as `[name, options]`, and lets `expo-router`, `expo-application`, `@sentry/react-native/expo` and `expo-dev-client` through.

`tests/driver-shared-contract.test.ts` (116 lines, 12 tests). Imports `DRIVER_API_VERSION` and `clientInfoSchema` from `@/shared/driver-api`, the way the site does.
- The version is `v1`; a good client info parses for ios and android; refused: an extra key, a two-part version, letters in the build number, an unknown platform, a build number sent as a number, a missing platform.
- Walks every code file under `shared/`: each module name (`import`, `export … from`, `import()`, `require()`) is exactly `zod` or relative, and a relative one may not lead out of `shared/`; no file contains `process.env`. Two more tests make sure the walk sees both contract files and that the search finds all six forms of import.

**Task 2**

`apps/driver/scripts/check-permissions.mjs` (134 lines). Runs `npx --no-install expo config --type introspect --json` in the app folder with telemetry off and reads `_internal.modResults`.
- Android: `uses-permission` (and `uses-permission-sdk-23`, if present) without the entries marked `tools:node="remove"`. Fails on a permission outside `INTERNET`, `VIBRATE`, `ACCESS_NETWORK_STATE`, `CHANGE_WIFI_MULTICAST_STATE`; on a missing manifest or permission list; on an empty list.
- iPhone: fails when `infoPlist` is missing or empty, holds `UIBackgroundModes`, or holds a key starting with `NSLocation`.
- App ids: `ios.bundleIdentifier`, `android.package` and the manifest's `package` must be `com.rideprestigo.driver`.
- Success: `OK permissions` on the first line of stdout, then what it saw. Failure: `FAIL permissions` and one line per problem on stderr, exit 1. A failed or unreadable `expo config` is a failure too.

## Verification: what was run and what it printed

**Task 1 verify** (`npx vitest run` on the four driver app test files, then `npx eslint --quiet` on the two new tests and `shared/driver-api/index.ts`), run before the commit and again after both commits:
```
 Test Files  4 passed (4)
      Tests  92 passed (92)
```
vitest exit 0; eslint exit 0, no findings (only the Browserslist age notice).

**Task 1 acceptance, by hand, each undone with `git checkout -- <file>`:**
- plugin `expo-location` added to app.json: `Tests 1 failed | 13 passed (14)`, message `forbidden plugins: expo-location`.
- dependency `expo-notifications` added to the app's package.json: `forbidden packages: expo-notifications`.
- a file under `shared/driver-api/` importing `@/lib/supabase` and reading `process.env`: both rules failed and named the file. The file was removed.

**Task 2 verify 1** (`o=$(cd apps/driver && EXPO_NO_TELEMETRY=1 node scripts/check-permissions.mjs) && printf '%s\n' "$o" | grep -q '^OK permissions'`): exit 0, before the commit and after it. The script printed:
```
OK permissions
  Android permissions (2): android.permission.INTERNET, android.permission.VIBRATE
  Android permissions removed (3): android.permission.SYSTEM_ALERT_WINDOW, android.permission.READ_EXTERNAL_STORAGE, android.permission.WRITE_EXTERNAL_STORAGE
  Android app id: com.rideprestigo.driver
  iPhone background modes: none
  iPhone usage texts (1): NSLocalNetworkUsageDescription
  iPhone app id: com.rideprestigo.driver
```

**Task 2 acceptance, by hand, each undone with `git checkout -- apps/driver/app.json`:**
- `ios.infoPlist.UIBackgroundModes = ["location"]`: exit 1, `iPhone background modes are set: UIBackgroundModes = ["location"]`.
- `android.permissions` with `ACCESS_BACKGROUND_LOCATION` and an `NSLocationAlwaysAndWhenInUseUsageDescription` text: exit 1, both named.
- both app ids changed: exit 1, three lines (manifest package, Android id, iPhone id).
- app.json made unreadable: exit 1, `expo config ended with status 1`.
In the first three cases stdout was measured and was empty (in the fourth it was not captured), so the `grep '^OK permissions'` of the verify command cannot pass by accident.

**Task 2 verify 2**, `bash scripts/qa/driver-app-site-check.sh compare ../Prestigo-wt-phase97/.planning/phases/103-store-accounts-app-foundation/103-BASELINE.md`, run after Task 1's files, after Task 2's file and once more after the last commit, exit 0 each time:
```
OK   type errors: 25
OK   compiled CSS unchanged
OK   type check sees shared/driver-api and nothing under apps/
OK   test run sees tests/driver-app-isolation.test.ts and nothing under apps/
```

**Plan verification** (`npx vitest run driver-app driver-shared`): 4 files, 92 tests, exit 0.

No package was installed: `apps/driver/package.json` and `apps/driver/package-lock.json` are unchanged, and the script cannot download (`--no-install`).

## Deviations from Plan

### Auto-added (Rule 2, checks the plan's threat model asks for in spirit)

**1. The script calls `npx --no-install expo`, not `npx expo`**
- **Reason:** plain `npx` downloads a package it does not find. With `--no-install` a missing `expo` is an error (D-16, T-103-SC).
- **File:** apps/driver/scripts/check-permissions.mjs — **Commit:** bb12800f

**2. The script fails on an empty Android permission list and on an empty `infoPlist`, also reads `uses-permission-sdk-23` and compares the manifest's `package`**
- **Reason:** the plan says "an empty answer cannot pass"; a list without `INTERNET` is not a real answer. The second permission tag is another way to ask for a permission.
- **Commit:** bb12800f

**3. The config test also looks at `android.permissions`, and the shared test also refuses a relative import that leaves `shared/`**
- **Reason:** D-04 names permissions, not only keys; `../lib/x` is relative and would still carry site code into the app (T-103-41).
- **Commit:** 228aac90

### Other differences, with reasons

- **More tests than the action lists:** two more refused inputs (build number as a number, missing platform), a self-test of the forbidden list, a self-test of the import search, and "the walk sees both contract files". They keep the guards from passing because they look at nothing.
- **Build profiles:** node and image are asserted for every profile after `extends` is followed, not only on `base`.
- **Executor branch guard.** The protocol expects an `agent-*` branch inside a worktree. By the plan and the orchestrator's instruction this plan ran directly in the CODE TREE on `feat/103-driver-app`.
- **The project's `verify` skill was not run** before the two commits: both are test and script files, and the compare script covered the type check and the CSS.

## Not verified

- **Permissions that a library's own Android manifest adds while Gradle builds** are not in Expo's generated settings. The check saw `INTERNET` and `VIBRATE` only; `ACCESS_NETWORK_STATE` and `CHANGE_WIFI_MULTICAST_STATE` are in the allow list on the word of the research and were not seen here. The permissions of the built app are proven only on a real build (plans 103-08 and 103-09).
- **The full test suite was not run** in this plan, only the four driver app files and the compare script. The plan adds two test files and touches no site code.
- **The website's `npm run build` was not run.**
- **No build service, no store and no phone was contacted.** Nothing was pushed.

## Notes for later plans

- Run the permission check as `cd apps/driver && node scripts/check-permissions.mjs`; the answer is the exit status and the first line of stdout (`OK permissions`). On failure the text is on stderr.
- A direct dependency or plugin whose name contains `location`, `task-manager`, `notifications`, `maps`, `updates` or `background` makes `tests/driver-app-config.test.ts` red. Phase 106 (push) will have to change the list on purpose; that is the intent.
- A comment under `shared/` that says `from 'something'` is read as an import by the test. Keep such wording out of comments there, or write the name without quotes.
- `apps/driver/scripts/` is not ignored by git and is outside the site's lint and type check (`apps/**`).

## Known Stubs

None.

## Threat Flags

None. No endpoint, no sign-in path, no schema and no file access outside the repository was added.

## Self-Check: PASSED

- CODE TREE: `tests/driver-app-config.test.ts`, `tests/driver-shared-contract.test.ts`, `apps/driver/scripts/check-permissions.mjs` exist and are in HEAD; commits `228aac90` and `bb12800f` are in `git log`; `git status --short` is empty.
- Both tasks' verify commands were run again after the last commit and ended 0.
