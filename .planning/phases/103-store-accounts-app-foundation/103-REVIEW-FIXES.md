# Phase 103: fixes for the code review of `feat/103-driver-app`

Plan 103-06, Task 1, step 3 ("fix accepted findings"). Date: 2026-12-29.

Code tree: `Prestigo-wt-driver-app`, branch `feat/103-driver-app`. Before the fixes the branch tip was `ffb2caa3`, after them it is `36c5a447` (7 new commits, 20 ahead of `origin/main`). Nothing was pushed.

Every fix was written test first: the new tests were run and seen to fail, then the code was changed.

## What was fixed

| Id | Commit | Files |
|----|--------|-------|
| M1 | `b7bcf2e9` | `vercel.json`, `tests/driver-app-isolation.test.ts` |
| M2 | `57914387` | `.husky/pre-commit`, `tests/driver-app-secret-scan.test.ts` |
| M3 | `f4a0497f` | `shared/crash-scrub.ts`, `tests/driver-crash-scrub.test.ts`, `docs/driver-app/data-inventory.md` |
| M4 + L3 | `0e8689be` | `apps/driver/scripts/check-release-config.mjs`, `tests/driver-app-scripts.test.ts` |
| L1 | `bf099752` | `apps/driver/scripts/check-crash-events.mjs`, `apps/driver/scripts/check-crash-events.sh`, `tests/driver-app-scripts.test.ts` |
| L2 | `d66efba8` | `apps/driver/scripts/first-build.sh`, `apps/driver/README.md`, `tests/driver-app-scripts.test.ts` |
| L4 | `36c5a447` (code tree), this commit (baseline line) | `scripts/qa/driver-app-site-check.sh`, `tests/driver-app-isolation.test.ts`, `103-BASELINE.md` |

### M1: the Vercel ignored-build step

`ignoreCommand` no longer falls back to `HEAD^`. An empty `VERCEL_GIT_PREVIOUS_SHA` now always builds. The command is 187 characters (limit 256).

Tests: the "skip" case now passes the parent commit. New cases: an empty variable builds with an app-only tip, an empty variable builds with a site commit under an app-only tip, a site commit and an app-only commit in one push build, two app-only commits in one push are skipped. All earlier cases stay (site only, both, unknown commit, redeploy, empty commit, a folder that only starts with `apps`), in `bash` and in `sh`.

### M2: the pre-commit gate and file names git prints in quotes

Both name gates (`.env` and key files) now read the staged names with `git -c core.quotePath=false diff --cached --name-only -z` and `tr '\0' '\n'`.

Two things go beyond the wording of the finding. Both were failing tests first:

1. `-z` was added next to `core.quotePath=false`. Without it a name with a double quote or a backslash (`x".p12`) is still printed in quotes and still passes.
2. The two content scans had the same fault. They read the file name from the `+++` line of the diff. For a quoted name the file name stayed empty, and a hit with an empty name was dropped. A Sentry token in `apps/driver/Заметки.md`, staged alone, passed the hook. The scans now use `core.quotePath=false` and read the name with or without the quote.

Tests: `Сертификаты.p12`, `Schlüssel.jks`, a name with a blank, two names git always quotes, three `.env` names, a secret in a file with a quoted name, and an ordinary file with a Russian name that still passes. `sh scripts/qa/secret_gate_probe.sh` stays at 23 lines, exit 0.

### M3: text that survived the crash filter

(a) The text of a `TypeError`, `RangeError` or `ReferenceError` is no longer kept as it comes. It stays only when the whole text is one of a few known engine wordings, and then a fixed wording is sent. The name the engine put into the text is never copied:

- `Cannot read property 'pickup' of undefined` becomes `Cannot read property '[removed]' of undefined` (the `properties ... (reading 'x')` form too, also for `null`)
- `x is not a function` becomes `[removed] is not a function` (also `is not a constructor`, `is not iterable`, `is not defined`); `undefined is not a function` and `null is not an object` stay
- `Property 'x' doesn't exist` becomes `Property '[removed]' doesn't exist`
- kept whole: `Maximum call stack size exceeded`, `Invalid array length`, `Invalid string length`, `Invalid time value`, `Network request failed`

