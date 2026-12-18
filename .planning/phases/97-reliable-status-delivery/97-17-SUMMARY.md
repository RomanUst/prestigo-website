---
phase: 97-reliable-status-delivery
plan: 17
subsystem: api
tags: [gnet, alerts, email, gap-closure]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: the alert senders, the not_queued kind and the re-plan carrier (97-11, 97-16)
provides:
  - a Core login outage is GnetTokenError NETWORK_ERROR (failed fetch, timeout, 5xx, 408, 429) or PARSE_ERROR (2xx that is not JSON), retried quietly; only a real refusal ends as AUTH_FAILED (WR-08)
  - GnetClientError MISSING_CONFIG for a missing GNET_GRIDDID, classified as a sign-in problem with its own wording (WR-08)
  - signinCause and sign-in mails by cause: 'refused' (97-11 wording), 'credentials_missing' (GNet login settings missing), 'griddid_missing' (GNet settings missing: GNET_GRIDDID)
  - sendGnetPushAlert resolves true only when Resend accepted the mail; a missing MANAGER_EMAIL is logged and returns false (WR-09)
  - GnetPushLedger.releaseAuthAlert: an unsent sign-in mail frees the one-hour window; every unsent exhausted or not_queued alert leaves one error log line (WR-09)
affects: []

requirements-completed: []

plan_head_before: 6b9a28339491af95499af7a3406597b337c3034f
plan_head_after: 33e7b4d61e4f8f907294caed0504e42db7e6e12d

actuals:
  tokens: 11500
  tasks: 3
  commits: 3

key-files:
  created: []
  modified:
    - lib/gnet-token.ts
    - lib/gnet-client.ts
    - lib/gnet-push.ts
    - lib/email.ts
    - tests/gnet-token.test.ts
    - tests/gnet-push-alert.test.ts
    - tests/gnet-push-engine.test.ts
    - tests/helpers/gnet-ledger-double.ts
    - tests/gnet-push.test.ts

key-decisions:
  - "Only the Core login is reclassified: the Gateway login keeps returning a reason (production's Gateway always answers Unauthorized and the Core login is the working path), and fetchNewToken rethrows a Core outage as 'GNet login unavailable: <gateway reason>; <core message>' with the same code"
  - "A non-2xx Core answer that is not an outage status and has a non-JSON body stays a refusal reason, as before; only 5xx, 408, 429 and a 2xx non-JSON body are outages"
  - "Missing settings keep the immediate alert and share the single one-hour throttle row with the refusal mail; no SQL was added"
  - "releaseAuthAlert is a service-client delete of the integration_config row gnet_auth_alert_at (no release function exists in 111); only the caller that won the window releases it, right after its own failed send"
  - "An exhausted or not_queued alert is never retried; the unsent case is made visible by an error log line and by the existing failed marker and outbox row"

duration: 30min
completed: 2026-12-18
---

# Phase 97 Plan 17: Honest operator alerts (WR-08, WR-09) Summary

The operator is told "GNet refused our sign-in" only when GNet refused it, is told which setting is missing when one is, and an alert that could not be sent leaves a trace and no longer blocks the next one for an hour.

## What was built

**Task 1 (tracer), commit ef3a20d1.** `lib/gnet-token.ts`: `fetchCoreLegacyToken` throws `GnetTokenError('NETWORK_ERROR', 'core login fetch failed')` on a failed or timed-out request, `NETWORK_ERROR` `core login returned <status>` on a 5xx, 408 or 429, and `PARSE_ERROR` `core login returned <status>, not JSON` on a 2xx whose body is not JSON. A 401 or 403, `success !== true`, `mfaRequired` and a missing legacy token still return a `reason` and end as `AUTH_FAILED` (the existing "reports both refusals" message is unchanged). `fetchNewToken` rethrows a Core outage with the same code and the message `GNet login unavailable: <gateway reason>; <core message>`; the password never appears. The engine already classified NETWORK_ERROR and PARSE_ERROR as transient, so the send is recorded failed and retried one minute later with no claim and no mail. Tests: the token cases (timeout, 500/503/408/429, non-JSON 200, 401/403, mfaRequired, no legacy token) and an end-to-end case through the real `pushGnetStatus` (getToken2 "Unauthorized", Core 503: failed_attempts 1, `claimAuthAlert` never called, no mail; six attempts end in the exhausted alert naming `core login returned 503`; Core 401 claims and sends the sign-in alert once). The old "gateway 500" case now also supplies a Core refusal so it stays an AUTH_FAILED case.

