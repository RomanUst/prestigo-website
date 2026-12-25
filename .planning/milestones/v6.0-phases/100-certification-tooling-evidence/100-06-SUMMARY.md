---
phase: 100-certification-tooling-evidence
plan: 06
subsystem: security
tags: [gnet, pure-module, security, redaction, test-flag, tdd]

requires:
  - phase: 96-reservation-content-passengers-addresses-stops-notes
    provides: GnetPayloadSchema and stripUnsafeText (lib/gnet-farmin-schema.ts)
  - phase: 95-reliable-intake-partner-mapping
    provides: gnet_exchange_log columns and limits (migration 107)
provides:
  - "lib/gnet-test-flag.ts: the driver rules, the subject prefix, the filter values and the words of the test flag"
  - "lib/gnet-exchange-log.ts: kinds, labels, credential redaction, no-booking scrub, size cap, row builders, result word and body view"
affects: [100-09, 100-10, 100-11, 100-12, 100-13, 100-14, 100-15, 100-16, 100-17, 100-19, 100-20, 100-22, 100-23, 100-24, 100-28]

estimate:
  tokens: 70000
  tasks: 3
actuals:
  tokens: 13187
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 8a2c0841b7f20a66d16175943e6802210d111a09
plan_head_after: 2e7d8c6e3022560c7ca3194ab013c6b88951047e

tech-stack:
  added: []
  patterns:
    - "Pure client-safe rule modules hold the vocabulary; writers, readers and components import from them"
    - "Keep-list (not deny-list) for data that neither erasure nor purge can reach"
    - "Walkers build copies with Object.fromEntries and stop at a fixed depth"

key-files:
  created:
    - lib/gnet-test-flag.ts
    - lib/gnet-exchange-log.ts
    - tests/gnet-test-flag.test.ts
    - tests/gnet-exchange-log.test.ts
  modified: []

key-decisions:
  - "Short credential words (auth, pass, pw, pwd, uid) match the whole key or one word of it, so GNET_PW is redacted and passengers is not"
  - "A Basic or Bearer value is redacted when it is the whole string, or starts it with a token of 16 characters or more"
  - "The answer keep-list holds success, message, reservationId, transactionId and totalAmount (our own quoted price)"
  - "Both walkers remove U+0000 and lone surrogates, so GNet's answer text cannot make the insert fail"

patterns-established:
  - "A new key in GnetPayloadSchema fails tests/gnet-exchange-log.test.ts until it is classed as kept, personal or not stored"

requirements-completed: [CERT-01, CERT-02]

coverage:
  - id: D1
    description: "Driver assignment and notice rules, list filter parser, subject prefix and the labels of the UI contract"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-test-flag.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Source pin: the GNet client and push builder never read the test flag (D-04)"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/gnet-test-flag.test.ts#D-04: nothing GNet receives depends on the flag"
        status: pass
    human_judgment: false
  - id: D3
    description: "Exchange rows can be built, capped and described without a database"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-exchange-log.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "No credential-named key, and no passenger or note value of an exchange without a booking, reaches a built row"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-log.test.ts#redactCredentials, scrubUnlinkedBody, rows with and without a booking, hostile shapes"
        status: pass
    human_judgment: false

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 06: Test-flag rules and exchange-log decisions Summary

**Two pure, client-safe modules: who may be assigned and notified on a test trip, and what an exchange-log row holds, with credential redaction at any depth and a per-side keep-list for requests that never became a booking.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T05:02:40Z
- **Completed:** 2026-12-22T05:06:48Z
- **Tasks:** 3
- **Files created:** 4

## Accomplishments

- `lib/gnet-test-flag.ts` answers who may be assigned, who may be notified and what every surface calls the mark.
- `lib/gnet-exchange-log.ts` builds inbound and outbound rows without a database and decides kind, result word, erased state and body view.
- Redaction and the no-booking scrub are proven with table-driven and hostile-input tests (211 tests in the two files).

## Task Commits

1. **Task 1 (tracer): test-flag module** - `242ec821` (test), `2eefe503` (security)
2. **Task 2: kinds, cap, builders, result and body view** - `ac3d6218` (test), `0628af8d` (security)
3. **Task 3: credential walker and no-booking scrub** - `1780e798` (test), `2e7d8c6e` (security)

Tracer gate: the Task 1 verify was re-run after its commit (39 of 39 passed) before the expansion tasks.

## Exports of lib/gnet-test-flag.ts

No imports at all.

Functions and types:

