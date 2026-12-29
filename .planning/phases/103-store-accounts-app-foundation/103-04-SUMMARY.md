---
phase: 103-store-accounts-app-foundation
plan: 04
status: complete
completed: 2026-12-29
subsystem: infra
tags: [crash-reporting, sentry, privacy, security, expo, react-native, tdd, scripts]

requires:
  - phase: 103-03
    provides: apps/driver (one-screen app, @shared alias, build-info), isolation of the site from apps/
  - phase: 103-13
    provides: config and shared-folder guards, check-permissions.mjs
provides:
  - shared/crash-scrub.ts: scrubEvent, the filter every JavaScript crash event passes before it leaves the phone
  - apps/driver/src/crash: config (address, EU-only rule), init (Sentry start with collection off), test-crash (markers and two crash kinds)
  - diagnostics screen (version, build, contract, platform, phone model, state of crash reporting, two test crash buttons)
  - apps/driver/scripts/check-crash-events.mjs + .sh: yes-or-no judge of received test crash events
  - apps/driver/scripts/check-release-config.mjs: yes-or-no check of the app folder before a store build
  - apps/driver/scripts/check_16k.py: 16 KB page check of native libraries
affects: [103-07, 103-08, 103-09, 103-10, 103-11, 103-12, 104, 107]

actuals:
  tokens: 26960     # bytes/4 over the 14 files changed (107841 bytes)
  tasks: 3
  commits: 5        # measured: git rev-list --count bb12800f..HEAD in the CODE TREE
plan_head_before: bb12800ff895e8d760baa190d3e240031de61a5f
plan_head_after: 93cadb68314a4edb152b95547e917a50cf8a6702

tech-stack:
  added: []   # nothing installed; @sentry/react-native 8.28.1, expo-device, expo-constants were installed in 103-02
  patterns:
    - "crash events are rebuilt from a short list of known fields (allow list), never cleaned in place"
    - "app errors carry a fixed PD- code and never data (rule written at the top of shared/crash-scrub.ts)"
    - "check scripts are tested as separate programs on example files; --root keeps tests off the real app folder"
    - "an owner-run script reads a secret with read -rs and hands it on through the environment only"

key-files:
  created:
    - shared/crash-scrub.ts
    - tests/driver-crash-scrub.test.ts
    - tests/driver-app-scripts.test.ts
    - apps/driver/src/crash/config.ts
    - apps/driver/src/crash/init.ts
    - apps/driver/src/crash/test-crash.ts
    - apps/driver/src/app/diagnostics.tsx
    - apps/driver/scripts/check-crash-events.mjs
    - apps/driver/scripts/check-crash-events.sh
    - apps/driver/scripts/check-release-config.mjs
    - apps/driver/scripts/check_16k.py
  modified:
    - apps/driver/src/app/_layout.tsx
    - apps/driver/src/app/index.tsx
    - apps/driver/app.json

key-decisions:
  - "scrubEvent builds a new event from known fields; whatever is not on the list is not copied (stricter than deleting the fields the plan names)"
  - "Names of files, functions and routes that contain a blank are removed whole; in fields the phone fills in, a run of digits inside a code (model 22101316UG, build BP2A.250805.005) is not taken for a phone number"
  - "Crash reporting starts only for an https address whose host ends in .de.sentry.io; the address is empty in this plan, so it is off"
  - "The crash tool is given no trail at the source: maxBreadcrumbs 0, beforeBreadcrumb returning null and every native breadcrumb switch of 8.28.1 off"
  - "check-crash-events.mjs sends the token only to the address the run started with: a next page on another address and any redirect stop the run"

requirements-completed: []          # FND-04 is built and testable; its live proof on two phones is plan 103-12
requirements-advanced: [FND-04]

metrics:
  duration: 38 min
  tasks: 3
  files: 14
---

# Phase 103 Plan 04: Crash Reporting Without Passenger Data — Summary

**A crash event filter in `shared/` that rebuilds every JavaScript crash event from a short list of known fields, a crash module that starts Sentry (EU region only) with every kind of data collection off, a diagnostics screen with two test crashes that plant CANARY markers first, and three check scripts that answer yes or no. Crash reporting is off in this plan: no Sentry address exists yet, and nothing was sent anywhere.**