**Task 2, commit 50afa30f.** `GnetClientErrorCode` gained `MISSING_CONFIG`; a missing `GNET_GRIDDID` throws it. `classifyGnetPushError` treats it as `signin`. `signinCause(err)` gives `credentials_missing` for `GnetTokenError MISSING_CREDENTIALS`, `griddid_missing` for `GnetClientError MISSING_CONFIG`, else `refused`. `alerts.signin` is now `(detail, cause)`; `sendGnetPushAlert` signin mails take their subject, first line and advice line from the cause (`GNet sign-in refused`, `GNet login settings missing`, `GNet settings missing: GNET_GRIDDID`), detail stays the error class and code only. Tests: the classification row, `signinCause`, the engine calls with each cause, the mail wording per cause (no refusal text, no `second-factor`), and an end-to-end GRIDDID-unset drain through the mocked Resend that also asserts the stubbed password is absent.

**Task 3, commit 33e7b4d6.** `sendGnetPushAlert` returns `Promise<boolean>`: true on a Resend success; false (and one `console.error` `[email] MANAGER_EMAIL not set, GNet push alert not sent kind=<kind>` for a missing MANAGER_EMAIL), a Resend error or an exception. The three engine alert deps return `Promise<boolean>`. `GnetPushLedger.releaseAuthAlert()` deletes only `integration_config` where `key = 'gnet_auth_alert_at'` and logs (never rethrows) an error or a throw. `alertSignin` releases the window and logs `[gnet-push] sign-in alert not sent, window released` when the send is not exactly true (false, undefined or a throw); a sent alert keeps the one-hour hold. `alertExhausted` and `alertNotQueued` log `[gnet-push] exhausted|not_queued alert not sent booking=<id> code=<code>` on a false result or a throw; the drain result is unchanged. The ledger double gained `releaseAuthAlert` and `calls.releaseAuthAlert`.

## Deviations from Plan

None - plan executed as written. One test adjustment inside the plan's scope: the existing token case "throws AUTH_FAILED on non-2xx from GNet auth" relied on an unmocked (undefined) Core answer being swallowed as a refusal reason; it now mocks a real Core 401 so it keeps testing a refusal.

## Verification

- `npx vitest run` on tests/gnet-*.test.ts, tests/admin-gnet-*.test.ts, tests/outbox*.test.ts, tests/email*.test.ts: 40 files, 1175 passed, 3 failed; the 3 failures are the known pre-existing tests/email-policy-block.test.ts cases.
- `npx tsc --noEmit`: 25 errors, all in `tests/`, the baseline; none outside `tests/`.
- `npx eslint --quiet` on every touched lib and test file: clean.
- Not run: the full suite (the orchestrator runs it after the plan); no real email, GNet, Supabase, Upstash or QStash call was made.

## Threat model

T-97-55 (outage reported as refusal) mitigated by the NETWORK_ERROR / PARSE_ERROR classification and the 503 end-to-end test; T-97-56 (silent lost alert, held window) by the boolean result, the log lines and `releaseAuthAlert`; T-97-57 by detail = error class and code only, with a test that the stubbed GNET_PW value is absent; T-97-58 by the key-filtered delete pinned in the wiring test.

## Known Stubs

None.

## Review dispositions (for 97-REVIEW-DISPOSITION.md)

| ID | Disposition | Reason |
|----|-------------|--------|
| WR-08 | fixed (this plan) | Core outage is NETWORK_ERROR / PARSE_ERROR; missing settings have their own wording |
| WR-09 | fixed (this plan) | boolean alert result, window released after an unsent sign-in mail, error log for every unsent alert |
| IN-02 | deferred | Mapping raw error codes in the admin screens to sentences is UI wording, outside the alert path |
| IN-09 | deferred | Widening the decline-comment cleaner to C1 controls and U+2028/2029 is outside the lines this plan touches |

## Self-Check: PASSED

- lib/gnet-token.ts, lib/gnet-client.ts, lib/gnet-push.ts, lib/email.ts, tests/helpers/gnet-ledger-double.ts: found.
- Commits ef3a20d1, 50afa30f, 33e7b4d6: found.
