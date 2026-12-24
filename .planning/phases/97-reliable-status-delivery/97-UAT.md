---
status: complete
phase: 97-reliable-status-delivery
source: [97-VERIFICATION.md]
started: 2026-12-18T23:10:00Z
updated: 2026-12-18T23:10:00Z
---

## Current Test

[testing complete]

## Tests

### 1. GNet Integration Robot pass after the production deploy
expected: FI-9 (full lifecycle, Close trip pressed inside the step window), FI-10, FI-11, FI-12, FI-18 (one step-skip scenario and one decline scenario) and FI-24 all Pass; back-filled codes in a burst are accepted; CLOSE arrives only after Close trip; CONFIRMED carries totalAmount plus the EUR fee line; REJECT carries the decline phrase in providerNote.
result: skipped
reason: Deferred by the owner on 2026-12-18 when closing the phase. The Phase 97 code is not deployed yet (branch docs/97-context, not pushed); the check can only run on the deployed build.

### 2. CANCEL probe
expected: Cancelling an assigned gnettest trip from the admin is either accepted by GNet, or refused with a 4xx other than 401/408/429, and the booking then shows the red "GNet refused the cancel" line with no automatic retry.
result: skipped
reason: Deferred by the owner on 2026-12-18 when closing the phase. Needs the deployed build and the real GNet.

### 3. Browser check of the admin screens
expected: On the deployed build the GNet exchange block (failure line, Next attempt, Send again), the Decline reservation dialog, the Close trip dialog, the red markers in the bookings list and on the dispatch board, and the partner-price save note appear under the conditions of 97-CONTEXT D-09/D-12/D-15/D-17.
result: skipped
reason: Deferred by the owner on 2026-12-18 when closing the phase. Needs the deployed build.

### 4. Post-deploy database steps and the first live push
expected: Deploy only a commit that contains plan 97-14. The backfill re-run and the drift query (97-03-LIVE-APPLY.md checklist a, b) return zero drift. The first real push ends 'delivered' within seconds, no row stays 'sending', and the function log has no "stale record ignored" or "claim without lease_until" line. A forced failed push shows "Next attempt at", retries about 60 s apart, stops after the sixth failure and sends the operator email once.
result: skipped
reason: Deferred by the owner on 2026-12-18 when closing the phase. Needs the deployed build; this is the first end-to-end run of the lease token through the real client.

### 5. Sign-in alert
expected: One provoked GNet sign-in refusal sends one "GNet sign-in refused" email to MANAGER_EMAIL, at most one per hour; a Core login outage (5xx or timeout) sends none.
result: skipped
reason: Deferred by the owner on 2026-12-18 when closing the phase. Needs live Resend, MANAGER_EMAIL and the GNet login.

## Summary

total: 5
passed: 0
issues: 0
pending: 0
skipped: 5
blocked: 0

## Gaps

## Deferred

Owner decision, 2026-12-18: the phase is closed with tests 1 to 5 carried forward to deploy day. None can be run before
the Phase 97 code is deployed; automated verification is 6/6 and migrations 111 and 112 are live and smoke-proven.

- Order on deploy day: test 4 first (database steps and the first live push), then 3 (browser), then 1 (robot), 2 and 5.
- A failure in any of them is a defect of this phase: fix it in a follow-up plan (SQL changes go to migration 113 or
  later; 111 and 112 are live and are not edited).
- Phase 102 (certification run) repeats the robot pass and depends on tests 1 and 2.