Any other text of these three types becomes `[removed]`. Type and stack stay. An app code (`PD-...`) stays for every type, as before.

(b) The link rule also covers `/driver/response` (everything after it is removed) and the value of any `token=`, also in the `%3D` form and with a prefix such as `access_token=`. Both apply to file names and to the release, version and model fields.

(c) `transaction` is kept only when it is exactly one of the app's own screens: `/`, `index`, `/index`, `diagnostics`, `/diagnostics`. Anything else is left out of the event.

All five inputs of the finding are tests. The rule that a phone model code such as `22101316UG` stays whole is kept, with its test.

Decisions the reviewer may want to look at:

- Two earlier expectations changed. `Cannot read property 'pickup' of undefined` and `x is not a function` used to pass unchanged; now the name is replaced. I chose this because the name can be data when code reads a property by a key that came over the network (`trips[token]` on a missing object gives `Cannot read property '<token>' of undefined`). The cost is small: the stack still names the place. If the name is wanted back for names that look like code, it is one pattern in `ENGINE_TEXTS`.
- The earlier tests of the search rules (link, e-mail, phone) ran through the text of a `TypeError`. That text is no longer kept, so those tests now run through the file name of a stack frame, which is kept.
- The phone rule was not widened to slashes. `bad +420/777/123/456` is removed because of (a), not because the number is recognised. In a file name, slashes with digits between them are ordinary paths.
- A later phase that adds a screen has to add its route to `SCREENS` in `shared/crash-scrub.ts`, written with the name of a part in brackets (`trip/[token]`), never with a value. The file says so at the top.

`docs/driver-app/data-inventory.md` (the paragraph on what a crash report holds) now says the same.

### M4 and L3: the release check

`check-release-config.mjs` now also:

- reads `src/crash/init.ts` as text, with comments taken out, and wants `sendDefaultPii: false`, `maxBreadcrumbs: 0`, `attachScreenshot: false`, `attachViewHierarchy: false`, each once, and `beforeSend` as `scrubEvent` or `event => scrubEvent(event)` with `scrubEvent` imported from a `crash-scrub` file. Each failure is named `Crash setting <name> ...`;
- forbids `setTag`, `setTags`, `addAttachment`, `captureMessage`, `captureFeedback` next to the earlier calls. Only `src/crash/test-crash.ts` may call `setTag`. Every call of a file is named, not only the first;
- matches the address line only at the start of a line, after comments are taken out;
- fails on a direct dependency (`dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies`) whose name holds `location`, `task-manager`, `notifications`, `maps`, `updates` or `background` (L3).

A folder without `src/crash/init.ts` or without `package.json` fails. The plugin word list of the script was left as it was (three words); only the new package rule uses the six words.

Every case runs on example folders through `--root`. The examples and the example clone of `first-build.sh` now hold a matching `src/crash/init.ts` and `package.json`.

### L1: the crash report check

`check-crash-events.mjs`:

- takes `--release <value>` for both platforms, or `--release-ios` and `--release-android`. The newest event of a group has to be of exactly that release, else the group fails with `another release (wanted ...)`. Two options per platform were needed because the build service counts iPhone and Android builds apart, so the two releases differ;
- fails when any event that was read holds the marker `CANARY`, tagged or not. It prints the count and at most five ids, never the content;
- without `--release` it still runs and prints a note that an old report can pass.

`check-crash-events.sh` reads the two app ids and the version from `app.json`. `eas.json` has `appVersionSource: remote`, so the build numbers are not in any file: the wrapper asks the owner for the build number for iPhone and for Android (shown in the app on the Diagnostics screen, line Build number), accepts digits only, and passes both releases on. If a release is given on the command line it does not ask.

Tests run on saved lists and on the local stand-in for the API only.

Two things to know:

