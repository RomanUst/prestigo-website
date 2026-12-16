---
status: complete
phase: 95-reliable-intake-partner-mapping
source: [95-VERIFICATION.md]
started: 2026-12-14T23:21:17Z
updated: 2026-12-16T17:30:00Z
---

## Current Test

[testing complete]

## Tests

### 1. Farm In answers inside 3 seconds after the deploy
expected: Right after the production deploy, `bash scripts/gnet-farmin-latency-check.sh` (owner-run, in the Terminal panel) exits 0 and all four calls return 200 in under 3 seconds. This is the only evidence for Success Criterion 2 and RECV-02.
result: pass
notes: PR #180 merged 2026-12-15 (358308dd), production deploy succeeded. Owner-run 2026-12-16 with the adapter credentials - GET 0.16 s, POST probes 0.34 / 0.18 / 0.37 s, all HTTP 200, exit 0. That run was on a warm function (earlier attempts with a wrong pair had already called it). The first call after the idle period, answered 401 by the auth check, took 1.27 s; three unauthenticated calls before it took 0.31 / 0.16 / 0.14 s. The cold start of the full authenticated path was not measured; the FI-1 grade of the robot run (test 2) covers it.

### 2. GNet Integration Robot run
expected: FI-1, FI-2, FI-3, FI-6, FI-26, FI-27 and FI-30 pass. A first NEW from a new account sends exactly one "New GNet partner account" email to MANAGER_EMAIL.
result: pass
notes: Farm-in run "Full lifecycle" on production 2026-12-16 16:28 UTC ended Completed, all eight robot steps green (confirm, assign vehicle, assign driver, en route, on location, passenger on board, passenger dropped off, close out), final price 76.00 EUR, "Run complete - the full ride lifecycle was received". Our side - one booking PRG-20261216-702269, partner gnettest, SUV mapped to business_van (substitution), pickup_tz America/Los_Angeles from coordinates with the local time kept, price calculated in the background before the confirm, last_push_error null. Covers FI-1, FI-2, FI-3 and FI-6 in practice. The robot cases "Past pickup (should be rejected)" (FI-26) and "Unsupported vehicle type (should be rejected)" (FI-27) were run right after; the owner reports both green, and the database shows no booking created by either (26 gnet_bookings, the only new one is the lifecycle run). Not covered - lost NEW acknowledgement (FI-30): the robot's Farm In list has no such case (cases offered: Full lifecycle, Cancel after confirm, Pickup update after confirm, Past pickup, Unsupported vehicle type); it stays covered by the unit tests and the migration smoke only. The new-partner email was not exercised (gnettest is a known account).

### 3. Backfill re-run after the deploy
expected: After the six idempotent backfill statements of migration 104 section 5 are re-run, `select count(*) from gnet_bookings where partner_id is null` returns 0.
result: pass
notes: Checked on production after the deploy - 25 gnet_bookings, 0 without partner_id, 0 without pickup_tz, price_calc_state or requested_vehicle_type; 3 partners. No GNet booking arrived between the migration and the deploy, so the six statements had nothing to change and were not re-run.

### 4. New admin pages in a browser
expected: /admin/gnet/partners and /admin/gnet/vehicle-types render in both themes and their add, edit, mark-reviewed and remove actions work; the bookings list, a GNet booking detail and the dispatch board show the requested type, the Substitution flag, the New partner chip and the price marker without clipping (375 px and 1280 px).
result: pass
notes: Covered parts pass; the uncovered parts are deferred by the owner on 2026-12-16 (see Deferred). During the robot run the dispatch board was also checked - the GNet booking card shows the GNet and Substitution chips with no clipping and moves through every column. Checked on production 2026-12-16 in the owner's Chrome session. Passed - both GNet pages render in light and dark; on vehicle types a test mapping ZZZ_UAT95_TEST was added, changed to Exact and removed (remove dialog shows the consequence text, Keep mapping first); the partner edit form opens with the account number locked; the bookings list shows the GNet chip, "Requested: <type>" and the Substitution flag at 1280 px with no clipping; the booking detail shows Requested, Dispatched, Substitution and Partner; no console errors. Not covered - the New partner chip, mark-reviewed and the "Price not calculated" marker (production has no partner to review and no unpriced GNet booking); the dispatch board (no bookings today); 375 px (Chrome would not go below 666 px; at 666 px the card layout has no horizontal overflow). These need the robot run (test 2) to create fresh bookings, then a second look.

### 5. Owner disposition of review findings CR-01, WR-01 and WR-02
expected: Each of the three has a recorded disposition in 95-REVIEW-DISPOSITION.md (fixed or accepted with a reason) before the branch is merged to main.
result: pass
notes: CR-01 and WR-02 fixed (2ee3a1a6). WR-01 fixed for pending bookings; the remainder (a confirmed booking keeps its old amount with no marker during a re-price) is recorded for Phase 99. Re-verified 2026-12-15 (95-VERIFICATION.md).

### 6. GNet reaction to a 503 (WR-04)
expected: When our infrastructure fails the webhook answers 503. GNet retries the request, or at least records no final refusal, and the Integration Robot does not penalise it. Confirm from the robot log or GNet support; otherwise re-decide against the former 200 refusal.
result: skipped
reason: Deferred by the owner on 2026-12-16 when closing the phase. No 503 occurred in the robot runs; the question goes to GNet support before certification (Phase 102).

### 7. Two simultaneous NEWs with one transaction id
expected: After the deploy, the same NEW (test transaction id) sent twice at the same moment returns the same reservationId in both replies and leaves one booking; a CANCEL for it then finds that booking.
result: skipped
reason: Deferred by the owner on 2026-12-16 when closing the phase. Needs the webhook credentials, which only the owner holds; the script is ready. Covered meanwhile by the unit tests, the single-session live smokes and the UNIQUE on transaction_id.

## Summary

total: 7
passed: 5
issues: 0
pending: 0
skipped: 2
blocked: 0

## Deferred

Owner decision 2026-12-16: the phase is closed with these items carried forward, none blocks the goal.

- Cold start of the full authenticated path was not timed on its own (the warm run and the robot's lifecycle run both passed).
- New partner chip, mark-reviewed and the new-partner email: need a NEW from an unseen account; the robot uses the known account gnettest.
- "Price not calculated" marker and the 375 px layout were not seen in a browser.
- FI-30 (lost NEW acknowledgement) is not in the robot's Farm In case list; tests and smokes only.
- GNet's reaction to a 503 (WR-04): ask GNet support before certification.
- Two simultaneous NEWs on production (test 7).

## Gaps
