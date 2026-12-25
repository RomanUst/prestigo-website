---
phase: 97-reliable-status-delivery
source: 97-REVIEW.md
updated: 2026-12-18
findings: 21
open: 0
planned: 0
fixed: 9
deferred: 12
---

# Phase 97: review finding dispositions

One row per finding in 97-REVIEW.md. Disposition is one of: open, fixed, skipped, deferred (with a reason).

| ID | Severity | Disposition | Reason | Finding |
|---|---|---|---|---|
| CR-01 | critical | fixed | gap plan 97-13, live proof 97-15 (SMOKE_OK_112) | An update planned while a status row is being sent repeats an older code after the newer one |
| WR-01 | warning | fixed | gap plan 97-13, live proof 97-15 (SMOKE_OK_112) | A send that fails after CANCEL was planned keeps retrying ahead of the CANCEL |
| WR-02 | warning | fixed | gap plan 97-13 (claim side), live proof 97-15 (SMOKE_OK_112) | The partner-cancel stamp is best effort and the claim has no booking-status rule |
| WR-03 | warning | fixed | gap plan 97-14, live proof 97-15 (SMOKE_OK_112) | The claim lease is shorter than the longest possible send, and the record is not tied to the claim |
| WR-04 | warning | deferred | reason in Review Dispositions of 97-14 | The drain has no time budget and the routes that run it set no `maxDuration` |
| WR-05 | warning | fixed | gap plan 97-16 | A failed plan call loses CANCEL and NO_SHOW with no retry and no signal to the office |
| WR-06 | warning | fixed | gap plan 97-16 | A failed read of the driver or booking sends the code once, without chauffeur data, and marks it delivered |
| WR-07 | warning | deferred | reason in Review Dispositions of 97-13 | The ledger read for a page of bookings has no row limit handling |
| WR-08 | warning | fixed | gap plan 97-17 | A Core login outage is reported to the operator as "GNet refused our sign-in" |
| WR-09 | warning | fixed | gap plan 97-17 | Both operator alerts can be lost without a trace |
| WR-10 | warning | deferred | reason in Review Dispositions of 97-13 | Declining a reservation does not tell a driver who was already offered or accepted it |
| WR-11 | warning | deferred | reason in Review Dispositions of 97-16 | The mid-trip driver change writes `bookings.driver_id` without checking the status it read |
| IN-01 | info | deferred | reason in Review Dispositions of 97-16 | The decline and close routes return a push summary taken before the push runs |
| IN-02 | info | deferred | reason in Review Dispositions of 97-17 | Raw error codes are shown to the office |
| IN-03 | info | deferred | reason in Review Dispositions of 97-14 | Unused code and a second source for the CLOSE total |
| IN-04 | info | deferred | reason in Review Dispositions of 97-13 (partly folded in) | The ledger double is looser than the SQL it stands for |
| IN-05 | info | fixed | gap plan 97-14 (folded in), live proof 97-15 | The 60-second values are written twice, and the claim accepts a NULL lease |
| IN-06 | info | deferred | reason in Review Dispositions of 97-16 | The watchdog publish result is ignored, and every watchdog row of a stuck booking ends as failed |
| IN-07 | info | deferred | reason in Review Dispositions of 97-13 | Two notes in the trip editor can say something that did not happen |
| IN-08 | info | deferred | reason in Review Dispositions of 97-13 (Phase 99) | The partner CANCEL branch writes `bookings.status` directly (older than this phase) |
| IN-09 | info | deferred | reason in Review Dispositions of 97-17 | The decline comment cleaner leaves some line separators in |
