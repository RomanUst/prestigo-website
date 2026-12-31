---
phase: 103-store-accounts-app-foundation
plan: 02
status: complete
completed: 2026-12-29
requirements: [FND-02, FND-03]
---

# 103-02 Summary: code tree, website baseline, package install, staging decision

Run inline by the orchestrator.

## Done
- CODE TREE `../Prestigo-wt-driver-app`, branch `feat/103-driver-app`, cut from `origin/main` at `53b4e4cf`. Site packages installed with `npm ci`.
- `scripts/qa/site-css-fingerprint.mjs` and `scripts/qa/driver-app-site-check.sh` written (uncommitted in the CODE TREE until plan 103-03 Task 2, per D-11). The fingerprint is stable across runs; `compare` ends 1 with "no app folder, nothing proven" at this point, as required.
- `103-BASELINE.md`: 25 type errors, CSS sha256 `3790bc57…` (101807 bytes), trial build ok, Node v24.14.1.
- `apps/driver/package.json` written by hand; `npm install --ignore-scripts` gave exactly the approved versions (16 direct packages); `expo install --check` reports "Dependencies are up to date"; the site's `package.json` and lockfile are unchanged; no location, notifications, task manager, web view, maps or updates package.
- `103-STAGING.md`: `decision=branch` (the recorded migration history creates bookings, drivers and driver_assignments).

## Findings for later plans
- **The test suite on `main` is not green at the baseline:** 13 test files (46 tests) fail before any app file exists; the list is in `103-BASELINE.md`. Plan 103-06 compares against `vitest_failed_files=13`, it does not require exit 0.
- The trial `npm run build` rewrites and creates zh-hant content files through `scripts/zh-hant-sync.mjs`; restore them after every local build (`git checkout -- content messages next-env.d.ts` and `git clean -fdq -- content/blog/zh-hant content/pages/zh-hant`).
- `packages_approved=yes` rests on the owner's go-ahead "Приступай к выполнению плана" given in reply to the package question; the wording is recorded in `103-PACKAGES.md`.

## Not done / not verified
- Owner answers A1–A6 and blocks Б, В of plan 103-01 are still open (plan 103-01 has no summary yet). The proposed app name and id are used as defaults in code; the id becomes permanent only at the first store upload (plans 103-08/09).
