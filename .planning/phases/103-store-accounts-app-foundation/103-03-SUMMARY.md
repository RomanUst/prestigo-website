---
phase: 103-store-accounts-app-foundation
plan: 03
status: complete
completed: 2026-12-29
subsystem: infra
tags: [expo, react-native, metro, zod, isolation, vercel, tailwind, pre-commit, security]

requires:
  - phase: 103-02
    provides: code tree with installed app packages, the website baseline, the two QA scripts
provides:
  - apps/driver: one-screen Expo SDK 58 app that bundles for iPhone and Android
  - shared/driver-api: DRIVER_API_VERSION and clientInfoSchema (first piece of the shared contract)
  - isolation of the website's type check, tests, linter, Tailwind and Vercel deploys from apps/
  - key / certificate / store credential file gate in the pre-commit hook, .gitignore block, .easignore allow list
affects: [103-06, 103-07, 103-08, 103-09, 103-13, 104]

actuals:
  tokens: 9498      # chars/4 over the 23 hand-written files; with the machine-made apps/driver/package-lock.json of plan 103-02 the diff is 91982
  tasks: 2
  commits: 1        # measured: git rev-list --count 53b4e4cf..HEAD in the CODE TREE
plan_head_before: 53b4e4cfbc694aa3985846fcd2977487efad9ae0
plan_head_after: 1c12e75ddba6d71fa1efa2163056a2f951d23f05

tech-stack:
  added: []   # nothing installed in this plan; the app's packages were installed in 103-02
  patterns:
    - "shared/ is imported by the app as @shared/* (Metro watchFolders + nodeModulesPaths) and by the site as @/shared/*"
    - "test files build probe class names and secret-shaped text from pieces at run time (Tailwind and the hook read tests/ too)"
    - "everything that needs files in a test runs in a throwaway folder under os.tmpdir()"

key-files:
  created:
    - apps/driver/app.json
    - apps/driver/eas.json
    - apps/driver/metro.config.js
    - apps/driver/tsconfig.json
    - apps/driver/src/app/_layout.tsx
    - apps/driver/src/app/index.tsx
    - apps/driver/src/build-info.ts
    - shared/driver-api/index.ts
    - shared/driver-api/version.ts
    - tests/driver-app-isolation.test.ts
    - tests/driver-app-secret-scan.test.ts
    - .vercelignore
    - .easignore
  modified:
    - tsconfig.json
    - vitest.config.ts
    - eslint.config.mjs
    - app/globals.css
    - vercel.json
    - .gitignore
    - .husky/pre-commit
    - scripts/qa/driver-app-site-check.sh

key-decisions:
  - ".easignore lets the two folders back in with !/apps and !/shared (no trailing slash): the slash form leaves the bare folder name ignored for tools that use the ignore package"
  - "The compare script reads whole lists with grep -c instead of grep -q, which gave a false FAIL under pipefail"
  - "The app name and id are the plan's defaults (Prestigo Driver, com.rideprestigo.driver); the owner's answer is still open"

requirements-completed: []          # none is complete after this plan alone, see below
requirements-advanced: [FND-02, FND-03, FND-05]

metrics:
  duration: 23 min
  tasks: 2
  files: 24
---

# Phase 103 Plan 03: Driver App Folder, Isolated from the Website — Summary

**One-screen Expo SDK 58 app in `apps/driver` that reads the shared zod contract from `shared/driver-api` and bundles for iPhone and Android, committed together with every edit that keeps the website's type check, tests, linter, Tailwind build and Vercel deploys away from it, plus a file-name gate for keys and certificates.**

## Commits

CODE TREE `Prestigo-wt-driver-app`, branch `feat/103-driver-app` (not pushed):

| Commit | Message | Files |
|--------|---------|-------|
| `1c12e75d` | security(103-03): add the driver app folder, isolated from the website | 24 |

One commit on purpose (D-11). `git rev-list --count origin/main..HEAD` = 1, `git status --short` is empty.

## What was built