## Commits

CODE TREE `Prestigo-wt-driver-app`, branch `feat/103-driver-app` (not pushed):

| Commit | Message | Files |
|--------|---------|-------|
| `10781dac` | test(103-04): add failing tests for the crash event filter | tests/driver-crash-scrub.test.ts, shared/crash-scrub.ts (pass-through for this one commit) |
| `25a39fa7` | security(103-04): filter crash events before they leave the phone | shared/crash-scrub.ts |
| `e48a80b4` | security(103-04): report crashes without passenger data and add a diagnostics screen | apps/driver/src/crash/{config,init,test-crash}.ts, src/app/{_layout,index,diagnostics}.tsx, app.json |
| `4a38ed89` | test(103-04): add failing tests for the driver app check scripts | tests/driver-app-scripts.test.ts |
| `93cadb68` | feat(103-04): scripts that check crash reports, the release config and 16 KB pages | four scripts, one test edit |

`git rev-list --count origin/main..HEAD` = 8. `git status --short` is empty.

## What was built

**Task 1 — `shared/crash-scrub.ts` (370 lines, no import)**

`scrubEvent<T>(event: T): T` returns a new plain object; the generic type keeps the caller's event type, so `shared/` needs nothing from the crash package.
- Kept at the top level, each after a shape check: `event_id`, `timestamp`, `level`, `platform`, `type`, `release`, `dist`, `environment`, `sdk` (name, version), `transaction`, `message`, `logentry`, `exception`, `tags`, `contexts`, `debug_meta`. Everything else is not copied: `user`, `request`, `extra`, `breadcrumbs`, `server_name`, `fingerprint`, `modules`, `threads` and any key nobody listed.
- `tags`: only `test_crash`, and only when its value is a short lowercase word.
- `contexts`: only `device`, `os`, `app`, and in each only a fixed list of fields the phone or the build fills in (model, manufacturer, system name and version, app version and build, and a few more). `contexts.device.name` is not on the list.
- Error text: the `value` of an exception becomes `[removed]` unless the type is exactly `TypeError`, `ReferenceError` or `RangeError`, or the text is only an app code `PD-` + capitals, digits, dashes. `event.message` and `logentry` stay only when they are such a code. The exception type stays when it is a plain class name.
- Text that stays is searched for: the path after `/driver/trip/`, `/driver/sign/`, `/driver/offer/` (also written with `%2F`), an e-mail address, a phone-like run of 7 or more digits (spaces, dashes, dots, brackets, leading plus). Text longer than 1000 characters is removed without being searched.
- Stack frames keep file, function, module, package, line, column, `in_app` and native addresses; `vars` and source lines are not copied. `debug_meta.images` keeps what ties a bundle to its source map.
- Never changes its input, never throws. `null`, a text, a list, `{}` give `{}`. An event with a getter that throws gives the minimal event: `event_id`, `level`, `platform`, `release`, the type of the first exception.
- The comment at the top holds the coding rule for later phases (fixed `PD-` codes, never data in an error text) and the limits of the filter.

`tests/driver-crash-scrub.test.ts`: 78 tests, one group per line of the plan's behaviour block, plus a group "what the crash tool needs to make a report readable".

**Task 2 — the app**

- `src/crash/config.ts`: `SENTRY_DSN = ''` and `crashReportingState()`: `on` only for `https://key@host/number` with a host that ends in `.de.sentry.io`.
- `src/crash/init.ts`: `Sentry.init` once and only when the state is `on`, with `sendDefaultPii: false`, `maxBreadcrumbs: 0`, `enableAutoSessionTracking: false`, `enableCaptureFailedRequests: false`, `attachScreenshot: false`, `attachViewHierarchy: false`, `beforeSend: event => scrubEvent(event)`. No tracing, replay or profiling option is set. Every option of the plan exists in the installed 8.28.1; none had to be left out.
- `src/app/_layout.tsx`: first import is `@/crash/init`; the layout is exported through `Sentry.wrap`.
- `app.json`: `extra.testCrash: true`.
- `src/crash/test-crash.ts`: `causeCrash('js' | 'native')` does nothing unless `extra.testCrash` is true; sets the tag `test_crash`; writes one `console.log` and sends one request to `https://canary.invalid/driver/trip/CANARYTOKEN?...` (a host that cannot exist) whose text and path hold CANARY as name, street and phone-like digits; then throws from a timer an `Error` with the same markers, or calls `Sentry.nativeCrash()`.
- `src/app/diagnostics.tsx` (147 lines): app version, build number, contract, platform and system version, phone model (`expo-device` `modelName`), "Crash reporting: on / off", and, only when `extra.testCrash` is true, "Test crash (JS)" and "Test crash (native)", each behind a confirm dialog. The name the owner gave the phone (`deviceName`) is not read.
- `src/app/index.tsx`: a long press (0.8 s) on the version line opens the screen; the line has an accessibility label and hint.