- `canNotifyDriver({ bookingIsTest, driverIsTest }): boolean`
- `assignmentRuleError({ bookingIsTest, driverIsTest }): AssignmentRuleError | null`
- `isTestBooking(row: { is_test?: unknown } | null | undefined): boolean`
- `parseTestFilter(value: string | null | undefined): TestFilter | null`
- `testSubject(subject: string, isTest: boolean): string`
- `type AssignmentRuleError = 'test_driver_required' | 'test_driver_not_allowed'`
- `type TestFilter = 'hide' | 'only'`

Constants:

| Export | Value or keys |
|---|---|
| `TEST_FILTER_VALUES` | `['hide', 'only']` |
| `TEST_FILTER_CHIPS` | `{ value: null, 'With test' }`, `{ 'hide', 'Hide test' }`, `{ 'only', 'Only test' }` (field `label`) |
| `TEST_FILTER_GROUP_LABEL` | `Test bookings` |
| `TEST_FILTER_EMPTY` | `heading`, `body` |
| `TEST_SUBJECT_PREFIX` | `'[TEST] '` |
| `TEST_MARK`, `TEST_MARK_TITLE`, `TEST_BOOKING_LABEL` | `TEST`, the chip title, `Test booking` |
| `TEST_SENDER_LABEL` | `Test sender` |
| `TEST_DRIVER_LABEL`, `TEST_DRIVER_HELPER` | `Test driver`, the switch helper |
| `NOT_TEST_DRIVER_LABEL`, `NOT_TEST_DRIVER_TEXT` | `Not a test driver`, its sentence |
| `ASSIGNMENT_RULE_MESSAGES` | keyed by the two codes |
| `ASSIGN_DRIVER_TEXT` | `hint`, `noDriverOption`, `noDriverLine`, `openDriversLink` |
| `DRIVER_SWITCH_REFUSAL` | `hasRealTrips`, `hasTestTrips` |
| `DRIVER_SCREEN_TEXT` | `chip`, `rideRowNamePrefix`, `bookingSuffix`, `responseLabel`, `responseValue` |

The partner confirm step (S6) and the exchange list and tab texts (S11, S12) are not here; their components own them.

## Exports of lib/gnet-exchange-log.ts

Only import: `stripUnsafeText` from `lib/gnet-farmin-schema.ts` (a zod-only module, so admin components that import this file also pull zod).

Functions:

- `exchangeKindLabel(kind: string): string`
- `outboundExchangeKind(ledgerKind: 'status' | 'update'): OutboundExchangeKind`
- `redactCredentials(value: unknown): unknown`
- `scrubUnlinkedBody(value: unknown, side: 'request' | 'answer'): unknown`
- `capBody(value: unknown): unknown` (null, the value, or `{ truncated: true, bytes }`)
- `newFarmInTrace(): FarmInTrace`
- `buildInboundRow(trace: FarmInTrace, answer: { status: number; body: unknown } | null): ExchangeLogInsert`
- `buildOutboundRow({ bookingId, transactionId, kind: 'status' | 'update', code: string, attempt: ExchangeAttempt }): ExchangeLogInsert`
- `exchangeResult({ direction, success: boolean | null, httpStatus: number | null }): ExchangeResult`
- `isErasedExchange({ request_body?, response_body?, message? }): boolean` (database column names)
- `bodyView(stored: unknown, rowErased: boolean): BodyView`

Constants: `INBOUND_EXCHANGE_KINDS`, `OUTBOUND_EXCHANGE_KINDS`, `EXCHANGE_KIND_LABELS`, `REDACTED_MARKER` (`[redacted]`), `NOT_STORED_MARKER` (`[not stored]`), `TOO_DEEP_MARKER` (`[too deep]`), `UNLINKED_KEEP_KEYS_REQUEST`, `UNLINKED_KEEP_KEYS_ANSWER`, `EXCHANGE_BODY_MAX_BYTES` (64000), `EXCHANGE_MESSAGE_MAX_CHARS` (1000).

Types: `InboundExchangeKind`, `OutboundExchangeKind`, `ExchangeKind`, `ExchangeDirection`, `ScrubSide`, `TruncatedBody`, `FarmInTrace`, `InboundAnswer`, `ExchangeAttempt` (`{ startedAt: Date, body, httpStatus: number | null, ok, responseText: string | null }`), `ExchangeLogInsert` (the column names of `gnet_exchange_log`), `ExchangeResult` (`OK | Refused | Error | Failed | No answer`), `BodyView`, `ExchangeRow`, `ExchangeLogRow`.

### Kinds and labels

