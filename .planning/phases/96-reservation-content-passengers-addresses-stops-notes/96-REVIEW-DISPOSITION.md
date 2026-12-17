---
phase: 96
review: 96-REVIEW.md
titles: json
findings:
  - id: CR-01
    severity: critical
    disposition: open
    title: "The office's \"show to driver\" decision is bound to the note slot, not to the text, so a partner UPDATE can put unreviewed or hidden text in front of the driver"
  - id: WR-01
    severity: warning
    disposition: open
    title: "The phone window ignores the pickup time zone the intake stored"
  - id: WR-02
    severity: warning
    disposition: open
    title: "The end of the phone window is not enforced by the loader and has no time limit"
  - id: WR-03
    severity: warning
    disposition: open
    title: "The accept page still serves passengers, notes and (inside the window) phone numbers to a driver who was replaced"
  - id: WR-04
    severity: warning
    disposition: open
    title: "The \"Show to driver\" switch shows the old state after the panel is closed and opened again"
  - id: WR-05
    severity: warning
    disposition: open
    title: "The seat-limit chip and the passenger count use the stated count only, so more named passengers than seats is not flagged"
  - id: WR-06
    severity: warning
    disposition: open
    title: "A partner UPDATE writes the content after the flat columns, in separate transactions"
  - id: WR-07
    severity: warning
    disposition: open
    title: "Erasure cannot find a passenger who is not the lead passenger"
  - id: WR-08
    severity: warning
    disposition: open
    title: "Partner text is written into the Google Calendar description, which Google renders as HTML"
  - id: WR-09
    severity: warning
    disposition: open
    title: "A stop that has only a landmark cannot be routed, against the plan's wording"
  - id: WR-10
    severity: warning
    disposition: open
    title: "The visibility switch succeeds without its audit row when the audit insert fails"
  - id: IN-01
    severity: info
    disposition: open
    title: "`stripUnsafeText` turns an own `\"__proto__\"` key into the prototype of the copy"
  - id: IN-02
    severity: info
    disposition: open
    title: "Admin PATCH of trip fields on a GNet booking is not refused (pre-existing, not introduced here)"
  - id: IN-03
    severity: info
    disposition: open
    title: "The accept page shows the booking price to the driver (pre-existing)"
  - id: IN-04
    severity: info
    disposition: open
    title: "`firstNameOf` placeholder check is case sensitive and applies to every booking source"
  - id: IN-05
    severity: info
    disposition: open
    title: "Chunked reads can pass the PostgREST row cap"
  - id: IN-06
    severity: info
    disposition: open
    title: "A failed content read looks like \"the partner sent nothing\" in the admin"
  - id: IN-07
    severity: info
    disposition: open
    title: "Long partner text is cut without a marker"
  - id: IN-08
    severity: info
    disposition: open
    title: "`--clear-legacy` clears by planned ids, not by applied statements"
  - id: IN-09
    severity: info
    disposition: open
    title: "Emails of passengers 2..n are stored and loaded but shown nowhere"
open: 20
total: 20
recorded: 2026-12-17T16:27:26.923Z
---

# Phase 96: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| CR-01 | critical | open | - |
| WR-01 | warning | open | - |
| WR-02 | warning | open | - |
| WR-03 | warning | open | - |
| WR-04 | warning | open | - |
| WR-05 | warning | open | - |
| WR-06 | warning | open | - |
| WR-07 | warning | open | - |
| WR-08 | warning | open | - |
| WR-09 | warning | open | - |
| WR-10 | warning | open | - |
| IN-01 | info | open | - |
| IN-02 | info | open | - |
| IN-03 | info | open | - |
| IN-04 | info | open | - |
| IN-05 | info | open | - |
| IN-06 | info | open | - |
| IN-07 | info | open | - |
| IN-08 | info | open | - |
| IN-09 | info | open | - |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
