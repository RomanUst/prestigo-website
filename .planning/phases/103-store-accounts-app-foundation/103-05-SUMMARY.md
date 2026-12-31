---
phase: 103-store-accounts-app-foundation
plan: 05
status: complete
completed: 2026-12-29
subsystem: infra
tags: [inventory, icon, owner-scripts, privacy, eas, tdd]

requires:
  - phase: 103-04
    provides: check-release-config.mjs, check-crash-events.sh (shape of an owner script), crash filter facts for the data list
  - phase: 103-13
    provides: check-permissions.mjs, tests/driver-app-config.test.ts
provides:
  - apps/driver/assets: icon.png (1024x1024, no alpha) and adaptive-foreground.png, wired in app.json
  - scripts/render-driver-app-icons.mjs: renders both from the cabinet's art
  - apps/driver/scripts/setup-eas.sh: owner's one-time Expo sign-in, project link and Sentry upload token
  - apps/driver/scripts/first-build.sh: owner's build command with the checks before it
  - apps/driver/README.md
  - docs/driver-app/keys-inventory.md: K-01 to K-15 (FND-05), open cells for plan 103-12
  - docs/driver-app/data-inventory.md: P-01 to P-22, recipients, package table (FND-06)
  - tests/driver-app-inventory.test.ts: guard for both lists, tied to apps/driver/package.json
affects: [103-06, 103-07, 103-08, 103-09, 103-12, 104, 105, 106, 107]

actuals:
  tokens: 22590     # chars/4 over the added text of the 10 text files (90358 characters); the two PNG files are not counted
  tasks: 3
  commits: 5        # measured: git rev-list --count 93cadb68..HEAD in the CODE TREE
plan_head_before: 93cadb68314a4edb152b95547e917a50cf8a6702
plan_head_after: ffb2caa3a0d0825a6bd6f83d5b37199caeea407c

tech-stack:
  added: []   # nothing installed
  patterns:
    - "an owner script is tested in a throwaway repository with a stand-in npx first on the PATH: the stand-in writes down its arguments and downloads nothing"
    - "the lists are checked with the secret patterns read from .husky/pre-commit at run time, so the test holds no secret-shaped text"
    - "a list cell that is still open carries one of three fixed wordings (ещё не создан / не подтверждено / проверить) and names the plan that fills it"

key-files:
  created:
    - scripts/render-driver-app-icons.mjs
    - apps/driver/assets/icon.png
    - apps/driver/assets/adaptive-foreground.png
    - apps/driver/scripts/setup-eas.sh
    - apps/driver/scripts/first-build.sh
    - apps/driver/README.md
    - docs/driver-app/keys-inventory.md
    - docs/driver-app/data-inventory.md
    - tests/driver-app-inventory.test.ts
  modified:
    - apps/driver/app.json
    - tests/driver-app-config.test.ts
    - tests/driver-app-scripts.test.ts

key-decisions:
  - "first-build.sh runs its local checks (clean tree, packages, release config) before it contacts anything, then fetches origin/main itself and checks that HEAD is part of it"
  - "setup-eas.sh skips the project link when app.json already has a project id, and judges the link by app.json, not by the tool's exit status"
  - "When the build tool does not store the Sentry token, setup-eas.sh names the way through the website and ends with 'Почти готово', never with 'Готово'"
  - "The icon is the web cabinet's gold P on navy (scripts/driver-icons/icon.svg), rendered with the same Chrome and sharp method; no new logo"
  - "Every retention in the data list is written as open: no rule in the code removes any of this data after a time"

requirements-completed: []          # see "Requirements" below
requirements-advanced: [FND-02, FND-05, FND-06]

metrics:
  duration: 28 min
  tasks: 3
  files: 12
---

# Phase 103 Plan 05: App Icon, Owner Scripts, Key List and Data List — Summary

