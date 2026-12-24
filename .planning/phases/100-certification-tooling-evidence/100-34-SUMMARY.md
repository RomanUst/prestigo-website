---
phase: 100-certification-tooling-evidence
plan: 34
subsystem: security
tags: [gap-closure, gnet, exchange-log, privacy, security, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-exchange-log.ts (plan 100-06): markers, credential redaction, row builders"
provides:
  - "Path-and-shape allow-list for both bodies of an exchange row without a booking"
  - "Unknown key names stored under one placeholder key"
  - "safeExchangeId and the id-only transaction_id column of a row without a booking"
affects: [100-35, 100-36, 100-38]

estimate:
  tokens: 80000
  tasks: 2
actuals:
  tokens: 9065
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 5abfc8c7abac664fa682cc9aca9287b9a6649457
plan_head_after: 9d967781cb8acc667424a6c4918e6a102641fc8d

tech-stack:
  added: []
  patterns:
    - "A body that can never be erased is filtered by path from the root and by value shape, never by a list of key names"

key-files:
  created: []
  modified:
    - lib/gnet-exchange-log.ts
    - tests/gnet-exchange-log.test.ts
    - tests/gnet-exchange-writer.test.ts

key-decisions:
  - "A request without a booking keeps only listed paths in their shapes; addresses, flight fields, notes, person containers and unknown fields become [not stored] (provisional, owner review)"
  - "A numeric count is kept only below a million, so a phone number sent as a JSON number does not pass as a count"
  - "The transaction_id of a row without a booking (inbound or outbound) is stored only in id shape, else NULL"

patterns-established:
  - "A new key in GnetPayloadSchema fails tests/gnet-exchange-log.test.ts until it is added to UNLINKED_KNOWN_KEYS"

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "A request without a booking is stored as ids, codes, counts and times on listed paths; every other value is the marker"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-log.test.ts#scrubUnlinkedBody: the allow-list of a request (path and shape)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Our own answer, unknown key names and payloads of other shapes leave no typed text behind"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-log.test.ts#the allow-list of our own answer, key names, payloads that are not the shape of the schema"
        status: pass
    human_judgment: false
  - id: D3
    description: "The transaction_id column of a row without a booking holds an id or nothing; a linked row is stored as before"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-log.test.ts#safeExchangeId, the transaction id column"
        status: pass
      - kind: unit
        ref: "npx vitest run tests/gnet-exchange-writer.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "The owner accepts that a refused request no longer shows its address, flight or coordinates"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "A provisional data-protection choice; only the owner can accept the loss of evidence"

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 34: Strict allow-list for exchanges without a booking Summary

**SWR-01 closed: a request that never became a booking is now stored by path and value shape (ids, codes, counts, times), unknown key names are replaced, and its transaction_id column holds an id or nothing.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T19:11:42Z
- **Completed:** 2026-12-22T19:16:00Z
- **Tasks:** 2
- **Files modified:** 3

## Accomplishments

- The flat list of kept key names is gone. A value survives only when its path from the root is listed and it has the shape of that path.
- The review's probe values (street address, landmark with a phone, names in city, zip code and reservation number, `leadPassenger`, `traveler`) are all replaced.
- A key that is neither in the payload schema nor in our answers is stored as `[unknown key]`, so a surname or an e-mail used as a key leaves nothing.
- Rows with a booking are stored as before. Depth cap, size cap and the three markers are unchanged.

## Task Commits

1. **Task 1 (tracer): request side** - `e149298a` (test), `18d7ec0d` (security)
2. **Task 2: answer side, key names, transaction id** - `27507d74` (test), `9d967781` (security)

Tracer gate: the Task 1 verify was run again after its commit (282 of 282) before Task 2.

## Path tables and shapes, as written

Paths are written from the root; keys are compared in lower case without `_`, `-`, `.` and spaces; a list adds no path step. A container under a listed path gives only markers.

**Request (`UNLINKED_REQUEST_PATHS`, 21 paths)**

| Path | Shape |
|---|---|
| `transactionId`, `griddID` | id |
| `preferredVehicleType`, `reservationType`, `runType` | code |
| `totalTripDuration`, `passengerCount`, `luggageCount` | count |
| `affiliateReservation.requesterResNo`, `.providerResNo`, `.requesterId`, `.providerId` | id |
| `affiliateReservation.status`, `.action` | code |
| `account.accountNumber` | id |
| `locations.pickup.time`, `locations.dropOff.time`, `locations.stops.time` | time |
| `locations.pickup.locationType`, `locations.dropOff.locationType`, `locations.stops.locationType` | code |

**Answer (`UNLINKED_ANSWER_PATHS`)**

| Path | Shape |
|---|---|
| `success` | boolean |
| `message` | any text of ours, cleaned |
| `reservationId`, `transactionId` | id |
| `totalAmount` | finite number, or `^(?:\d+(?:\.\d{1,2})?)?$` |
| `currency` | code |

**Shapes**

- id (`isIdValue`): `^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$`, or a safe integer of 0 or more.
- code (`isCodeValue`): `^[A-Za-z0-9_-]{1,50}$`.
- count (`isCountValue`): a number with magnitude below 1 000 000, or `^\d{1,6}(?:\.\d{1,3})?$`.
- time (`isTimeValue`): `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?)?$`, or `^\d{2}:\d{2}(?::\d{2})?$`.

**Known key names (`UNLINKED_KNOWN_KEYS`), as written**

`griddID`, `transactionId`, `preferredVehicleType`, `locations`, `runType`, `totalTripDuration`, `notes`, `passengerCount`, `passengers`, `reservationType`, `luggageCount`, `specialInstructions`, `namesignInstructions`, `account`, `affiliateReservation`, `pickup`, `dropOff`, `stops`, `address`, `lat`, `lon`, `locationType`, `country`, `city`, `state`, `zipCode`, `landmark`, `time`, `flightInfo`, `airlineCode`, `flightNumber`, `context`, `message`, `firstName`, `middleName`, `lastName`, `email`, `phoneNumber`, `phones`, `number`, `type`, `commentsForDriver`, `commentsForDispatcher`, `accountName`, `accountNumber`, `callerName`, `requesterResNo`, `providerResNo`, `requesterId`, `providerId`, `status`, `action`, `success`, `reservationId`, `totalAmount`, `currency`, `error`

## Exports changed in lib/gnet-exchange-log.ts (for 100-35 and 100-36)

- **Removed:** `UNLINKED_KEEP_KEYS_REQUEST`, `UNLINKED_KEEP_KEYS_ANSWER`. No file in app/, components/, lib/ or tests/ imports them. The private `isPersonalKey` is gone too.
- **Added:** `UNKNOWN_KEY_PLACEHOLDER` (`[unknown key]`), `UNLINKED_REQUEST_PATHS`, `UNLINKED_ANSWER_PATHS`, `UNLINKED_KNOWN_KEYS`, `isIdValue`, `isCodeValue`, `isCountValue`, `isTimeValue`, `type ValueShape`, `safeExchangeId(value: unknown): string | null`.
- **Same signature, stricter result:** `scrubUnlinkedBody(value, side)`, `buildInboundRow`, `buildOutboundRow` (both builders now use `safeExchangeId` for the `transaction_id` of a row without a booking).
- The private `storedTransactionId` now takes `(id, bookingId)`; `storedBody` is unchanged.

## Tests and checks

- `npx vitest run` on the nine files of the plan plus `tests/admin-gnet-exchange-log.test.ts` (it also mentions the module): 10 files, 889 tests passed.
- After a test-only typing fix: `tests/gnet-exchange-log.test.ts` and `tests/gnet-exchange-writer.test.ts`, 379 passed.
- `npx tsc --noEmit`: 25 errors, the baseline; none in the files of this plan.
- ESLint on the module and the changed tests: clean.
- Nothing was run against a database or a browser.

**Test files whose expectations changed:** `tests/gnet-exchange-log.test.ts` (keep-list cases replaced by the allow-list tables; an unknown key of an outbound body is now the placeholder; hostile-shape cases nest under a known key and expect the placeholder for `__proto__`) and `tests/gnet-exchange-writer.test.ts` (one case added: the address is not stored, the account number is). No other test file needed a change.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] A numeric count is bounded**
- **Found during:** Task 1
- **Issue:** the contract says "a finite number" for a count, so a phone number sent as a JSON number (`passengerCount: 420777123456`) would stay for ever in a row without a booking.
- **Fix:** a number counts only with a magnitude below 1 000 000, the same range as the 6-digit text form.
- **Files modified:** lib/gnet-exchange-log.ts, tests/gnet-exchange-log.test.ts
- **Committed in:** `18d7ec0d`

