---
phase: 96
review: 96-REVIEW.md
titles: json
findings:
  - id: CR-01
    severity: critical
    disposition: fixed
    title: "The office's \"show to driver\" decision is bound to the note slot, not to the text, so a partner UPDATE can put unreviewed or hidden text in front of the driver"
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "The phone window ignores the pickup time zone the intake stored"
  - id: WR-02
    severity: warning
    disposition: fixed
    title: "The end of the phone window is not enforced by the loader and has no time limit"
  - id: WR-03
    severity: warning
    disposition: fixed
    title: "The accept page still serves passengers, notes and (inside the window) phone numbers to a driver who was replaced"
  - id: WR-04
    severity: warning
    disposition: fixed
    title: "The \"Show to driver\" switch shows the old state after the panel is closed and opened again"
  - id: WR-05
    severity: warning
    disposition: fixed
    title: "The seat-limit chip and the passenger count use the stated count only, so more named passengers than seats is not flagged"
  - id: WR-06
    severity: warning
    disposition: fixed
    title: "A partner UPDATE writes the content after the flat columns, in separate transactions"
  - id: WR-07
    severity: warning
    disposition: fixed
    title: "Erasure cannot find a passenger who is not the lead passenger"
  - id: WR-08
    severity: warning
    disposition: fixed
    title: "Partner text is written into the Google Calendar description, which Google renders as HTML"
  - id: WR-09
    severity: warning
    disposition: fixed
    title: "A stop that has only a landmark cannot be routed, against the plan's wording"
  - id: WR-10
    severity: warning
    disposition: fixed
    title: "The visibility switch succeeds without its audit row when the audit insert fails"
  - id: IN-01
    severity: info
    disposition: fixed
    title: "`stripUnsafeText` turns an own `\"__proto__\"` key into the prototype of the copy"
  - id: IN-02
    severity: info
    disposition: deferred
    title: "Admin PATCH of trip fields on a GNet booking is not refused (pre-existing, not introduced here)"
  - id: IN-03
    severity: info
    disposition: deferred
    title: "The accept page shows the booking price to the driver (pre-existing)"
  - id: IN-04
    severity: info
    disposition: deferred
    title: "`firstNameOf` placeholder check is case sensitive and applies to every booking source"
  - id: IN-05
    severity: info
    disposition: deferred
    title: "Chunked reads can pass the PostgREST row cap"
  - id: IN-06
    severity: info
    disposition: deferred
    title: "A failed content read looks like \"the partner sent nothing\" in the admin"
  - id: IN-07
    severity: info
    disposition: deferred
    title: "Long partner text is cut without a marker"
  - id: IN-08
    severity: info
    disposition: deferred
    title: "`--clear-legacy` clears by planned ids, not by applied statements"
  - id: IN-09
    severity: info
    disposition: deferred
    title: "Emails of passengers 2..n are stored and loaded but shown nowhere"
open: 0
total: 20
recorded: 2026-12-17T16:27:26.923Z
---

# Phase 96: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| CR-01 | critical | fixed | 96-19 (migration 110, rules R1-R6); live smoke 96-24 |
| WR-01 | warning | fixed | 96-20 |
| WR-02 | warning | fixed | 96-20 |
| WR-03 | warning | fixed | 96-20 |
| WR-04 | warning | fixed | 96-23 |
| WR-05 | warning | fixed | 96-20 (driver), 96-23 (admin) |
| WR-06 | warning | fixed | 96-19 (gnet_apply_update), 96-22 (route) |
| WR-07 | warning | fixed | 96-19 (erasure_booking_ids) |
| WR-08 | warning | fixed | 96-21 |
| WR-09 | warning | fixed | 96-21, 96-22 (QUOTE proof) |
| WR-10 | warning | fixed | 96-19 (admin_set_note_visibility), 96-23 (route) |
| IN-01 | info | fixed | 96-21 |
| IN-02 | info | deferred | pre-existing, not a phase 96 regression; belongs to Phase 99 (partner UPDATE rework), which decides who owns those fields |
| IN-03 | info | deferred | pre-existing; a driver-surface follow-up outside this phase's requirements |
| IN-04 | info | deferred | cosmetic cabinet label; backlog |
| IN-05 | info | deferred | far from current volume (21 GNet bookings in production); backlog |
| IN-06 | info | deferred | admin UX; backlog |
| IN-07 | info | deferred | the full text stays in raw_payload; belongs to the Phase 100 evidence view |
| IN-08 | info | deferred | no open GNet booking in production; P3 of 96-14 runs once, right after P2, on the same export |
| IN-09 | info | deferred | with WR-07 they are now erasable; whether to show or stop storing them is decided with Phase 100 |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