**The driver app has its icon (the cabinet's gold P on navy, 1024x1024 without alpha, plus an Android adaptive foreground), two Terminal scripts for the owner that hold and read no secret (`setup-eas.sh`, `first-build.sh`), a readme, and the two Russian lists: 15 keys and credentials with places and roles only, and 22 pieces of driver and passenger data with recipients and a package table that a test ties to `apps/driver/package.json`. No script was run against Expo, Apple, Google or Sentry, and the build tool was never started.**

## Commits

CODE TREE `Prestigo-wt-driver-app`, branch `feat/103-driver-app` (not pushed):

| Commit | Message | Files |
|--------|---------|-------|
| `1669015f` | feat(103-05): app icon and owner scripts for cloud builds | render script, two PNG files, app.json, two owner scripts, README.md, two test files |
| `aa745cff` | test(103-05): add failing tests for the list of keys and credentials | tests/driver-app-inventory.test.ts |
| `8cf241ca` | docs(103-05): inventory of keys, certificates and store credentials | docs/driver-app/keys-inventory.md |
| `f67e22a3` | test(103-05): add failing tests for the list of driver and passenger data | tests/driver-app-inventory.test.ts |
| `ffb2caa3` | docs(103-05): inventory of driver and passenger data | docs/driver-app/data-inventory.md |

`git rev-list --count origin/main..HEAD` = 13. `git status --short` is empty. The pre-commit hook passed on all five commits.

## What was built

**Task 1: icon, scripts, readme**

- `scripts/render-driver-app-icons.mjs` reads `scripts/driver-icons/icon.svg` (unchanged, as is `render-driver-icons.mjs`) and writes `apps/driver/assets/icon.png` (1024x1024, flattened on `#0F1D2C`, no alpha channel) and `adaptive-foreground.png` (1024x1024, the P alone on a transparent ground at 0.6 scale). Before drawing it asks Chrome whether the Fraunces font loaded and stops when it did not; after writing it checks size and alpha of each file.
- `apps/driver/app.json`: `icon: ./assets/icon.png`, `android.adaptiveIcon` with `foregroundImage` and `backgroundColor #0F1D2C`. The keys were checked against the installed `@expo/config-types`.
- Both pictures were looked at. The glyph of the foreground lies between 402 and 631 across and 382 and 650 down; Android's safe circle (66 of 108) runs from 199 to 825, so a round mask does not cut it.
- `apps/driver/scripts/setup-eas.sh` (Russian messages, `set -euo pipefail`, every call through one function `npx --yes "$EAS_CLI"` with `EAS_CLI="eas-cli@28.5.0"`): 1. `whoami`, otherwise `login`; 2. when `app.json` has no project id: asks the short name of the Expo organisation (letters, digits, dash, underscore; anything else is refused before the tool is called), tells the owner to answer Yes, runs `init --account NAME` and checks that the project id appeared; 3. explains where the Sentry token is created and runs `env:set production --name SENTRY_AUTH_TOKEN --visibility secret --type string --scope project` without a value option; 4. prints the project id and `Готово`. The script has no variable that holds a secret and no hidden read of its own.
- `apps/driver/scripts/first-build.sh <android|ios>` refuses, in this order and each time with a Russian sentence and the last line `Сборка не запущена.`: a missing or unknown platform; uncommitted or untracked files; packages that are not installed; a failed `check-release-config.mjs`; an origin that cannot be reached; a HEAD that is not part of `origin/main` (it fetches the branch itself); a failed `check-permissions.mjs`; nobody signed in to Expo. Then `build --platform android --profile production`, or `build --platform ios --profile production --auto-submit`. A failed build is passed on with its status and is not reported as done. No `--what-to-test`.
- `apps/driver/README.md` (English, 74 lines): what the folder is, how it relates to the site, the commands, how a build is made, what never to do, and that a change goes together with `docs/driver-app/data-inventory.md`.
- `tests/driver-app-config.test.ts` (+4 tests, 18 in all): PNG header bytes (1024x1024 both, colour type 2 for the icon, 6 for the foreground), the paths of `app.json` exist, no icon key points outside `./assets/`.
- `tests/driver-app-scripts.test.ts` (+30 tests, 105 in all): see deviation 1.

**Task 2: `docs/driver-app/keys-inventory.md`**

Title "Ключи, сертификаты и доступы приложения", an opening of three sentences, the table K-01 to K-15 with seven columns, and the sections "Где лежат офлайн-копии", "Что будет, если потерять или пропустить срок" (K-01, K-04, K-05, K-08, K-09, from Pitfall 13) and "Напоминания". No date was invented: a key that does not exist reads "ещё не создан, появится в плане 103-08" (or 103-09, 103-11, фазе 106), an account fact nobody confirmed reads "не подтверждено, запишем в плане …", a term nobody has seen reads "проверить …, запишем в плане 103-12". The one date in the file is 2027-02-01 (16 KB pages, from the research).

**Task 3: `docs/driver-app/data-inventory.md`**

Title "Данные водителей и пассажиров в приложении"; "Что приложение делает сегодня"; the table P-01 to P-22 with ten columns; "Что входит в отчёт о сбое"; the table of 13 recipients; the table "Пакеты приложения" with one row for each of the 14 dependencies; "Правила". Only P-07 and P-08 are marked "фаза 103"; the other 20 rows read "запланировано, фаза 105" (P-06: 106; P-09: 105, and 107.1 for the locked phone).

Written from the source files, not from memory:
- offers show the first name only (`OFFER_SELECT` has `client_first_name`); closed rides show no passenger data (`RIDE_DETAIL_SELECT`); the profile is name, phone, e-mail, car and plate (`PROFILE_SELECT`);
- a position is sent every 30 seconds, only in the steps `en_route` and `on_location`, with four keys and nothing about the driver; the server stores only whether it was delivered (`lib/gnet-position-rules.ts`, `lib/gnet-position.ts`);
- stop mark positions are kept with no automatic purge and nulled by a client erasure request (migration 115, read in addition to the plan's list);
- on partner trips GNet gets the driver's name, phone and the car with its plate together with the status (`lib/gnet-push.ts`, `lib/fleet.ts`, read in addition to the plan's list);
- the help chat gets the driver's name, an identifier `driver:<id>` and the trip reference, no e-mail and no phone (`lib/driver-help-contract.ts`);
- a navigation link carries only the destination (`lib/driver-nav-url.ts`); the name sign text comes from the office, the partner or the client's name (`lib/name-sign.ts`).

`tests/driver-app-inventory.test.ts` (322 lines, 30 tests): 8 tests that the private-data checks find what they are meant to find, 9 for the key list, 13 for the data list.

## For the owner: retentions written as "срок не задан"

No rule in the code removes any of this data after a time, so every row carries "срок не задан, решить до фазы 107". The owner has to choose a term for:

| Rows | What | Note |
|------|------|------|
| P-01 to P-04 | driver's e-mail, name, phone, car and plate | on our server |
| P-05 | sign-in token | on the phone it ends at sign-out or when the office disables the driver; the server side is open |
| P-06 | push address of the phone | |
| P-07, P-08 | phone model, system, app version; crash reports | nothing is kept by us; the term at Sentry, Apple and Google is open (Sentry's is set by its plan and can be read in its settings) |
| P-09 | position while the trip screen is open | nothing is kept by us; the term at the partner (GNet) is open |
| P-10 | position at stop marks | the database keeps it with no automatic removal; it is nulled only by a client's erasure request |
| P-11, P-12, P-14, P-15 | step times, trip notes, pay and cash amounts, account deletion request | |
| P-13 | help chat messages and attachments | on the chat server |
| P-16 to P-22 | passenger name, phone, addresses, flight number, notes, name sign text, passengers and luggage | on the server, and the copy on the phone for use without a connection |

## Verification: what was run and what it printed

**Task 1 verify** (`npx vitest run tests/driver-app-config.test.ts && bash -n …setup-eas.sh && bash -n …first-build.sh && (cd apps/driver && EXPO_NO_TELEMETRY=1 node scripts/check-permissions.mjs)`): exit 0. `Tests 18 passed (18)`; both scripts pass `bash -n`, also under `/bin/bash` 3.2.57; the last part printed `OK permissions` with the same two Android permissions, three removed ones, no iPhone background mode and both app ids as before.

**Task 1 acceptance**
- `sips -g hasAlpha apps/driver/assets/icon.png`: `hasAlpha: no` (the foreground: `yes`; both 1024x1024).
- `first-build.sh` run in the CODE TREE under `/bin/bash` 3.2, with a stand-in `npx` first on the PATH that only counts calls. With uncommitted files: exit 1, "В папке есть несохранённые изменения или посторонние файлы", the file list, "Сборка не запущена."; after the commit: exit 1, `FAIL release config` with the four known lines (Sentry address, Sentry plugin, Expo project id, Expo owner), "Настройки приложения не готовы к сборке (строки выше). Пришлите их ассистенту.", "Сборка не запущена.". The stand-in was called 0 times in both runs: nothing was fetched and the build tool was not reached.
- `setup-eas.sh`: the one `env:set` line has no value option (a test asserts it); the script prints the project id from `app.json` and no other variable.

**Task 2, red run**: `Tests 9 failed | 8 passed (17)`, every failure "docs/driver-app/keys-inventory.md does not exist"; the 8 that passed are the self-checks of the test file. **Task 2 verify** (`npx vitest run tests/driver-app-inventory.test.ts`): `Tests 17 passed (17)`. One run in between failed on the opening sentence (the word stood with a capital letter); the sentence was reworded. **Acceptance**: 15 rows with 7 filled cells each (counted with awk); with the row K-07 removed the run gave `1 failed | 16 passed` ("has every row from K-01 to K-15 exactly once"); the row was put back and the file compared equal to its copy.

**Task 3, red run**: `Tests 13 failed | 17 passed (30)`. **Task 3 verify 1** (`npx vitest run tests/driver-app-inventory.test.ts tests/driver-app-config.test.ts tests/driver-app-scripts.test.ts`): exit 0, `Test Files 3 passed (3)`, `Tests 153 passed (153)`. **Acceptance**: with a dependency `expo-haptics` written into `apps/driver/package.json` the run failed with "package without a row in the data list: expo-haptics"; the file was restored with `git checkout -- apps/driver/package.json`.

**Task 3 verify 2 and the baseline**, `bash scripts/qa/driver-app-site-check.sh compare ../Prestigo-wt-phase97/.planning/phases/103-store-accounts-app-foundation/103-BASELINE.md`, exit 0, run before the Task 1 commit and again before the last commit (the CSS fingerprint alone also before the Task 2 commit):
```
OK   type errors: 25
OK   compiled CSS unchanged
OK   type check sees shared/driver-api and nothing under apps/
OK   test run sees tests/driver-app-isolation.test.ts and nothing under apps/
```

**On the last commit**, in `apps/driver` with `EXPO_NO_TELEMETRY=1 CI=1`:
```
OK permissions                         (exit 0)
typecheck=0
export:ios=0      iOS Bundled … node_modules/expo-router/entry.js (1668 modules)
export:android=0  Android Bundled … node_modules/expo-router/entry.js (1662 modules)
```
No "Unable to resolve module" in either log.

**Driver tests** (`npx vitest run driver-app driver-shared driver-crash`, on the last commit): `Test Files 7 passed (7)`, `Tests 309 passed (309)`.

**Full site suite** (`npx vitest run`, on the last commit): `Test Files 13 failed | 651 passed | 2 skipped (666)`, `Tests 47 failed | 23654 passed | 16 skipped | 138 todo (23855)`. The 13 failing files are the 13 that `103-BASELINE.md` lists (compared with `diff`); none is a driver file. 47 tests failed against 46 at the baseline; which one differs was not looked into (plan 103-03 saw 44, plan 103-04 saw 46, in the same 13 files).

**Lint and types**: `npx eslint --quiet` on the three test files and the render script: exit 0, no findings. No type error in a changed file; the count stays 25. The project's `verify` skill was followed before the Task 1 commit (types, lint, related tests, hook rules); the other four commits are tests and documents.

**That the new script tests can fail**: with the "uncommitted files" refusal and the "part of origin/main" check switched off in `first-build.sh`, three tests failed (`a file that is not committed`, `a changed file that is not committed`, `a commit that is not on the main branch of origin`); the script was restored from its copy and compared equal.

## Deviations from Plan

### Auto-added (Rule 2: the plan's threat model asks for it in substance)

**1. Tests that run both owner scripts against a stand-in `npx`**
- **Why:** the scripts may not be run for real in this plan, so `bash -n` would have been the only evidence that T-103-18 (no build from dirty or unmerged code) and T-103-16 (no token value on a command line) hold.
- **What:** 30 tests appended to `tests/driver-app-scripts.test.ts` (a file the plan does not list). Each builds a throwaway repository with its own origin under `os.tmpdir()`, copies the two scripts and the real `check-release-config.mjs` into it, and puts a stand-in `npx` first on the PATH that writes down its arguments. Covered: every refusal of `first-build.sh` with an empty call list, the exact `build` call for each platform, a failed build; for `setup-eas.sh` the first run, the second run, four bad organisation names, a link that did not happen, a token the tool did not store; and what is written in the scripts (one tool version, one place that starts it, no value option, no `--what-to-test`, no `env:create`, no hidden read, no `set -x`).
- **Commit:** 1669015f

**2. `first-build.sh` refuses two more cases and fetches `origin/main` itself**
- Packages that are not installed (`node_modules/expo` missing): otherwise the permission check fails with an English tool error. The script installs nothing; the build clone is prepared by the orchestrator (plans 103-08, 103-09).
- An origin that cannot be reached: "part of origin/main" is judged against a branch fetched in the same run, not against whatever the clone remembers.
- **Commit:** 1669015f

**3. `setup-eas.sh` checks the organisation name and the result of the link**
- A name with a blank, a leading dash or any other sign is refused before the tool is called (it would otherwise be read as an option or as two arguments).
- After `init` the script reads `app.json`; without a project id it stops and does not say `Готово`.
- On a later run the link step is skipped when `app.json` already has a project id. The plan relies on the tool answering "already linked"; its exit status in that case is not known here.
- **Commit:** 1669015f

**4. The render script stops when the font is missing and checks what it wrote**
- Without Fraunces, Chrome draws the P in Georgia and reports nothing; the icon would silently differ from the cabinet's. The script also stops when the art file no longer has its navy rectangle.
- **Commit:** 1669015f

**5. More private-data checks than the hook's patterns**
- The lists are also searched for a UUID, a long run that mixes letters and digits, ten capitals and digits (the shape of an Apple key or team id) and a named key file. Nine digits in groups (a D-U-N-S number) fall under the phone rule. Eight tests pin that each check finds its example.
- **Commit:** aa745cff

### Other differences, with reasons

- **Five commits, not three.** Tasks 2 and 3 are `tdd="true"`: each has a commit with the failing tests and a commit with the list, as in plan 103-04.
- **When the tool does not store the Sentry token**, the script prints the way through the website, ends with "Почти готово: сделано всё, кроме токена Sentry …" and exit 0. The plan says only "print the way through the website"; the owner's page of plan 103-06 asks him to send the word `Готово`, which would then be wrong.
- **Order of the refusals in `first-build.sh`**: clean tree, packages and release config come before the fetch, so that the cheapest refusals need no network.
- **The data list has three more sections** than the plan names ("Что приложение делает сегодня", "Что входит в отчёт о сбое", "Правила"), and the key list one more ("Где лежат офлайн-копии", for the behaviour line about offline copies).
- **The recipient table has 13 rows**: the plan's "Google Maps and Waze" and "Apple and Google as test distribution" are two rows each, so that a data row can name one of them.
- **P-07 names Sentry, Apple TestFlight and Google Play only.** From Phase 104 the app version will also go to our server (API-07); the row says so in words and has to be changed then.
- **The RED evidence checker (`check tdd-red-evidence`) was not run**: the plan is of type `execute`. The red runs are quoted above.
- **Executor branch guard.** The protocol expects an `agent-*` branch inside a worktree. By the plan and the orchestrator's instruction this plan ran directly in the CODE TREE on `feat/103-driver-app`.
- **STATE.md, ROADMAP.md and REQUIREMENTS.md were not touched**, by the orchestrator's instruction. The cross-phase defect ledger (`.planning/WINDOWS.md`) was not written.

## Not verified

- **No script was run against Expo, Apple, Google or Sentry, and `eas-cli` was never started or downloaded.** The sub-commands and options (`whoami`, `login`, `init --account`, `env:set … --visibility secret --type string --scope project`, `build --platform … --profile production`, `--auto-submit`) are the ones the plan states as confirmed for 28.5.0; no documentation was looked up in this session and nothing was tried.
- **Three things the scripts rely on and nobody has seen:** that `whoami` ends with a non-zero status when nobody is signed in; that `env:set` without a value asks for it with a hidden prompt; that `init --account` writes `extra.eas.projectId` into this `app.json`. If the first is wrong, `setup-eas.sh` skips the sign-in and `first-build.sh` reaches the build without one (the tool would then ask itself). The first real run is the owner's, in plan 103-06.
- **The stand-in `npx` is what the tests prove against.** They show which commands the scripts start and when they refuse, not how the real tool answers.
- **The icon was not seen on a phone or in a store.** Apple's and Google's acceptance of it is proven only by the first uploads (plans 103-08, 103-09). The round mask was only drawn over the foreground here. There is no monochrome ("themed") Android icon and no dark or tinted iPhone variant.
- **The render contacted Google Fonts** for the Fraunces glyph, as the existing cabinet script does: one outside request, no project data in it. No image generator was used.
- **Store category names** in the data list are from memory of the two forms, not read in the consoles (research assumption A9). They are confirmed in Phase 107.
- **Where the recipients are**: Vercel (Dublin) and Supabase (Ireland) are taken from the project's notes and were not looked up again; for Resend and GNet the place is written as "проверить в фазе 107".
- **What GNet receives with a status** was read in the code (`loadPushDetails`: chauffeur id, name, phone, vehicle), not seen on the wire.
- **Rows marked as planned describe intentions** (requirements APP, PUSH, API and today's web cabinet), not code of the app. In particular "a copy on the phone for use without a connection" (APP-09) and how the sign-in token is kept are not designed yet.
- **The key list holds no confirmed fact about any account.** `103-ACCOUNTS.md` still reads unknown throughout. "Не истекает, пока его не отозвали" for the two Apple keys follows Pitfall 13 (token keys do not expire); "около года" for the distribution certificate is research assumption A7.
- **The website's `npm run build` was not run.** Type errors, compiled CSS, both file lists and the failing test files match the baseline.
- **Full suite:** one failed test more than at the baseline (47 against 46), in the same 13 files; not looked into.

## Requirements

- **FND-06** (data list): the list exists, is complete for what the app of this phase handles (P-07, P-08) and marks the rest as planned. Plan 103-12 confirms it against the build.
- **FND-05** (key list): the list exists; places, dates and "who" are filled by plan 103-12, after the keys exist and the owner has answered.
- **FND-02** (signed test builds): advanced only: icon and the two scripts. The builds are plans 103-08 and 103-09.

None is marked complete by this plan.

## Notes for later plans

- **103-06**: the owner's line is `bash ~/Desktop/Prestigo-wt-driver-app/apps/driver/scripts/setup-eas.sh`. It changes `apps/driver/app.json` (project id and owner) and leaves the change uncommitted, as plan 103-07 expects. Its last line is `Готово`, or "Почти готово …" when the token has to be added on the website; in the second case the token is NOT stored yet.
- **103-07**: after the Sentry plugin and the address are in, `first-build.sh` gets past the release check. `tests/driver-app-config.test.ts` now also pins the icon paths.
- **103-08, 103-09**: `first-build.sh` needs `npm ci --ignore-scripts` done in `apps/driver` of the clone, a clean tree and a reachable origin; it fetches `origin/main` itself. It asks nothing of its own, so the Android run can be driven by `expect`. Exit status: 0 done, 1 refused, 2 wrong platform, otherwise the build tool's own status.
- **103-12**: open cells of the key list are found with `grep -n 'ещё не создан\|не подтверждено\|проверить' docs/driver-app/keys-inventory.md`. A filled cell may hold a date (the test takes dates out before it looks for long numbers) but no key id, no file name of a key, no e-mail, no phone number. The offline place is written "одним словом, без пути к файлу".
- **Phase 104 and later**: a new dependency in `apps/driver/package.json` needs a row in "Пакеты приложения" in the same commit (second cell exactly `да` or `нет`, last cell `нет` or the P- rows). A new recipient needs a row in "Кому передаются данные" and must be named, with exactly that name, in a data row. The cell "кому передаются" is a comma list of recipient names or `никому`: no other words in it.
- To render the icon again: `node scripts/render-driver-app-icons.mjs` in the repository root (needs Chrome and a connection for the font).

## Known Stubs

None added by this plan. Open by design, each named in the file and filled by plan 103-12: the cells of `docs/driver-app/keys-inventory.md` that read "ещё не создан", "не подтверждено" or "проверить". The empty `SENTRY_DSN` of plan 103-04 is unchanged (plan 103-07).

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: outbound request | scripts/render-driver-app-icons.mjs | Loads the Fraunces font from Google Fonts while rendering (developer machine only, same as the existing cabinet icon script). Not in the plan's threat table. |
| threat_flag: package download | apps/driver/scripts/setup-eas.sh, first-build.sh | `npx --yes` downloads `eas-cli` at the one pinned version on the owner's machine (T-103-SC, in the plan). A test fails when a second version or a second place that starts it appears in either script. |

## Self-Check: PASSED

- CODE TREE: all 12 files of the plan are in HEAD; commits `1669015f`, `aa745cff`, `8cf241ca`, `f67e22a3`, `ffb2caa3` are in `git log`; `git status --short` is empty; `git rev-list --count 93cadb68..HEAD` is 5.
- Artifacts: `K-01` in the key list, `P-01` in the data list, `eas-cli@28.5.0` in setup-eas.sh, `check-release-config` in first-build.sh, `assets/icon.png` in app.json, the inventory test has 322 lines.
- The verify commands of all three tasks, the compare script, the app's type check, both exports, the permission check and the driver tests were run on the last commit and ended 0.