**Task 3 — scripts**

- `check-crash-events.mjs`: `--file <json>` judges a saved list; without it, reads organisation and project from `SENTRY_ORG` / `SENTRY_PROJECT` or the Sentry plugin entry of `app.json`, the token only from `SENTRY_READ_TOKEN`, asks `https://de.sentry.io/api/0/projects/<org>/<project>/events/?full=true&statsPeriod=30d` (`--days` narrows it), follows pages, keeps events tagged `test_crash`, judges the newest of each of the four groups. Understands both the event the app sends and the form the API hands back. Output per group: `OK   ios/js event=… release=… model=…` or `FAIL … reason: …`. Exit 0 only when all four are clean.
- `check-crash-events.sh`: Russian prompts, `read -rs`, `export`, a trap that forgets the token.
- `check-release-config.mjs`: `--root <folder>` or the folder it lies in; `OK release config` or `FAIL release config` with one line per problem on stderr. Prints no value of a setting.
- `check_16k.py`: the research script, plus exit 1 with "no libraries given" when nothing was checked.

`tests/driver-app-scripts.test.ts`: 75 tests that start the scripts as separate programs on example files under `os.tmpdir()`.

## Verification: what was run and what it printed

**Task 1, red run** (pass-through stub): `Tests 61 failed | 17 passed (78)`, exit 1. The 17 that passed are "this stays" cases, which a pass-through satisfies. `gsd-tools check tdd-red-evidence`: `RED_EVIDENCE_OK` (see "Other differences" for how the record was built).

**Task 1 verify** (`npx vitest run tests/driver-crash-scrub.test.ts tests/driver-shared-contract.test.ts`): `Test Files 2 passed (2)`, `Tests 90 passed (90)`, exit 0.

**Task 2 verify 1**, run with the app's own npm scripts (the same commands), `EXPO_NO_TELEMETRY=1 CI=1`, once after Task 2 and again on the last commit:
```
typecheck=0
export:ios=0      iOS Bundled … node_modules/expo-router/entry.js (1668 modules)      entry-….hbc (4.9MB)
export:android=0  Android Bundled … node_modules/expo-router/entry.js (1662 modules)  entry-….hbc (4.8MB)
OK permissions
  Android permissions (2): android.permission.INTERNET, android.permission.VIBRATE
  Android permissions removed (3): android.permission.SYSTEM_ALERT_WINDOW, android.permission.READ_EXTERNAL_STORAGE, android.permission.WRITE_EXTERNAL_STORAGE
  Android app id: com.rideprestigo.driver
  iPhone background modes: none
  iPhone usage texts (1): NSLocalNetworkUsageDescription
  iPhone app id: com.rideprestigo.driver
```
No "Unable to resolve module" in either log. Both bundles contain the text `[removed]`, `CANARYTOKEN` and `Test crash (native)`: the filter and the test crash code are bundled. (The bundle grew from 3 MB to 4.9 MB: the crash package is now imported.)

**Task 2 verify 2** (four greps on `init.ts` / `test-crash.ts`, then `tests/driver-app-config.test.ts`): exit 0, `Tests 14 passed (14)`.

**Task 2 acceptance**: first import statement of `_layout.tsx` is `import '@/crash/init'`; `grep -rnE '\b(setUser|setContext|setExtras?|addBreadcrumb)\b' apps/driver/src` finds nothing.

**Task 3, red run** (scripts absent): `70 failed, 5 passed (75)`, exit 1. `RED_EVIDENCE_OK`.