**Total deviations:** 1 auto-fixed (missing safeguard). No scope change.

## TDD Gate Compliance

Each task has a `test(100-34)` commit with failing cases (82 and 53 failures) before its `security(100-34)` commit.

## Provisional owner choices

1. **Strict allow-list instead of "keeps addresses"** (replaces provisional choice 5 of plan 100-06). The office sees that a refused request had a pickup address, not what it was.
2. **The sender's account number is kept** for a request without a booking (plan 100-06 left it out).
3. **Flight number, airline, country and coordinates are not kept** for a request without a booking.
4. **Alternative not built:** keep the full body and blank rows without a booking by age (for example after 30 days). It keeps the street of a refused request readable for a while and needs a scheduled job.

No new sentence is shown on screen in this plan.

## Declared limits

- One bare word typed into a code field (for example a surname as run type) survives.
- An id-shaped text typed into an id field (for example a name written without spaces) survives.
- A phone number written as digits only in an id field survives: reservation numbers and ids are digits too.
- A code or id with a space or another sign is replaced, even when it is genuine (for example a vehicle type written "Business Sedan").
- A date and time with a zone but no seconds (`2099-05-10T23:30Z`) is replaced, although the Farm In route reads it.
- A row without a booking whose transaction id is not in id shape has `transaction_id` NULL, so it is not found by transaction id and does not appear in the evidence of a booking.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 100-36 uses `safeExchangeId` in the Farm In route for a payload that failed validation (SIN-05). The route is not changed here, so that key link is still open.
- 100-38 changes the admin sentence for `[not stored]`: `GnetExchangeList.tsx` still says "a passenger or contact value". `[unknown key]` can now appear in a stored body.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The four files and the four task commits exist.
