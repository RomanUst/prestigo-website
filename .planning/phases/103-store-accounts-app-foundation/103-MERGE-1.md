# Phase 103 — merge 1 (app folder into main)

pull_request=211
branch=feat/103-driver-app
branch_head=a7c3e472
compared_with_main=53b4e4cf
date=2026-12-29
owner_merge_1=yes  # 2026-12-29, the owner: "Да, вливаем"

## Checks (baseline value next to each)

| Check | Baseline (main, before the app) | Branch |
|---|---|---|
| type errors | 25 | 25, same files and error codes |
| compiled CSS sha256 | 3790bc57… (101807 bytes) | identical |
| type check file list | — | sees shared/driver-api, nothing under apps/ |
| test file list | — | sees tests/driver-app-isolation.test.ts, nothing under apps/ |
| site build (npm run build) | ok | ok |
| full test run, failing files | 13 | the same 13 (diff of the two lists is empty) |
| full test run, totals | 644 passed files, 23346 passed tests | 651 passed files, 23826 passed tests |
| driver test files | — | 7 files, all pass |
| app type check, iOS export, Android export | — | exit 0 each |
| permission check | — | OK: INTERNET, VIBRATE; no iPhone background mode |
| secret gate probe | 23 expectations | exit 0, same 23 |

Site files changed outside configuration: none. Under app/ only `app/globals.css` (one line).

## Review

Independent review of the whole diff: no critical or high finding; verdict "safe to merge as is".
Fixed before the pull request (details in 103-REVIEW-FIXES.md): M1 Vercel skip command builds when the previous commit is unknown; M2 key-file and .env name gates and both content scans handle non-ASCII and quoted file names; M3 crash filter drops free error text, token links and unknown routes; M4 release check asserts the crash settings and forbidden calls; L1 crash-event check is tied to a release and fails on any marker; L2 first-build checks the GitHub origin; L3 forbidden package names in the release check; L4 type error list fingerprint. Found during the fixes and fixed by the orchestrator (`a7c3e472`): the content scan skipped added lines that start with "+".
Deferred: L5 (Play Console vitals and native user.id, plans 103-07 / 103-12); a tab after `"type":` in the service-account pattern; a 7-digit build number being masked by the filter.

## Not verified before the merge

- Vercel's real behaviour of the skip command and of `.vercelignore` (seen only after the merge and after the first app-only commit, plan 103-07).
- Anything on EAS, Apple, Google, Sentry or a phone.
- The 13 test files failing on main are not looked into; they predate the app.

## After the merge (2026-12-29)

merge_commit=51dfcd23cdc8aa4711f0dbf37439242f8a424420
production_deployment=dpl_ARFAn4NVUEnzGz4tsSEtZqX7PqhN
production_state=READY
live_checks=ok

- The deployment of the merge commit was built (not cancelled) and serves rideprestigo.com: the home page HTML references this deployment id.
- 200: /, /ru, /book, /driver/login, /routes/prague-vienna, /admin/login, /sitemap.xml. 404: /apps/driver/app.json and /shared/driver-api/index.ts (the app's files are not served).
- Farm-in without credentials 401, position route 400 `Invalid payload`: as before.
- Runtime errors in the last hour: no new kind. The only group is `Invalid locale "apple-touch-icon.png"` on `/[locale]`, first seen 2026-11-14, last on the previous deployment: it predates this merge (a phone asks for /apple-touch-icon.png, the site has no such file and the request falls into the locale route).
- Still unproven: that an app-only commit is skipped by Vercel (plan 103-07).
