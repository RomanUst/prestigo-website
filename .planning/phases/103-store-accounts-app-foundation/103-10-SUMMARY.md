---
phase: 103-store-accounts-app-foundation
plan: 10
status: complete
completed: 2026-12-29
subsystem: driver-app-trials
tags: [spike, throwaway, push, webview, location, expo]
requirements: [FND-03]
requires: ["103-01 package approval (table B)"]
provides:
  - "Throwaway trial program ../prestigo-spikes/driver-spike (own git, no remote)"
  - "Pass marks for S1, S2, S3 with empty result lines"
  - "Owner session 6 text (two halves)"
affects: ["103-11 (runs the trials)", "105 (chat)", "106 (push)", "107.1 (position)"]
key-files:
  created:
    - .planning/phases/103-store-accounts-app-foundation/103-SPIKES.md
    - .planning/phases/103-store-accounts-app-foundation/103-OWNER-SPIKES.md
    - "TRIAL FOLDER: index.ts, App.tsx, src/**, scripts/spike-build.sh, app.json, eas.json, assets/icon.png, tsconfig.json"
  modified: []
decisions:
  - "The Firebase file reaches the Android build through .easignore (not a build-service file variable)"
  - "The chat identity is read from inside the cabinet page with its own cookie; nothing on the site is changed"
  - "The iPhone build carries no 'Always' purpose text, so the system cannot ask for 'Always'"
duration: "about 25 minutes"
actuals:
  tokens: 20500   # bytes/4 over the files written (trial source, script, config, two documents); lockfile and icon left out
  tasks: 3
  commits: 4      # measured in the docs tree at summary write: 2 of this plan + 2 of plan 103-01 made by another session meanwhile; the summary commit comes on top
plan_head_before: 1b088b37935a8cede09c61c3c9a89e6dbe4fe01b
plan_head_after: 4d300267fe9070262f302c52174065bc44abc32b
---

# Phase 103 Plan 10: throwaway trial program for push, chat and locked-screen position

One program, "Prestigo Trial" (`com.rideprestigo.driver.spike`, red icon), holds the three trials; pass marks were written before any answer; the owner's session text and his build script are ready. Nothing has been built and nothing has run on a phone.

## Done

**Task 1: the empty program and the pass marks**
- Reviewed the orchestrator's scaffold against the plan. Added the plain red icon (1024 px, generated with Node, no tool downloaded) and the Android adaptive icon in the same red. The two ignore files hold the same lines except `google-services.json`. The lockfile has the exact versions of table B (all 15 names compared).
- `103-SPIKES.md`: for S1, S2 (two ways) and S3 the question, steps, pass mark, who needs the answer, and empty result lines per phone (8 trial lines, 2 install lines, `firebase_project`). The top says that S3 decides Phase 107.1 and that moving the iPhone half there is a valid result.

**Task 2: push and the two chat ways**
- Start screen with the four Russian buttons named in the plan.
- Push: Android channel first, then permission, then the Expo push token with the project id from the app config; "Готово" and a share button; alert with sound also while the program is open.
- Chat through the cabinet: web view on the driver sign-in page, cookies and DOM storage kept. "Запомнить чат" calls the cabinet's help route from inside the page and keeps the answer in memory only.
- Chat directly: the widget's own address built from that answer; identity and conversation attributes posted when the widget reports that it is loaded.

**Task 3: position, build script, owner text**
- Location task at the top level of the entry file; start by tap with the "while using" permission only; journal with time, accuracy and front/back per fix; screen with start time, fixes, longest gap, gaps over 60 s, share and stop.
- `scripts/spike-build.sh` (`check`, `android`, `ios`), Russian messages, bash 3.2.
- `103-OWNER-SPIKES.md`: "Сессия 6" with "Первая половина: Android" and "Вторая половина: iPhone". All 38 text lines of plan 103-11 Tasks 1 and 2 are in it (compared by script), plus short hints.

## Checks that were run