| Kind | Direction | Label |
|---|---|---|
| `new` | in | New reservation |
| `update` | in | Update |
| `cancel` | in | Cancel |
| `quote` | in | Quote |
| `invalid` | in | Invalid request |
| `status_push` | out | Status |
| `status_update` | out | Details update |

### Credential keys

Compared without case and without `_`, `-`, `.` and spaces.

- The key contains: `authorization`, `token`, `password`, `secret`, `apikey`, `credential`.
- The whole key, or one word of it (split on separators and camelCase), is: `auth`, `pass`, `pw`, `pwd`, `uid`.
- Whatever the key, a value `Basic x` or `Bearer x` (whole string, or at its start with a token of 16 characters or more).

### Keep-list, request side

`transactionId`, `griddID`, `requesterResNo`, `providerResNo`, `requesterId`, `providerId`, `action`, `reservationType`, `runType`, `totalTripDuration`, `time`, `preferredVehicleType`, `passengerCount`, `luggageCount`, `locationType`, `address`, `lat`, `lon`, `country`, `city`, `state`, `zipCode`, `landmark`, `airlineCode`, `flightNumber`

### Keep-list, answer side

`success`, `message`, `reservationId`, `transactionId`, `totalAmount`

Always replaced, on both sides: everything under `notes`, `note`, `passengers`, `passenger`, `phones`, `phone`, and any key containing `contact`, `booker` or `caller`. A string or an array under a listed key is not kept through the array or object. The `[redacted]` and `[too deep]` markers stay as they are.

## Decisions Made

See `key-decisions`. In addition, a row's message is our answer's own message (inbound) or `{push code} {result word}` (outbound); GNet's answer text is never the message.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The key rule as written did not redact `GNET_PW`**
- **Found during:** Task 3
- **Issue:** "equals one of auth, pass, pw, pwd, uid" after removing separators gives `gnetpw`, which matches nothing, although the plan's table requires `GNET_PW` to be redacted.
- **Fix:** the short words also match one word of the key. `passengers`, `passengerName`, `author` and `griddID` stay.
- **Files modified:** lib/gnet-exchange-log.ts
- **Committed in:** `2e7d8c6e`

**2. [Rule 2 - Missing critical] Characters the database refuses are removed**
- **Found during:** Task 3
- **Issue:** GNet's answer text is bounded and stored as data; a U+0000, or a surrogate pair cut in half by the bound, would make Postgres refuse the whole row. The inbound request is already cleaned by the route; the answer of GNet is not.
- **Fix:** both walkers pass keys and strings through `stripUnsafeText`.
- **Files modified:** lib/gnet-exchange-log.ts
- **Committed in:** `2e7d8c6e`

**Total deviations:** 2 auto-fixed (1 bug in the plan's rule, 1 missing safeguard). No scope change.

## TDD Gate Compliance

Each task has a `test(100-06)` commit before its implementation commit. The implementation commits carry the `security(100-06):` prefix instead of `feat`, as the plan and the project rule require. RED runs used throwaway stubs that were never committed, so the failures were assertion failures and not a missing module. In Task 1 the three D-04 source cases passed in RED by design.

`0628af8d` holds pass-through redaction and scrub functions; `2e7d8c6e` replaces them. Nothing calls the builders yet.

## Provisional owner choices

1. **A-03:** `griddID` is kept in stored bodies. It is an account identifier already present in the stored payload, not a credential.
2. **A-04, built as two keep-lists (planner decision):** a request that never became a booking loses names, phones, e-mails and free note text, and keeps ids, times, vehicle type, counts and address and flight fields.
3. **`totalAmount` is on the answer list.** The plan names "success, message, and the ids we echo"; without `totalAmount` a stored quote answer would not show the price we quoted. It is not personal data.
4. **Not stored for a request without a booking:** `account.accountNumber` and `affiliateReservation.status`. So the Exchange log tab cannot tell from the body which partner account sent a refused request. Add `accountNumber` to the request list if that matters.
5. **Residual risk of the keep-list:** `address` and `landmark` are free-typed partner fields, so a name typed into them would be stored. Keys are kept as sent, including unknown ones.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Plans 100-13 and 100-14 insert the builders' output as it is. The attempt type of `lib/gnet-client.ts` (100-14) must stay compatible with `ExchangeAttempt`.
- Plan 100-22: `bodyView` reads an object holding exactly `truncated: true` and a numeric `bytes` as the size marker.
- A row the database CHECK still refuses (131072 bytes of jsonb text) is lost and only logged by the writer (D-21).

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The four files and the six task commits exist.
