---
status: testing
phase: 95-reliable-intake-partner-mapping
source: [95-VERIFICATION.md]
started: 2026-12-14T23:21:17Z
updated: 2026-12-15T20:30:00Z
---

## Current Test

number: 1
name: Farm In answers inside 3 seconds after the deploy
expected: |
  Right after the production deploy, `bash scripts/gnet-farmin-latency-check.sh` exits 0 and all four calls return 200 in under 3 seconds.
awaiting: user response

## Tests

### 1. Farm In answers inside 3 seconds after the deploy
expected: Right after the production deploy, `bash scripts/gnet-farmin-latency-check.sh` (owner-run, in the Terminal panel) exits 0 and all four calls return 200 in under 3 seconds. This is the only evidence for Success Criterion 2 and RECV-02.
result: [pending]

### 2. GNet Integration Robot run
expected: FI-1, FI-2, FI-3, FI-6, FI-26, FI-27 and FI-30 pass. A first NEW from a new account sends exactly one "New GNet partner account" email to MANAGER_EMAIL.
result: [pending]

### 3. Backfill re-run after the deploy
expected: After the six idempotent backfill statements of migration 104 section 5 are re-run, `select count(*) from gnet_bookings where partner_id is null` returns 0.
result: [pending]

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
passed: 1
issues: 0
pending: 6
skipped: 0
blocked: 0

## Gaps