| Check | Result |
|---|---|
| Task 1 `<verify>` | exit 0 |
| Task 2 `<verify>`: type check, bundle export iOS and Android | exit 0, 0, 0. Each export prints the note `Could not parse Expo config: android.googleServicesFile` because the Firebase file is not in the folder yet; the bundles are written |
| Task 3 `<verify>` 1: type check, `bash -n`, resolved native settings | exit 0 |
| Task 3 `<verify>` 2: the folder check in a temporary clone | exit 0 (refuses without the file, passes with it, refuses a stray file) |
| Task 3 `<verify>` 3: owner page and search of `origin/main` | exit 0 (search ran on the local copy of `origin/main`, `51dfcd23`; nothing was fetched) |
| Extra: native projects generated offline in a scratch copy | ok. Android manifest: `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, no `ACCESS_BACKGROUND_LOCATION`, default push channel `trial`, Google services plugin applied. iPhone: background modes `fetch`, `location`; push entitlement `production`; no "Always" text |
| Extra: build script with a stand-in for the build tool | all cases ok (missing file, wrong package, stray file, key file in the folder, file in history, archive without the file, archive with a key, packed archive, both platforms, temporary archive removed) |
| Extra: gap summary on made-up journal lines | ok |

The verify commands were run with `npx --no-install` in place of `npx`, so nothing could be downloaded.

## Commits

Trial folder (`../prestigo-spikes/driver-spike`, branch `main`, no remote):
- `1c6253a` chore(103-10): empty trial program with its own id and approved packages
- `1503198` feat(103-10): push trial and the two chat trials
- `0593ed4` feat(103-10): locked-screen position trial and the owner's build script
- `e8b43ea` fix(103-10): the folder check also stops on a key file that lies in the folder

Docs tree (`docs/v7-milestone`):
- `dc9a2c86` docs(103-10): pass marks for the three phone trials
- `c0ea6c88` docs(103-10): owner session 6 and how the trial program runs each trial
- this summary

Nothing was pushed. Two commits of plan 103-01 (`912b735b`, `4d300267`) were made in the docs tree by another session during this run; they are not part of this plan.

## Deviations from Plan

### Auto-fixed issues

**1. [Rule 1 - Bug] The folder check let a key file in the folder pass in silence**
- Found during: Task 3, testing the script.
- Issue: `.easignore` keeps a key file out of the upload, so the planned check ("the only file the upload adds") did not see it, although plan 103-11 wants no key file in the trial folder.
- Fix: `check` also stops when a key or `.env` file lies in the folder.
- Commit: `e8b43ea`.

**2. [Rule 2 - Missing] iPhone camera and microphone purpose texts**
- The web view's file picker offers "take a photo"; on iPhone a program without these texts is closed at that moment, which would spoil the photo step of S2. Trial program only.

**3. [Rule 2 - Missing] The iPhone build has no "Always" purpose text**
- The plan says not to ask for "Always". Without the text the system cannot show that question at all.

**4. [Rule 2 - Missing] Build script looks further than the plan asks**
- The upload archive is looked into for iPhone as well, and key files are also found by content (a service account key under another name). `init` is skipped when the project id is already in `app.json`. Before `device:create` the script asks whether the iPhone was added in an earlier run.

### Additions

- Keyboard switch on both chat screens ("Клавиатура: 1 / 2"): system layout, or the web view lifted above the keyboard, without reloading the page. One build then answers the keyboard point for both layouts.
- Direct chat: the conversation attributes are sent again after 5 and 30 seconds; if the widget's "loaded" report does not come, the identity is sent 3 seconds after the page loaded. The screen shows which of the two happened.
- Position summary: time to the first fix is reported apart; a fix taken more than 5 seconds before "Старт" (a cached one) is counted apart. Both rules are written into `103-SPIKES.md` before any run.
- "Старт" asks "Начать заново?" when a run with fixes exists, because it replaces the journal.
- Notifications plugin: default channel `trial`, iPhone mode `production`.
- Owner page: the plan's text plus "Подсказки" (sound on, keyboard switch, the "Назад" button, the "Начать заново" question, what to send when the script stops).
- `package.json`: entry is `index.ts`; the `start` script was removed (it named a development client that is not installed).
- The Task 2 commit showed "Эта проба ещё не готова" behind button 4; the Task 3 commit replaced it with the real screen.

## Not verified

- Nothing ran on a phone. No build was made.
- The real build tool (`eas-cli`) was never started: its questions, what `init` does to `app.json`, and the real shape of the `build:inspect` archive are seen for the first time in plan 103-11. The script handles both an unpacked and a packed archive.
- The chat widget's message names (`loaded`, `set-user`, `set-conversation-custom-attributes`) come from the plan and from Chatwoot's published code, not from a run against the live chat.
- Whether the cabinet's chat frame keeps its session inside a web view, which keyboard mode works, and whether the photo picker works: only a phone answers.
- iPhone push with the `production` entitlement in an ad hoc build: taken from the library's settings, not seen.
- Whether the location library starts on iPhone with "while using" only: the installed library's source checks the foreground permission and the `location` background mode only; a phone has to confirm it.
- Library documentation service (Context7) was not available. The APIs were read from the installed packages' own type files and native source.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: device-permission | TRIAL FOLDER `app.json` | iPhone camera and microphone purpose texts for the web view's photo picker; trial program only, not in the plan's threat model |

## Known Stubs

None.

## For plan 103-11

- Send the trial push with `channelId` "trial", `sound` "default", `priority` "high" (details in `103-SPIKES.md`).
- Record in the S2 lines the keyboard number that worked and the letter the direct chat showed ("способ A" or "способ B").
- The cross-phase defect ledger (`WINDOWS.md`) and STATE/ROADMAP were not touched, as instructed.

## Self-Check: PASSED

Files exist: `103-SPIKES.md`, `103-OWNER-SPIKES.md`, the trial folder's `scripts/spike-build.sh`, `index.ts`, `src/fixLog.ts`. Commits exist: `1c6253a`, `1503198`, `0593ed4`, `e8b43ea` (trial folder); `dc9a2c86`, `c0ea6c88` (docs tree). The trial folder has no remote and a clean working tree.