**Task 1 (tracer, no commit of its own)**
- `shared/driver-api/version.ts`: `DRIVER_API_VERSION = 'v1'`. `shared/driver-api/index.ts`: re-exports it and exports `clientInfoSchema` (strict object: `platform` ios or android, `appVersion` three numbers with dots, `buildNumber` 1 to 10 digits as text) and the type `ClientInfo`. Imports: `zod` and a relative file only.
- `apps/driver/metro.config.js`: the reproduced form of the research (`getSentryExpoConfig`, `watchFolders` + `../../shared`, `resolver.nodeModulesPaths` = the app's own `node_modules`).
- `apps/driver/tsconfig.json`: extends `expo/tsconfig.base`, strict, paths `@/*`, `@shared/*`, `zod`.
- `apps/driver/app.json`: Prestigo Driver, slug `prestigo-driver`, scheme `prestigodriver`, 1.0.0, portrait, ios and android, id `com.rideprestigo.driver` on both, `supportsTablet` false, `usesNonExemptEncryption` false, three blocked Android permissions, plugin `expo-router` only. Nothing about location, background modes, notifications or maps.
- `apps/driver/eas.json`: cli `>= 28.5.0`, `requireCommit` true, `appVersionSource` remote; base profile node 24.14.1 and image `sdk-58`; development, preview (apk), production (`autoIncrement`); submit to the Play internal track as a draft.
- `apps/driver/src/build-info.ts`: `getClientInfo()` reads version and build number from `expo-application` and the platform from `react-native`, parses them with `clientInfoSchema`, returns the value or a readable error text, never throws.
- `apps/driver/src/app/_layout.tsx` (Stack, light status bar) and `src/app/index.tsx` (navy `#0F1D2C`, name in gold `#BFA06A`, "Version x (y)", "Contract v1", "Test build. Trips are still run in the web cabinet."). No network call.

**Task 2**
- `tsconfig.json` exclude `node_modules`, `apps`; `vitest.config.ts` exclude = defaults + `apps/**`; `eslint.config.mjs` ignores `apps/**`; `app/globals.css` gets `@source not "../apps";`.
- `.vercelignore` (new): `/apps`, with a comment that `shared/` must never be listed.
- `vercel.json`: `ignoreCommand` (137 characters) = `P="${VERCEL_GIT_PREVIOUS_SHA:-HEAD^}"; git diff --quiet "$P" HEAD -- . ":(exclude)apps" && ! git diff --quiet "$P" HEAD -- apps || exit 1`. `framework`, `regions` and the five cron entries are unchanged (a test checks it).
- `.gitignore`: the "Driver app" block of the research. `.easignore` (new, root): allow list for the build upload.
- `.husky/pre-commit`: `KEY_FILES` file-name gate after the `.env` gate; `SECRET_RE` extended with the body line of a Google service account file and Sentry token prefixes; `apps/driver/package-lock.json` left out of both content scans. Existing gates untouched.

## Verification: what was run and what it printed

**Task 1 verify** (type check of the app, export for both platforms, both `metadata.json` present): exit 0.
```
iOS Bundled 19354ms node_modules/expo-router/entry.js (1221 modules)
› ios bundles (1): _expo/static/js/ios/entry-c43681aea3c1562b570f89c94bb9450b.hbc (3MB)
Exported: dist/ios
Android Bundled 11487ms node_modules/expo-router/entry.js (1215 modules)
› android bundles (1): _expo/static/js/android/entry-e7616d65e1696a60ad6d27fb17b15068.hbc (3MB)
Exported: dist/android
```
No "Unable to resolve module" in the log. Before the commit `git log origin/main..HEAD` was empty.

Extra check for "zod taken from the app's own packages" (not asked by the plan): an iOS export with a source map lists 1203 sources; the only ones outside `apps/driver` are `../../shared/driver-api/index.ts` and `../../shared/driver-api/version.ts`; all 76 zod modules come from `apps/driver/node_modules/zod`. The extra export folder was removed afterwards.

**Task 2, red run** (tests written first, before any edit): `Test Files 2 failed (2)`, `Tests 60 failed | 6 passed (66)`. The 6 that passed are guards of behaviour that already existed (ordinary files pass the hook, a private key header in a source file is blocked, `vercel.json` keeps its keys).

**Task 2 verify 1**, after the commit: `Test Files 2 passed (2)`, `Tests 66 passed (66)`, vitest exit 0; `npx eslint --quiet` on the two tests and `shared/driver-api/index.ts`: exit 0, no output.

**Task 2 verify 2**, `bash scripts/qa/driver-app-site-check.sh compare ../Prestigo-wt-phase97/.planning/phases/103-store-accounts-app-foundation/103-BASELINE.md`, after the commit, exit 0:
```
OK   type errors: 25
OK   compiled CSS unchanged
OK   type check sees shared/driver-api and nothing under apps/
OK   test run sees tests/driver-app-isolation.test.ts and nothing under apps/
```

**Task 2 verify 3** (the listed files are all in HEAD and there is exactly one commit ahead of `origin/main`): exit 0.

**`sh scripts/qa/secret_gate_probe.sh`**: exit 0, 23 probes, every one as expected (17 BLOCKED, 6 ALLOWED): the older gates still work.

**Project quality gate (`verify` skill) and full suite**: 25 type errors, none in a changed file; lint of the changed site-side files clean; full `npx vitest run`: `Test Files 13 failed | 646 passed | 2 skipped (661)`, `Tests 44 failed | 23414 passed | 16 skipped | 138 todo (23612)`. The 13 failing files are exactly the 13 named in `103-BASELINE.md`.

## What the tests cover

`tests/driver-app-isolation.test.ts` (265 lines, 23 tests)
- tsconfig excludes `apps` and not `shared`; vitest's exclude holds every default and `apps/**`; ESLint ignores `apps/driver/src/app/index.tsx` and does not ignore `shared/driver-api/index.ts`.
- Tailwind, in a temporary folder with a copy of `app/globals.css`: a class used only under `apps/` is absent from the compiled CSS, a class under `components/` is present.
- The real `ignoreCommand` string, in temporary git repositories, run by bash and by sh: only `apps/` changed 0; `shared/` changed 1; `apps/` and `app/` changed 1; previous commit equal to HEAD 1; unknown previous commit 1; empty commit 1; a folder named `appsx` 1; length at most 256.
- `.vercelignore` names `/apps` and no rule names `shared`; with `.easignore` as the ignore file only `apps/driver/app.json`, `apps/driver/src/app/index.tsx` and `shared/driver-api/index.ts` are kept out of 25 probe files.

`tests/driver-app-secret-scan.test.ts` (198 lines, 43 tests)
- A copy of `.husky/pre-commit` in a temporary repository: 13 key, certificate and credential file names are blocked with the file named, also with binary content and at the repository root; `notes.md` and ordinary app files pass.
- A private key header in `apps/driver/package-lock.json` is not scanned; the same line in `apps/driver/a.ts` is blocked; the service account body line and both Sentry token kinds are blocked; the hook does not print the value.
- A copy of `.gitignore`: 20 key, certificate, Expo output and native folder paths are ignored; `apps/driver/app.json` and `shared/driver-api/index.ts` are still tracked.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The compare script reported a false FAIL for the type checker's file list**
- **Found during:** Task 2, first run of `compare`
- **Issue:** `scripts/qa/driver-app-site-check.sh` (written in plan 103-02) ran `printf … | grep -q …` under `set -o pipefail`. `grep -q` leaves at the first match; on the 4111-line list of `tsc --listFilesOnly` (400 KB) `printf` then dies of a broken pipe, the pipeline ends with 141 and the check reads as "not found". Reproduced on its own: status 141 with `grep -q`, 0 with `grep -c`. The check could not be seen failing in plan 103-02, because `compare` stopped earlier with "no app folder".
- **Fix:** a small `has` helper that uses `grep -c` (reads the whole input), used for both list checks. The baseline was not touched.
- **Files modified:** scripts/qa/driver-app-site-check.sh
- **Commit:** 1c12e75d

**2. [Rule 1 - Bug] `.easignore` lets the folders back in with `!/apps` and `!/shared`, not `!/apps/` and `!/shared/`**
- **Found during:** Task 2, writing the `.easignore` test
- **Issue:** the research form (marked ASSUMED there) ends the two rules with a slash. With the `ignore` package (5.3.2, measured in this repository's `node_modules`) such a rule fits `apps/` but not the bare name `apps`: `ignores('apps')` is true, so a tool that walks folders and asks by bare name would drop the whole app from the upload. Without the slash `ignores('apps')` is false, and every other answer (site files, `node_modules`, `.env` files, keys) is the same. Git reads both forms the same way.
- **Fix:** rules written without the trailing slash; one test pins this. No other plan refers to the literal form.
- **Files modified:** .easignore, tests/driver-app-isolation.test.ts
- **Commit:** 1c12e75d
- **Still open:** how the EAS tool really reads the file is proven only by inspecting the real archive (plans 103-08 and 103-09).

### Other differences, with reasons

- **No separate RED commit.** The task is `tdd="true"`, but the plan's own commit rule (D-11) allows one commit only. The tests were written and run first; the red result is quoted above.
- **More tests than the behaviour list:** the `.gitignore` block, sh next to bash, the `appsx` case, the service account line and the Sentry tokens, and the unchanged keys of `vercel.json`. They cover edits the action asks for but the behaviour list does not name.
- **`.easignore` also lists `*.apk`, `*.aab`, `*.ipa`**, and the name gate prints one more line with the unstage hint. Both are additions, nothing was left out.
- **`eas.json` keeps `environment` on the development and preview profiles**, as in the research block the plan points to; the plan's prose names it only for production.
- **Executor branch guard.** The executor protocol expects an `agent-*` branch inside a worktree. By the plan and the orchestrator's instruction this plan ran directly in the CODE TREE on `feat/103-driver-app`.
- **First version of the two tests added 2 type errors** (`NODE_ENV` is required in `ProcessEnv` on this site). Fixed before the commit; the compare script caught it (27 against 25).

## Not verified

- **No build service was contacted.** Whether EAS accepts `eas.json` as written (one `image: sdk-58` for both platforms is ASSUMED in the research) and what the uploaded archive really holds: plans 103-08 and 103-09.
- **Vercel was not contacted.** That Vercel runs the `ignoreCommand` as tested here, and whether `.vercelignore` applies to deployments from git: plans 103-06 and 103-07. Nothing was pushed.
- **The app was not started** on a phone or a simulator. Type check and bundling for both platforms passed; how the screen looks, and that `expo-application` returns values the schema accepts on a real build, is unseen.
- **The website's `npm run build` was not run** in this plan. Type errors, compiled CSS and both file lists match the baseline; the build itself is not proven here.
- **Permissions of the built app** (`expo config --type introspect`) were not checked: plan 103-13.
- **Full suite:** the failing files match the baseline one for one, but 44 tests failed now against 46 at the baseline. Which two differ was not looked into.
- **App name and id** are the plan's defaults; `103-ACCOUNTS.md` still says `app_name=unknown`, `app_id=unknown`.

## Notes for later plans

- `apps/driver/dist/` (the exports of the Task 1 verify) stays in the CODE TREE; git ignores it.
- `npx eslint apps` now ends with "all files are ignored": do not put `apps` into lint commands.
- Words written in `tests/`, `shared/`, `scripts/` or `docs/` can enter the site's CSS when they look like a Tailwind class. The compare script is the check; in this plan the CSS stayed byte for byte the same.
- The hook now blocks any staged file whose name ends in `.pem`, `.key`, `.cer` and the other listed types, anywhere in the repository. No tracked file matches today.

## Known Stubs

None. The screen's four lines are real values; nothing is wired to placeholder data.

## Threat Flags

None beyond the plan's threat model. The app calls no network and adds no endpoint, no sign-in path and no schema.

## Self-Check: PASSED

- CODE TREE: all 24 files of the plan exist and are in commit `1c12e75d`; `git status --short` empty; `origin/main..HEAD` holds 1 commit.
- All three Task 2 verify commands were run again after the commit and ended 0.
