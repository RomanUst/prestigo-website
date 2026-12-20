---
status: complete
phase: 98-chauffeur-vehicle-closing-charges
source: [98-VERIFICATION.md]
started: 2026-12-20T22:00:00Z
updated: 2026-12-20T22:00:00Z
---

## Current Test

[testing complete]

## Tests

### 1. FI-13: ASSIGNED observed as its own state before EN_ROUTE
expected: GNet's robot accepts the 5 s pause (GNET_PUSH_ASSIGNED_GAP_MS) and grades FI-13 Pass: ASSIGNED arrives with the chauffeur's name and phone and is seen as a state of its own before EN_ROUTE.
result: skipped
reason: Deferred by the owner on 2026-12-20 when closing the phase. Only GNet's robot can grade it, and the Phase 97 and 98 code is not deployed (branch docs/97-context, not pushed).

### 2. GNet Integration Robot pass FI-13, FI-14, FI-15, FI-16
expected: After Phases 97 and 98 are deployed, the robot pass described in 98-OWNER-ACTIONS.md section 2 ends with FI-13, FI-14 and FI-15 Pass and FI-16 Pass or Warning: vehicle make, model, colour, plate and year come from the fleet record, CLOSE carries base and waiting lines that add up to totalAmount, a vehicle change reaches GNet as an update.
result: skipped
reason: Deferred by the owner on 2026-12-20 when closing the phase. Needs the deployed build and the real GNet.

### 3. GNet support answer on the waiting fee line and vehicle keys
expected: GNet confirms the fee type and code of the waiting line (EXTRA_SERVICE / waiting) and the vehicle keys year and vehicleId, or names the right ones; the two constants in lib/gnet-close-lines.ts are then kept or changed.
result: skipped
reason: Deferred by the owner on 2026-12-20 when closing the phase. The support email is sent; the answer has not arrived.

### 4. One real close and one corrected close of a test partner booking
expected: Close trip sends base plus waiting lines and the total the dialog showed; Correct close inside 30 days sends a new version and lists all versions; with the waiting rate cleared and a charged waiting line in the version being corrected, the dialog shows the blocking line and Send stays disabled.
result: skipped
reason: Deferred by the owner on 2026-12-20 when closing the phase. Needs the deployed build and the real GNet.

### 5. Stop marks on real phones
expected: On an Android phone and an iPhone home-screen app the driver marks arrival and departure at a stop with location allowed and with location denied; the mark is saved in both cases, the position link in the Close trip dialog opens the right place, and the geolocation header is present on /driver pages only.
result: skipped
reason: Deferred by the owner on 2026-12-20 when closing the phase. Needs the deployed build and real devices.

### 6. Vehicle switch-off live check
expected: Switching a vehicle off returns every not-yet-started trip to the office: the driver gets the "Trip removed" push and email, the booking panel reads "Not assigned", the released driver can be picked again, the switched-off vehicle is not offered, and the old accept link answers that it is no longer valid. A plain vehicle change sends the "Vehicle changed" push.
result: skipped
reason: Deferred by the owner on 2026-12-20 when closing the phase. Needs the deployed build, a real driver device and live email.

### 7. Driver cabinet "You" tab against the live API
expected: The "You" tab loads the driver's default vehicle with no PGRST201 (ambiguous embed) error.
result: skipped
reason: Deferred by the owner on 2026-12-20 when closing the phase. Needs the deployed build against live PostgREST.

### 8. Real reminders
expected: An assigned site booking gets the client reminder with the vehicle line (make, model, colour, plate); a GNet partner booking gets no client mail; the partner booking's driver is still reminded.
result: skipped
reason: Deferred by the owner on 2026-12-20 when closing the phase. Needs the deployed cron jobs and live email.

### 9. Layout at phone width in both themes
expected: Fleet section, assign dialog, Close trip dialog (including the new blocking line), trip sheet stop marks and the "No vehicle" chip next to "GNet" and "Substitution" at the narrowest board column show without clipping in the light and the dark theme; first fleet entry by hand and default vehicles on the driver cards work.
result: skipped
reason: Deferred by the owner on 2026-12-20 when closing the phase. Needs the deployed build.

## Summary

total: 9
passed: 0
issues: 0
pending: 0
skipped: 9
blocked: 0

## Gaps

## Deferred

Owner decision, 2026-12-20: the phase is closed with tests 1 to 9 carried forward to deploy day. None can be run before
the Phase 97 and Phase 98 code is deployed; automated re-verification is 10/11 with no gaps (the 11th is test 1), and
migrations 113, 114 and 115 are live and smoke-proven.

- Order on deploy day: the Phase 97 deferred tests first (97-UAT.md), then test 9 with the first fleet entry, 7, 6, 5, 8,
  4, and the robot pass (tests 1 and 2) last. Test 3 depends on GNet support.
- A failure in any of them is a defect of this phase: fix it in a follow-up plan (SQL changes go to migration 116 or
  later; 113, 114 and 115 are live and are not edited).
- Review findings IN-01, IN-02, IN-03 and IN-05 stay deferred (98-REVIEW-DISPOSITION.md); IN-05 needs migration 116.
- The full owner checklist is 98-OWNER-ACTIONS.md. Phase 102 (certification run) repeats the robot pass.