**Task 3 verify 1** (four test files, `bash -n`, `python3 -I -m py_compile`): exit 0, `Test Files 4 passed (4)`, `Tests 190 passed (190)`. The `__pycache__` folder that `py_compile` leaves was removed; git ignores it and `git ls-files | grep -c __pycache__` is 0.

**Task 3 verify 2 and the last run on the final commit**, `bash scripts/qa/driver-app-site-check.sh compare ../Prestigo-wt-phase97/.planning/phases/103-store-accounts-app-foundation/103-BASELINE.md`, exit 0 (also 0 after the Task 1 red commit, after Task 1 green and after Task 2):
```
OK   type errors: 25
OK   compiled CSS unchanged
OK   type check sees shared/driver-api and nothing under apps/
OK   test run sees tests/driver-app-isolation.test.ts and nothing under apps/
```

**Task 3 acceptance, by hand**: `node apps/driver/scripts/check-release-config.mjs` (no `--root`) exits 1:
```
FAIL release config
  - Sentry address is not set (SENTRY_DSN in src/crash/config.ts is empty): crash reporting is off
  - Sentry plugin is not in app.json (plugins needs ["@sentry/react-native/expo", { organization, project }])
  - Expo project id is not set or is not a UUID (app.json, extra.eas.projectId)
  - Expo owner is not set (app.json, owner)
```

**Plan verification** (`npx vitest run driver-app driver-shared driver-crash`): `Test Files 6 passed (6)`, `Tests 245 passed (245)`.

**Full site suite** (`npx vitest run`, on the last commit): `Test Files 13 failed | 650 passed | 2 skipped (665)`, `Tests 46 failed | 23591 passed | 16 skipped | 138 todo (23791)`. The 13 failing files are the same 13 that `103-BASELINE.md` lists (compared with `diff`); 46 failed tests, as at the baseline.

**Lint**: `npx eslint --quiet` on the two new tests and `shared/crash-scrub.ts`: exit 0, no findings. The project's `verify` skill was followed before each of the three non-test commits (types, lint, related tests, hook rules); the pre-commit hook passed on all five commits.

**`crashReportingState`, by hand** (Node reading `config.ts` directly): empty → off, EU address → on, US address, address without a region, `http://`, a host that only starts like the EU one, a text → off.

## Deviations from Plan

### From CLAUDE.md

**1. Two commits carry the prefix `security(103-04)` and not `feat(103-04)`**
- The filter (`25a39fa7`) and the crash module (`e48a80b4`) are data-scrubbing work; CLAUDE.md asks for the `security:` prefix and for tests before the commit. The subject lines are the plan's.

### Auto-added (Rule 2: needed for the promise of FND-04 to hold)

**2. scrubEvent is an allow list, not a delete list**
- **Why:** the plan names the fields to delete and says "default is removal". Deleting named fields leaves every field nobody thought of. Building the answer from known fields makes removal the real default: custom contexts, unknown keys inside `device` / `os` / `app`, `threads`, `fingerprint`, `modules`, `mechanism.data`, frame source lines and any new top-level key are gone without a rule of their own.
- **Cost:** a later phase that wants one more field in a report has to add it to the list in `shared/crash-scrub.ts`.
- **Commit:** 25a39fa7

**3. A file, function, module or route name with a blank in it is removed whole**
- **Why:** the plan cleans these with the three patterns only. A name or a street planted there would pass, and the behaviour block asks that an event with a name in each field serialises without it. Real names of this kind have no blank.
- **Commit:** 25a39fa7

**4. init.ts turns off more than the plan lists**
- `beforeBreadcrumb: () => null`, the seven native breadcrumb switches of 8.28.1 (`enableNetworkBreadcrumbs`, `enableNetworkEventBreadcrumbs`, `enableAutoBreadcrumbTracking`, `enableActivityLifecycleBreadcrumbs`, `enableAppLifecycleBreadcrumbs`, `enableSystemEventBreadcrumbs`, `enableAppComponentBreadcrumbs`), `enableLogs: false`, `enableMemoryIntrospection: false`.
- **Why:** a native crash never passes `beforeSend` (T-103-13), and whether the iPhone side honours `maxBreadcrumbs: 0` is an assumption of the research (A5). These switches are read in the package source (`RNSentryStart.java` forwards them) and type-check against the installed version.
- **Commit:** e48a80b4

