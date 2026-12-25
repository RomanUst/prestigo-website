---
status: testing
phase: 99-partner-updates-cancellations
source: [99-VERIFICATION.md]
started: 2026-12-22T00:00:00Z
updated: 2026-12-22T00:00:00Z
audit_acknowledged:
  milestone: v6.0
  at: 2026-12-25
  gap_snapshot: "testing::scenarios=13"
---

## Current Test

number: 1
name: Numbers 116 and 117 still free, branch merged with origin/main, tests re-run
expected: |
  Production list_migrations and `git ls-tree origin/main supabase/migrations/` show nothing at 116 or 117;
  docs/97-context is merged with origin/main (lib/outbox.ts and lib/outbox-labels.ts changed on both sides) and
  the full suite shows only the known base failures.
awaiting: owner decision to apply migrations 116 and 117 (decision=hold, see 99-11-LIVE-APPLY.md)

## Tests

All items wait for the live apply of migrations 116 and 117 and the deploy of the Phase 99 code, except 13.
Nothing here has been run. Details and exact steps: 99-VERIFICATION.md, 99-11-LIVE-APPLY.md, 99-OWNER-ACTIONS.md.

### 1. Numbers free, merge origin/main, re-run tests

expected: 116 and 117 free on prod and origin/main; merge clean or conflicts resolved; suite at the known baseline
result: [pending]

### 2. Apply 116 then 117, smokes, grants, deploy the same day (plan 99-11)

expected: three lines SMOKE_OK_116, SMOKE_OK_117, SMOKE_OK_110; ten anon_execute=false; no leftover smoke rows; code deployed the same day
result: [pending]

### 3. GNet robot FI-19 and FI-20 (pickup update after confirm)

expected: both Pass; booking history shows Partner (GNet) rows with what changed
result: [pending]

### 4. GNet robot FI-22, FI-23 and FI-24 (cancel after confirm)

expected: all Pass; answer matches the booking's state in dispatch
result: [pending]

### 5. Change notices on a real phone and mailbox, plus the office e-mail

expected: driver gets the push and the "Trip changed" e-mail (date and route only); office gets the "changed" e-mail
result: [pending]

### 6. Cancel push and e-mails to driver and office

expected: driver gets "Trip cancelled" with the partner wording; office gets the cancel e-mail
result: [pending]

### 7. Ops calendar follows a partner change and a partner cancel

expected: event updated after an applied change, removed after an accepted cancel (existing bookings_gcal_sync trigger, checked by reading only)
result: [pending]

### 8. Refused CANCEL and UPDATE on an En route booking, and one with a past pickup time

expected: success:false with the right reason; red marker in the list and on the board; urgent office e-mail for the refused cancel
result: [pending]

### 9. Vehicle class change that releases the driver (D-09)

expected: driver and vehicle released; removed driver gets the truthful "Trip removed" e-mail
result: [pending]

### 10. "Seen" on the trip link sheet and in the driver cabinet

expected: the press clears the office "driver has not seen" mark for the changes that were on screen only
result: [pending]

### 11. Bookings list and board on real data, chip layout at 1280px, change history, "Reviewed"

expected: partner chips short and wrapping inside the status column; history readable; "Reviewed" clears only the events shown and writes the partner_reviewed row
result: [pending]

### 12. Price jobs after a partner UPDATE

expected: outbox row appears; a confirmed price is not overwritten; the reference figure shows with the price check
result: [pending]

### 13. Owner: GNet support e-mail and review of provisional choices 1–19

expected: e-mail to support@grdd.net sent or postponed; each provisional choice confirmed or changed. Choices 7, 8, 15 and 17 live in SQL and can be changed in 116/117 only before the apply
result: [pending]

## Summary

total: 13
passed: 0
issues: 0
pending: 13
skipped: 0
blocked: 0

## Gaps
