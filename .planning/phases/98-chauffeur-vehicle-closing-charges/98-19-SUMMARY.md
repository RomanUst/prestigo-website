---
phase: 98-chauffeur-vehicle-closing-charges
plan: 19
subsystem: email
tags: [gap-closure, email, cron, gnet, privacy]
status: complete

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: 98-14 client reminders widened to confirmed and assigned bookings (D-23); isPartnerBooking in lib/booking-status.ts
provides:
  - 24 h cron and 2 h QStash reminder that never email a GNet partner passenger (CR-01 closed)
affects: [98-VERIFICATION gap 1 / truth 8]

requirements-completed: [STAT-05]

actuals:
  tokens: 2400
  tasks: 2
  commits: 2
plan_head_before: 758317465e67b8b58f1d8b4bb3f4064a6bdd52bc
plan_head_after: 87926bbaab7dc20515a628547867ac0ba7845295

tech-stack:
  added: []
  patterns:
    - "Client branch of the reminder Promise.all resolves to undefined for isPartnerBooking(booking); the driver branch is untouched"

key-files:
  created: []
  modified:
    - app/api/cron/reminder-24h/route.ts
    - app/api/cron/reminder-2h/route.ts
    - tests/cron-reminder-24h.test.ts
    - tests/cron-reminder-2h.test.ts

key-decisions:
  - "Guard lives only in the two routes; the 2 h job is still queued for partner bookings by lib/booking-status-service.ts (the route is the single place the client mail is decided, per plan)"
---

# Phase 98 Plan 19: Partner bookings get no client reminder Summary

Both client reminder jobs now skip the client branch (no email-log row, no client mail, no policy block) when `isPartnerBooking(booking)` is true, closing CR-01; driver reminders and every site-booking reminder behave as before.

## What was done

- **Task 1 (tracer), commit 72123fb3:** `app/api/cron/reminder-24h/route.ts` imports `isPartnerBooking` from `@/lib/booking-status`, computes `skipClientMail` per booking and resolves the client branch of the `Promise.all` to `undefined` when it is true. Query (`.in('status', ['confirmed','assigned'])`), driver branch, `processed`/`failed` counting and the purge step unchanged. Tests written first (3 failed RED), then green: gnet booking with accepted driver (no client send, no client log row, no policy block, driver reminder sent), mixed site + gnet run (only the site booking is reminded, with driver name and vehicle label), gnet booking without driver (nothing logged or sent, `processed: 1, failed: 0`).
- **Task 2, commit 87926bba:** same guard in `app/api/cron/reminder-2h/route.ts`; response body `{ ok: true }`, status gate, flag check and driver branch unchanged. Tests first (2 failed RED), then green: assigned gnet booking with accepted driver, confirmed gnet booking without driver, site booking in `assigned` still reminded with the vehicle line.

## Verification

- `npx vitest run tests/cron-reminder-24h.test.ts` -> 26 passed (3 new)
- `npx vitest run tests/cron-reminder-2h.test.ts tests/cron-reminder-24h.test.ts` -> 2 files, 52 passed
- `npx eslint --quiet` on both routes and both test files -> clean
- `npx tsc --noEmit | grep -cE "^app/api/cron/"` -> 0; `grep -cE "^(app|lib|components)/"` -> 0
- Acceptance greps: `isPartnerBooking(booking)` = 1 in each route; `from '@/lib/booking-status'` = 1 in 24h route.

## Deviations from Plan

None - plan executed exactly as written. The Prestigo `verify` skill was applied as its scoped parts (eslint, filtered tsc, the two touched test files); the full vitest suite was not run (orchestrator does that between waves).

## Known Stubs

None.

## Threat Flags

None. T-98-46 and T-98-47 mitigated by the guard and the partner test cases.

## Left open (deferred per plan)

Review findings IN-01, IN-02, IN-03, IN-05 (IN-05 needs migration 116), all human / deploy-day checks of 98-VERIFICATION.md `human_verification`, and robot checks FI-13..FI-16.

## Self-Check: PASSED

- Files modified exist; commits 72123fb3 and 87926bba found in `git log`.