**5. check-release-config.mjs checks three things more**
- A plugin whose name holds `location`, `task-manager` or `background`; an Android permission with `LOCATION`, `FOREGROUND_SERVICE` or `BACKGROUND`; and any call of `setUser`, `setContext`, `setExtra(s)` or `addBreadcrumb` under `src/`.
- **Why:** D-04, and the plan's acceptance line "no call to setUser … exists under apps/driver/src" had no command that keeps it true after this plan.
- **Commit:** 93cadb68

**6. check-crash-events.mjs: where the token may go**
- A next page on another address stops the run; redirects are refused; an event tagged `test_crash` that names no known platform or kind fails the run; release and model are printed only when they look like a version or a model and do not hold the marker.
- A flag `--api-base` exists for the tests and accepts an address on this machine only (127.0.0.1, localhost). It lets the tests cover paging, the 401 / 403 message and "the token is not printed" against a stand-in server.
- **Commit:** 93cadb68

### Fixed while writing (Rule 1)

**7. In fields the phone fills in, digits inside a code are not taken for a phone number**
- **Issue:** the plan runs the same cleaning over contexts text. With the plain 7-digit rule the model `22101316UG` (model codes of this form exist on Android) became `[removed]UG` and the build `BP2A.250805.005` lost its digits. Plan 103-12 would then fail on such a phone with "no phone model" although nothing leaked.
- **Fix:** in `release`, `dist` and the kept context fields, a run of 7 or more digits is removed only when it stands on its own (not glued to a letter, digit, dot, dash or plus in front, not followed by a letter). A phone number written into such a field is still removed; two tests pin both sides.
- **Commit:** 25a39fa7

### Other differences, with reasons

- **Circular data does not get the minimal event.** Nothing in the filter recurses, so a cycle cannot stop it: such an event is filtered like any other and the answer can be serialised (tested). The minimal event is the answer to an event that cannot be read (a getter that throws). `null`, a text, a number, a list and `{}` give `{}`, which is the minimal event with nothing in it.
- **`event.message` stays only as a `PD-` code**, also when the event's exception is a TypeError. The plan's sentence can be read either way; this is the stricter reading.
- **`causeCrash` is async** and gives the failing request up to 1.5 s before it crashes, so that a trail, if one were kept, would hold the request.
- **Task 3 has two commits** (failing tests, then the scripts) where the plan names one. Its red run fails because the scripts do not exist: each test's assertion on exit status and output fails, but the failure says no more than "not written yet".
- **One test was changed in the green commit of Task 3.** "Leaves no cache folder" failed after the plan's own verify command, which runs `py_compile` and so creates that folder. It now compares the folder's listing before and after a run of the script.
- **RED evidence records.** The checker reads node-style summary lines (`# tests`, `# pass`, `# fail`), which vitest's TAP output does not print. They were appended to the real TAP output of the same run, from its own counts of `ok` and `not ok` lines. The records are in the session scratch folder, not in the repository.
- **`npx --no-install` and the app's npm scripts** were used instead of the plain `npx` of the plan's verify text (D-16).
- **The diagnostics screen has a "Back" button** (the header is hidden in this app), and a sentence under the rows that repeats the state of crash reporting.
- **Executor branch guard.** The protocol expects an `agent-*` branch inside a worktree. By the plan and the orchestrator's instruction this plan ran directly in the CODE TREE on `feat/103-driver-app`.
- **The cross-phase defect ledger (`.planning/WINDOWS.md`) was not written.** The one open item is in "Known Stubs" below and is enforced by `check-release-config.mjs`.

## Not verified

