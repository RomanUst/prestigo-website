---
phase: "103"
slug: "store-accounts-app-foundation"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-28"
---

# Phase 103 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Filled on 2026-12-28 from the "Validation Architecture" of 103-RESEARCH.md and from the 13 plans as they stand after the first plan check.

`nyquist_compliant` stays `false` on purpose: every task has an automated command, but none of the new test files exists yet and nothing has been run. `/gsd-validate-phase 103` sets the flag after execution.

Trees: CODE TREE = `../Prestigo-wt-driver-app` (plan 103-02 creates it), DOCS TREE = the planning checkout, TRIAL FOLDER = `../prestigo-spikes/driver-spike`. Commands run in the CODE TREE root unless marked.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest 4 (the site's runner). The app has no test runner of its own: its checks are TypeScript, the bundler and scripts |
| **Config file** | `vitest.config.ts` (plan 103-03 adds the exclusion of `apps/**`) |
| **Quick run command** | `npx vitest run driver-app driver-shared driver-crash` |
| **Full suite command** | `npx vitest run` and `npx tsc --noEmit` (error count compared with `tsc_errors` in 103-BASELINE.md) |
| **Lint** | `npx eslint --quiet <changed files>` |
| **App check** | in `apps/driver`: `npx tsc --noEmit`, `npx expo export --platform ios --output-dir dist/ios`, `npx expo export --platform android --output-dir dist/android` |
| **Site unchanged check** | `bash scripts/qa/driver-app-site-check.sh compare <103-BASELINE.md>` (type errors, compiled CSS, file lists of tsc and vitest) |
| **App check scripts** | in `apps/driver/scripts/`: `check-permissions.mjs`, `check-release-config.mjs`, `check-crash-events.mjs` (owner runs the `.sh`), `check_16k.py` |
| **Estimated runtime** | type check about 7 seconds, full suite about 90 seconds (project CLAUDE.md); quick command and app check not measured yet |

---

## Sampling Rate

- **After every task commit:** the quick run command; also the app check when the task touched `apps/` or `shared/`
- **After every plan wave:** the full suite command and the site unchanged check
- **Before `/gsd-verify-work`:** full suite green, `npm run build` as in the baseline, both phone installs and four judged crash reports recorded
- **Max feedback latency:** about 90 seconds for the test suite. The bundler runs (103-03 T1, 103-04 T2, 103-10 T2) and the full check before the merge (103-06 T1) take longer; there is no faster check that proves the same

---

## Per-Task Verification Map

"Record check" = the command reads the answer lines a person or a console gave; it proves that the answer is there, not that it is true. The truth of those lines is in the manual table below. The complete commands are in the `<verify>` blocks of the plans.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 103-01-01 | 01 | 1 | FND-01 | T-103-01 | register holds states, no personal data | record check | `grep` for the register keys and package rows (DOCS TREE) | ❌ made by the task | ⬜ pending |
| 103-01-02 | 01 | 1 | FND-01 | T-103-02, T-103-03 | no password or code asked for; Sentry in the EU | record check + manual | `grep` that nine register keys no longer read `unknown` (DOCS TREE) | ❌ made by 01-01 | ⬜ pending |
| 103-01-03 | 01 | 1 | FND-01 | T-103-SC | no install without a human yes | record check + manual | `grep -Eq '^packages_approved='` in 103-PACKAGES.md (DOCS TREE) | ❌ made by 01-01 | ⬜ pending |
| 103-02-01 | 02 | 2 | FND-03 | T-103-06 | right branch, nothing pushed | smoke | `node scripts/qa/site-css-fingerprint.mjs` and `grep` for the baseline lines | ❌ W0, made by the task | ⬜ pending |
| 103-02-02 | 02 | 2 | FND-02 | T-103-04, T-103-SC | exact approved versions, install scripts off | smoke | `node -e` version check of the lockfile, `npx expo install --check` | ❌ made by the task | ⬜ pending |
| 103-02-03 | 02 | 2 | FND-02 | T-103-05 | only table names read, no rows | record check | `grep -Eq '^decision='` in 103-STAGING.md (DOCS TREE) | ❌ made by the task | ⬜ pending |
| 103-10-01 | 10 | 2 | FND-03 | T-103-32, T-103-42 | own app id, no store profile, no remote, ignore files right | smoke | `node -e` check of `app.json` and `eas.json` (TRIAL FOLDER) | ❌ made by the task | ⬜ pending |
| 103-10-02 | 10 | 2 | FND-03 | T-103-33 | chat identity only in memory | smoke | `npx tsc --noEmit` and both `npx expo export` runs (TRIAL FOLDER) | ❌ made by the task | ⬜ pending |
| 103-10-03 | 10 | 2 | FND-03 | T-103-32, T-103-34, T-103-42 | no background permission on Android, no coordinates, Firebase file never in git | integration | `npx expo config --type introspect --json` assertions; `spike-build.sh check` in a temporary clone, with and without the file (TRIAL FOLDER) | ❌ made by the task | ⬜ pending |
| 103-03-01 | 03 | 3 | FND-02 | T-103-10 | app uses only `shared/` | end-to-end bundle | app check (typecheck, iOS and Android export) | ❌ made by the task | ⬜ pending |
| 103-03-02 | 03 | 3 | FND-03, FND-05 | T-103-07 to T-103-10 | site tools ignore the app; needed deploys never skipped; key files refused | integration | `npx vitest run tests/driver-app-isolation.test.ts tests/driver-app-secret-scan.test.ts`; site unchanged check | ❌ W0, written first in the task | ⬜ pending |
| 103-13-01 | 13 | 4 | FND-02, FND-03 | T-103-41 | no forbidden package, no site code in `shared/` | unit | `npx vitest run tests/driver-app-config.test.ts tests/driver-shared-contract.test.ts` | ❌ W0, made by the task | ⬜ pending |
| 103-13-02 | 13 | 4 | FND-02 | T-103-11 | no location, no background mode, allow list of permissions | integration | `node scripts/check-permissions.mjs` in `apps/driver`; site unchanged check | ❌ W0, made by the task | ⬜ pending |
| 103-04-01 | 04 | 5 | FND-04 | T-103-12 | names, phones, addresses and trip links removed | unit (red first) | `npx vitest run tests/driver-crash-scrub.test.ts tests/driver-shared-contract.test.ts` | ❌ W0, written first in the task | ⬜ pending |
| 103-04-02 | 04 | 5 | FND-04 | T-103-13, T-103-15 | no breadcrumbs, no user data given to the crash tool | smoke | app check, `check-permissions.mjs`, `npx vitest run tests/driver-app-config.test.ts` | ❌ made by the task | ⬜ pending |
| 103-04-03 | 04 | 5 | FND-04 | T-103-14 | token never on a command line; judging scripts fail on bad input | unit (red first) | `npx vitest run tests/driver-app-scripts.test.ts` (every release-config case against an example folder through `--root`) | ❌ W0, written first in the task | ⬜ pending |
| 103-05-01 | 05 | 6 | FND-02 | T-103-16, T-103-18 | owner scripts show and store no secret; no build from dirty code | unit | `npx vitest run tests/driver-app-config.test.ts`, `bash -n` on both scripts, `check-permissions.mjs` | ❌ made by the task | ⬜ pending |
| 103-05-02 | 05 | 6 | FND-05 | T-103-17 | list holds places and dates, no secrets | unit (red first) | `npx vitest run tests/driver-app-inventory.test.ts` | ❌ W0, written first in the task | ⬜ pending |
| 103-05-03 | 05 | 6 | FND-06 | T-103-19 | every package of the app is named in the data list | unit (red first) | `npx vitest run tests/driver-app-inventory.test.ts`; site unchanged check | ❌ made by 05-02 | ⬜ pending |
| 103-06-01 | 06 | 7 | FND-03 | T-103-20 | site measurably the same before the merge | integration | site unchanged check, `npx vitest run`, `gh pr view` | ❌ made by 02-01, 03-02 | ⬜ pending |
| 103-06-02 | 06 | 7 | FND-03 | T-103-21 | no merge without the owner's yes | record check + manual | `grep -Eq '^owner_merge_1='` in 103-MERGE-1.md (DOCS TREE) | ❌ made by 06-01 | ⬜ pending |
| 103-06-03 | 06 | 7 | FND-03 | T-103-20, T-103-22 | live pages answer 200, the app's files are not served | live smoke | `curl` status of `/`, `/book`, `/driver/login`, `/apps/driver/app.json` (404); production READY | ❌ made by 06-01 | ⬜ pending |
| 103-07-01 | 07 | 8 | FND-02, FND-04 | T-103-23, T-103-24 | only an EU crash address is accepted, no token in the diff | integration | `check-release-config.mjs`, `check-permissions.mjs`, quick run command, `git diff --name-only` holds only `apps/driver/` | ❌ made by 04-03, 13-02 | ⬜ pending |
| 103-07-02 | 07 | 8 | FND-03 | T-103-21 | second merge has its own yes | record check + manual | `grep` for `owner_merge_2` and `android_builds_allowed` in 103-MERGE-2.md (DOCS TREE) | ❌ made by the task | ⬜ pending |
| 103-07-03 | 07 | 8 | FND-03 | T-103-25 | skip command never weakened; an open proof is named | live smoke | `grep` in 103-MERGE-2.md: CANCELED with `fnd03_open=no`, or READY with a reason and `fnd03_open=yes` | ❌ made by 07-02 | ⬜ pending |
| 103-08-01 | 08 | 9 | FND-02 | T-103-26, T-103-SC | upload holds only `apps/` and `shared/`, no key or environment file | integration | `grep` for `archive_check=OK` and the commit; build clone clean and on main (DOCS TREE) | ❌ made by the task | ⬜ pending |
| 103-08-02 | 08 | 9 | FND-01, FND-02, FND-04 | T-103-27 | Apple password typed only by the owner | record check + manual | `grep` for `apple_ready`, `ios_installed`, `ios_test_crashes` (DOCS TREE) | ❌ made by 08-01 | ⬜ pending |
| 103-08-03 | 08 | 9 | FND-02 | T-103-28 | install confirmed by the build service, not only by word | record check | `grep` for build id, build number, symbols and end dates in 103-IOS.md (DOCS TREE) | ❌ made by 08-01 | ⬜ pending |
| 103-09-01 | 09 | 9 | FND-02 | T-103-29, T-103-31 | permissions and 16 KB pages read from the finished file | integration | `grep` for `archive_check=OK`, `page_size_check=OK`, `permissions_found`; the `.aab` exists (DOCS TREE) | ❌ made by the task | ⬜ pending |
| 103-09-02 | 09 | 9 | FND-01, FND-02, FND-04 | T-103-30 | first upload by the owner's hand | record check + manual | `grep` for `play_ready`, `play_production_open`, `android_installed`, `android_test_crashes` (DOCS TREE) | ❌ made by 09-01 | ⬜ pending |
| 103-09-03 | 09 | 9 | FND-02 | T-103-30, T-103-31 | Google's own page size verdict recorded | record check | `grep` for `play_page_size`, `upload_key_copy`, `android_build_number` (DOCS TREE) | ❌ made by 09-01 | ⬜ pending |
| 103-11-01 | 11 | 9 | FND-05 | T-103-35, T-103-37 | Firebase file in no git history; results judged by fixed pass marks | record check + manual | `grep` for four Android result lines; `git check-ignore` and `git log --all` for `google-services.json` (DOCS TREE) | ❌ made by 10-01 | ⬜ pending |
| 103-11-02 | 11 | 9 | FND-05 | T-103-37 | iPhone half only after a real company build | record check + manual | `grep` for four iPhone result lines (DOCS TREE) | ❌ made by 10-01 | ⬜ pending |
| 103-11-03 | 11 | 9 | FND-05 | T-103-32, T-103-36 | no trial code on main, trial folder gone | integration | `test ! -d` on the trial folder, `git grep` on `origin/main` (DOCS TREE) | ❌ made by 10-01 | ⬜ pending |
| 103-12-01 | 12 | 10 | FND-01, FND-05, FND-06 | T-103-40 | no invented date in the lists | unit | `npx vitest run tests/driver-app-inventory.test.ts tests/driver-app-config.test.ts tests/driver-app-isolation.test.ts` | ❌ made by 03-02, 05-02, 13-01 | ⬜ pending |
| 103-12-02 | 12 | 10 | FND-04, FND-05, FND-06 | T-103-38, T-103-39 | no planted marker in four real reports | end-to-end + manual | owner runs `check-crash-events.sh`; `grep` for `crash_proof`, `owner_lists_confirmed`, `owner_merge_3` (DOCS TREE) | ❌ made by 04-03 | ⬜ pending |
| 103-12-03 | 12 | 10 | FND-01, FND-03 to FND-06 | T-103-40 | each verdict points to evidence | live smoke | `git cat-file -e` for both lists on `origin/main`, `curl` of three pages, `grep` for six verdicts | ❌ made by 12-02 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

Requirement coverage by automated behaviour checks (not record checks): FND-02 (103-02-02, 103-03-01, 103-13, 103-07-01), FND-03 (103-03-02, 103-06, 103-07-03), FND-04 (103-04, 103-12-02), FND-05 (103-03-02, 103-05-02), FND-06 (103-05-03). FND-01 has none: the consoles are closed to the assistant by design (D-07, D-08), so it is confirmed only by the owner.

---

## Wave 0 Requirements

There is no separate Wave 0 plan. Each file below is written by the task that needs it, before or together with the code it checks. No task has a `MISSING` command.

- [ ] `scripts/qa/site-css-fingerprint.mjs`, `scripts/qa/driver-app-site-check.sh` and 103-BASELINE.md — state of the site before the app folder, FND-03 (plan 103-02, Task 1)
- [ ] `tests/driver-app-isolation.test.ts` — site tools and deploys ignore the app, FND-03 (plan 103-03, Task 2)
- [ ] `tests/driver-app-secret-scan.test.ts` — key files cannot be committed, FND-05 (plan 103-03, Task 2)
- [ ] `tests/driver-app-config.test.ts` — app ids, permissions, build profiles, forbidden packages, FND-02 (plan 103-13, Task 1; icon checks added by plan 103-05, Task 1)
- [ ] `tests/driver-shared-contract.test.ts` — shared contract and import rules, FND-03 (plan 103-13, Task 1)
- [ ] `apps/driver/scripts/check-permissions.mjs` — generated permissions, FND-02 (plan 103-13, Task 2)
- [ ] `tests/driver-crash-scrub.test.ts` — crash event filter, FND-04 (plan 103-04, Task 1)
- [ ] `tests/driver-app-scripts.test.ts` with `check-release-config.mjs`, `check-crash-events.mjs` and `check_16k.py`, FND-04 (plan 103-04, Task 3)
- [ ] `tests/driver-app-inventory.test.ts` — both lists, FND-05 and FND-06 (plan 103-05, Tasks 2 and 3)

Framework install: none for the site. The app's packages are installed by the orchestrator in plan 103-02, Task 2, after the owner's yes to the list (D-16).

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Which accounts exist; slow ones started; app name and id settled | FND-01 | consoles are the owner's; the assistant never signs in (D-08) | **Owner**, plan 103-01, Task 2 |
| Package list approved | FND-02 | legitimacy of packages needs a human yes (D-16) | **Owner**, plan 103-01, Task 3 |
| Yes to each merge into main | FND-03 | outward action (D-09) | **Owner**, plans 103-06 T2, 103-07 T2, 103-12 T2 |
| App Store Connect has nothing pending, EU trader status, membership date | FND-01 | only visible in Apple's console | **Owner**, plan 103-08, Task 2, part 1 |
| App installed from TestFlight, shows version and "Contract v1" | FND-02 | real iPhone | **Owner**, plan 103-08, Task 2, part 3; the orchestrator compares his photo with the build record (Task 3) |
| Play Console has nothing pending; Production offers "Create new release" | FND-01 | only visible in Google's console | **Owner**, plan 103-09, Task 2, parts 1 and 3 |
| App installed from Play internal testing, shows version and "Contract v1" | FND-02 | real Android phone | **Owner**, plan 103-09, Task 2, parts 2 and 4; the orchestrator compares his photo with the build record (Task 3) |
| Google's page size verdict for the uploaded bundle | FND-02 | only in the App bundle explorer | **Owner**, plan 103-09, Task 3 |
| Two test crashes on each phone | FND-04 | a crash has to happen on a real phone | **Owner**, plans 103-08 T2 and 103-09 T2 |
| Four crash reports are clean and show version and model | FND-04 | the read token is his secret (D-08) | **Owner** runs `check-crash-events.sh` and looks at one report, plan 103-12, Task 2; the script gives the verdict |
| Deployment of the app-only commit is cancelled | FND-03 | happens only in Vercel after a real merge | **Orchestrator** reads it from Vercel, plan 103-07, Task 3; repeated in plan 103-12, Task 3 when `fnd03_open=yes` |
| Push, office chat and locked-screen position in the throwaway trial program | no requirement of this phase; input for Phases 105, 106 and 107.1 | real phones, live office chat | **Owner**, plan 103-11, Task 1 (Android) and Task 2 (iPhone, after Apple is ready) |
| Both lists are right | FND-05, FND-06 | only he knows where he keeps things | **Owner**, plan 103-12, Task 2 |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies (37 tasks in 13 plans)
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references (there are none)
- [x] No watch-mode flags
- [ ] Feedback latency: quick run command measured once the tests exist; bundler runs are known to be slower
- [ ] All Wave 0 files exist and are green (`wave_0_complete: true`)
- [ ] `nyquist_compliant: true` set in frontmatter (by `/gsd-validate-phase 103`, after execution)

**Approval:** pending