- The marker rule is literal: an old report of an earlier build that was not clean fails the check for as long as it is inside the period. The way out is `--days N`. The failure prints that hint.
- Plan 103-12 (line 117) tells the owner to run the wrapper. The owner text there does not yet mention the two build number questions. I did not edit the plan.

### L2: `first-build.sh`

Before `main` is fetched, `git remote get-url origin` has to be the website's repository on GitHub. The address is compared whole and without regard to case: `https://github.com/RomanUst/prestigo-website`, `git@github.com:RomanUst/prestigo-website`, `ssh://git@github.com/RomanUst/prestigo-website`, each with or without `.git`. Anything else stops with a Russian sentence. The address is not printed, since it can hold a password.

The pattern is stricter than `github.com[:/]RomanUst/prestigo-website` from the finding: that one would also fit a local folder or another host whose path holds these words. Both are tests.

The example clone in the tests now names the real address as its origin, and a stand-in for `ssh` answers for it from a folder on this machine. Before the fix, "another repository on GitHub" went on to the build in this setup; now it stops.

### L4: the site check

`record` writes one more line, `tsc_error_list_sha256`: sha256 of the sorted list of "file code" pairs, one for each type error, without line numbers. `compare` checks it when the baseline has the line and prints one more OK or FAIL line; without the line it compares the number only and says so. A new mode `list-hash` reads type check output on stdin, so the rule has tests that need no type check run.

`103-BASELINE.md` got the one line `tsc_error_list_sha256=518ba69a...c52dbf` and a note at its end. The value was computed on the branch, not on `main`, as told. What I checked myself: the 25 errors are in 20 files under `tests/`, and none of these files is changed by the branch (`git diff --name-only origin/main...HEAD`). I did not run a type check on `main`.

## Results of the checks (run after the last commit)

| Check | Result |
|-------|--------|
| `npx vitest run driver-app driver-shared driver-crash` | 7 files, 478 tests, all passed |
| The four other test files that read the hook (`chatwoot-config`, `whatsapp-channel`, `blog-live-prices`, `chatwoot-webhook-script`) | 548 tests, all passed |
| `npx eslint --quiet` on `shared/crash-scrub.ts` and the four changed test files | exit 0, no output |
| `sh scripts/qa/secret_gate_probe.sh` | 23 lines (17 BLOCKED, 6 ALLOWED), exit 0 |
| `bash scripts/qa/driver-app-site-check.sh compare .../103-BASELINE.md` | 5 OK lines, exit 0 (type errors 25, list unchanged, CSS unchanged, file lists) |
| the same with a wrong fingerprint in a copy of the baseline | `FAIL type error list changed`, exit 1 |
| `cd apps/driver && npm run typecheck` | exit 0 |
| `node scripts/check-permissions.mjs` | OK permissions, exit 0 |
| `npm run export:ios`, `npm run export:android` | both exported, exit 0 |
| `node scripts/check-release-config.mjs` (real app folder) | exit 1 with four lines: Sentry address, Sentry plugin, Expo project id, Expo owner. No crash setting line, no package line |

## Not done or not verified

- The full test suite of the site was not run, only the files above.
- M1 was run with the real command string in `bash` and `sh` on throwaway repositories. It was not run on Vercel.
- L1 was never run against the real Sentry API, and the wrapper was not run by the owner.
- L2: no test fetches from GitHub. The https forms are tested up to the fetch, which the tests keep closed.
- No build was started.

## Found while fixing, not fixed

- `.husky/pre-commit`: both content scans skip an added line whose own text starts with `+` (the rule is `/^\+[^+]/`). I checked it in a throwaway repository: a file whose only line is `+` followed by a Sentry token passes the hook. This rule was there before the review and is not among the accepted findings, so I left it. It needs a decision.

## Deferred

| Item | Owner |
|------|-------|
| L5: check Play Console vitals and the native `user.id` on real builds, then correct `docs/driver-app/data-inventory.md` | plans 103-07 and 103-12 |
| A tab after `"type":` is not matched by the service account pattern in `.husky/pre-commit` (the pattern came with plan 103-03) | no plan named in my brief |
| The note on a 7-digit build number | no plan named in my brief |