- **Nothing was sent to Sentry, and Sentry never started.** There is no account and no address. `Sentry.init` with these options has only been type-checked and bundled; it has not run on any device.
- **No phone and no simulator was used.** The diagnostics screen, the long press, the confirm dialogs and both test crashes are unseen. That a JavaScript error thrown from a timer closes a release build and is reported, and that `nativeCrash()` crashes it, is the package's documented behaviour, not something observed here.
- **Native crash reports are not proven clean.** The filter does not see them. Whether the iPhone side honours `maxBreadcrumbs: 0` (research assumption A5), and whether a native report carries a user id or an IP address, is decided by the markers on two real phones in plan 103-12 and by the owner's Sentry project settings (IP storage off).
- **Whether a filtered report is still readable in Sentry** (source map matching through `debug_meta`, grouping) is unseen. The fields are kept by reading the event format, not by sending one.
- **The Sentry API was not contacted and its documentation was not looked up.** No documentation tool was available in this session. The endpoint, `full=true`, `statsPeriod`, the `Link` header form and the shape of a stored event (`tags` as a list of key and value, breadcrumbs under `entries`, `user.ip_address`) come from the research and from memory. The script was tested against a stand-in server on this machine only. If the real answer has another shape, plan 103-12 will show it as "no test crash event found" or "no release", not as a false OK.
- **`crashReportingState()` has no automated test** (the site's tests may not import from `apps/`). It was tried by hand, and `check-release-config.mjs` applies the same rule to the same line and is tested.
- **`check_16k.py` was run on made-up libraries only**, not on a real build.
- **The website's `npm run build` was not run.** Type errors, compiled CSS, both file lists and the full test suite match the baseline.
- **Limits of the filter, stated in its header:** a name written as one word into a file or function name, or any name written into a field the phone fills in (the model, say), is not recognised. Nothing in the app writes there, and the release check fails on the calls that could.

## Notes for later plans

- **103-07** writes the real address into `apps/driver/src/crash/config.ts`. Keep the line in the form `export const SENTRY_DSN = '…'` on one line: `check-release-config.mjs` reads it as text. The Sentry plugin entry needs `organization` and `project`; `check-crash-events.mjs` reads the same entry.
- **103-12**: `bash apps/driver/scripts/check-crash-events.sh` (owner, asks for a token with `event:read` and `project:read`); the answer is the exit status and four lines. A native crash is sent on the next start of the app, so the app has to be opened once more before the script runs.
- **Before a store build**: `cd apps/driver && node scripts/check-release-config.mjs`. Today it exits 1 and names four missing things; that is the intended state.
- **16 KB**: `python3 -I apps/driver/scripts/check_16k.py <unzipped aab>/base/lib/arm64-v8a/*.so <unzipped aab>/base/lib/x86_64/*.so`.
- **Phase 107** turns the crash buttons off with `extra.testCrash: false`; the release check prints a note while it is on.
- **Every later phase**: an error the app throws is `new Error('PD-AREA-NUMBER')`, never a text with data; no user, context, extra value or trail entry is ever given to the crash tool. A new field in crash reports has to be added to the lists in `shared/crash-scrub.ts`.
- `python3 -m py_compile` leaves `apps/driver/scripts/__pycache__/`; git ignores it.

## Known Stubs

| File | Line | What | Resolved by |
|------|------|------|-------------|
| apps/driver/src/crash/config.ts | 5 | `SENTRY_DSN = ''`: crash reporting is off and the diagnostics screen says so | plan 103-07 (owner's Sentry project, EU region) |

Intentional and required by the plan: the address belongs to the owner's account. `check-release-config.mjs` refuses a store build while it is empty.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: outbound request | apps/driver/src/crash/test-crash.ts | One request to `https://canary.invalid/…` when a test crash button is confirmed. The `.invalid` ending is reserved and cannot resolve; the name lookup itself still leaves the phone. Test builds only (`extra.testCrash`). Named in the plan's action, not in its threat table. |
| threat_flag: outbound request with a token | apps/driver/scripts/check-crash-events.mjs | Sends the owner's read token as a header to `https://de.sentry.io` (T-103-14). The address can be changed only to this machine, and a next page elsewhere or a redirect stops the run. |

## Self-Check: PASSED

- CODE TREE: all 14 files of the plan exist and are in HEAD; commits `10781dac`, `25a39fa7`, `e48a80b4`, `4a38ed89`, `93cadb68` are in `git log`; `git status --short` is empty; `git rev-list --count bb12800f..HEAD` is 5.
- The verify commands of all three tasks, the compare script, the app's type check, both exports and the permission check were run again on the last commit and ended 0.
