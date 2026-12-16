---
status: testing
phase: 95-reliable-intake-partner-mapping
source: [95-VERIFICATION.md]
started: 2026-12-14T23:21:17Z
updated: 2026-12-16T16:40:00Z
---

## Current Test

number: 4
name: New admin pages in a browser
expected: |
  /admin/gnet/partners and /admin/gnet/vehicle-types render in both themes and their actions work; list, detail and dispatch board show the new GNet fields without clipping (375 px and 1280 px).
awaiting: an admin session in the browser

## Tests

### 1. Farm In answers inside 3 seconds after the deploy
expected: Right after the production deploy, `bash scripts/gnet-farmin-latency-check.sh` (owner-run, in the Terminal panel) exits 0 and all four calls return 200 in under 3 seconds. This is the only evidence for Success Criterion 2 and RECV-02.
result: pass
notes: PR #180 merged 2026-12-15 (358308dd), production deploy succeeded. Owner-run 2026-12-16 with the adapter credentials - GET 0.16 s, POST probes 0.34 / 0.18 / 0.37 s, all HTTP 200, exit 0. That run was on a warm function (earlier attempts with a wrong pair had already called it). The first call after the idle period, answered 401 by the auth check, took 1.27 s; three unauthenticated calls before it took 0.31 / 0.16 / 0.14 s. The cold start of the full authenticated path was not measured; the FI-1 grade of the robot run (test 2) covers it.

### 2. GNet Integration Robot run
expected: FI-1, FI-2, FI-3, FI-6, FI-26, FI-27 and FI-30 pass. A first NEW from a new account sends exactly one "New GNet partner account" email to MANAGER_EMAIL.
result: [pending]

### 3. Backfill re-run after the deploy
expected: After the six idempotent backfill statements of migration 104 section 5 are re-run, `select count(*) from gnet_bookings where partner_id is null` returns 0.
result: pass
notes: Checked on production after the deploy - 25 gnet_bookings, 0 without partner_id, 0 without pickup_tz, price_calc_state or requested_vehicle_type; 3 partners. No GNet booking arrived between the migration and the deploy, so the six statements had nothing to change and were not re-run.

### 4. New admin pages in a browser
expected: /admin/gnet/partners and /admin/gnet/vehicle-types render in both themes and their add, edit, mark-reviewed and remove actions work; the bookings list, a GNet booking detail and the dispatch board show the requested type, the Substitution flag, the New partner chip and the price marker without clipping (375 px and 1280 px).
result: [pending]

### 5. Owner disposition of review findings CR-01, WR-01 and WR-02
expected: Each of the three has a recorded disposition in 95-REVIEW-DISPOSITION.md (fixed or accepted with a reason) before the branch is merged to main.
result: pass
notes: CR-01 and WR-02 fixed (2ee3a1a6). WR-01 fixed for pending bookings; the remainder (a confirmed booking keeps its old amount with no marker during a re-price) is recorded for Phase 99. Re-verified 2026-12-15 (95-VERIFICATION.md).

### 6. GNet reaction to a 503 (WR-04)
expected: When our infrastructure fails the webhook answers 503. GNet retries the request, or at least records no final refusal, and the Integration Robot does not penalise it. Confirm from the robot log or GNet support; otherwise re-decide against the former 200 refusal.
result: [pending]

### 7. Two simultaneous NEWs with one transaction id
expected: After the deploy, the same NEW (test transaction id) sent twice at the same moment returns the same reservationId in both replies and leaves one booking; a CANCEL for it then finds that booking.
result: [pending]

## Summary

total: 7
passed: 3
issues: 0
pending: 4
skipped: 0
blocked: 0

## Gaps
