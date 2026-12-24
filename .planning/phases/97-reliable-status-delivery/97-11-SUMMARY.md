---
phase: 97-reliable-status-delivery
plan: 11
subsystem: api
tags: [gnet, alerts, email]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: push engine and stop-result contract (97-04), gnet_claim_auth_alert in migration 111 (97-01)
provides:
  - sendGnetPushAlert({ kind: 'signin' | 'exhausted' }) in lib/email.ts
  - GnetPushLedger.claimAuthAlert, GnetPushEngineDeps.alerts and loadBookingReference in lib/gnet-push.ts
  - claimAuthAlert in the ledger double (one win per window on the injectable clock)
  - tests/gnet-push-alert.test.ts (19 cases)
affects: [97-03, 97-13]

plan_head_before: 44513581b03f74aa00e2c609478184d25e590a85
plan_head_after: 97a9290607d51e0b2267d5aa6ae0e47ef25e523a

actuals:
  tokens: 14000
  tasks: 2
  commits: 3

key-files:
  created:
    - tests/gnet-push-alert.test.ts
  modified:
    - lib/email.ts
    - lib/gnet-push.ts
    - tests/helpers/gnet-ledger-double.ts

key-decisions:
  - "The exhausted alert fires from the engine's record handling when the record result has exhausted true (the sixth failed attempt only), so it is sent by whichever drain recorded it: after(), the gnet.push watchdog or a manual re-send"
  - "The sign-in alert is claimed after the failure is recorded; the row stays an ordinary failed attempt (D-10). The detail is the error class and code only ('GnetTokenError AUTH_FAILED'), never the message"
  - "Both alert paths are wrapped so a lookup, claim or mail failure never changes the drain result; a failed booking-reference lookup still sends the exhausted alert with the reference 'unknown'"
  - "A new optional dep loadBookingReference (default: service client read of bookings.booking_reference) keeps the engine testable without a database"

duration: 20min
completed: 2026-12-18
---

# Phase 97 Plan 11: Operator alerts for the push engine Summary

The operator now gets one plain-text email when a status code stops being retried (sixth failure) and one, at most hourly across instances, when GNet refuses our sign-in.

## Tasks

1. **RED** `770f2f47`: 19 failing cases covering both alerts, the email wording, CR/LF stripping, no secrets, never-throws.
2. **Task 1 (tracer)** `64564ef5`: `sendGnetPushAlert` (both kinds' wording per the plan), and the exhausted hook in `drainGnetPushes` after the record. Failures one to five send nothing; the seventh drain of an exhausted row sends nothing.
3. **Task 2** `97a92906`: `claimAuthAlert` on the ledger (RPC `gnet_claim_auth_alert` with `GNET_AUTH_ALERT_WINDOW_SECONDS`; an RPC error logs and returns false) and on the double; the sign-in branch of the drain claims and sends. NETWORK_ERROR, PARSE_ERROR, 5xx and plain errors never claim.

## Verification

- `npx vitest run tests/gnet-*.test.ts tests/admin-assignment.test.ts tests/booking-status-service.test.ts tests/admin-partner-price.test.ts tests/email-send-failure.test.ts`: 24 files, 710 tests, all pass.
- `npx tsc --noEmit`: 25 errors, the baseline, none in touched files. eslint clean on the four touched source/test files.
- No live service was called; no real mail sent (Resend mocked).

## Deviations from Plan

- TDD: the whole test file was committed as one RED commit (both tasks) instead of one RED per task; the Task 2 cases therefore failed between commits 2 and 3 only.
- The project `verify` skill was not invoked as a separate step; its checks (scoped tsc, eslint, related tests, secret/price scan) were run by hand as above.
- Added the optional `loadBookingReference` dep (not named in the plan) so the booking-reference read is injectable.

## Flagged for owner (from the plan)

NETWORK_ERROR and PARSE_ERROR on the token request count as transient: a GNet outage that blocks the token endpoint produces the exhausted alert after about six minutes, not the sign-in alert. MANAGER_EMAIL, RESEND_API_KEY and NEXT_PUBLIC_SITE_URL are assumed set in Vercel production; without MANAGER_EMAIL the alert returns silently.

## Known Stubs

None.

## Threat Flags

None. Mitigations: T-97-19 (oneLine on every value incl. the subject, plain text, tested), T-97-20 (detail is class + code; test sets a token and GNET_PW in the error message and asserts neither reaches the mail), T-97-21 (database compare-and-set once per hour; exhausted once per exhaustion).

## Self-Check: PASSED

Commits 770f2f47, 64564ef5, 97a92906 exist; lib/email.ts, lib/gnet-push.ts, tests/helpers/gnet-ledger-double.ts, tests/gnet-push-alert.test.ts present.
