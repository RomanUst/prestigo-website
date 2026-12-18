---
status: testing
phase: 96-reservation-content-passengers-addresses-stops-notes
source: [96-VERIFICATION.md]
started: 2026-12-18T06:45:44Z
updated: 2026-12-18T06:45:44Z
---

## Current Test

number: 1
name: GNet test reservation with full content, then a partner UPDATE
expected: |
  A real or manual GNet test reservation with 3 passengers, a stop, an airport leg, an hourly run of 2 h 30 min and
  every note context is stored and shown in the admin as sent (passengers with phones, name sign, address parts, stops
  in order, notes per scope). A partner UPDATE that changes the unknown-context note and removes stop 1 arrives with the
  changed and shifted text switched OFF for the driver.
awaiting: user response

## Tests

### 1. GNet test reservation with full content, then a partner UPDATE
expected: A reservation with 3 passengers, a stop, an airport leg, an hourly run and every note context is stored and shown in the admin as sent; after a partner UPDATE that changes the unknown-context note and removes stop 1, the changed and shifted text is switched OFF for the driver (assumptions A1, A3, A5; D-16).
result: [pending]

### 2. Routed distance of a one-stop trip
expected: The stored distance and starting price of a one-stop partner trip match the route through the stop in Google Maps (assumption A2).
result: [pending]

### 3. Driver phone window on a real device
expected: As the driver on a real device, passenger phone numbers appear only from pickup minus 60 minutes, disappear after the trip is completed or cancelled (D-17), and the old accept link of a replaced driver shows the expired-link view.
result: [pending]

### 4. Deploy gate and post-deploy steps
expected: Before the PR the three live function signatures are re-checked (96-24 deploy gate); after the production deploy, steps P1 to P5 of 96-14-LIVE-APPLY.md are run and POST_DEPLOY and CLEAR_LEGACY are set to done.
result: pass
evidence: live signatures re-checked before PR #187; deployed 2026-12-18 (merge ab1d7ded); P1-P5 recorded in 96-14-LIVE-APPLY.md (all zero rows), POST_DEPLOY and CLEAR_LEGACY set to done

## Summary

total: 4
passed: 1
issues: 0
pending: 3
skipped: 0
blocked: 0

## Gaps
