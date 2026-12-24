---
phase: 100-certification-tooling-evidence
plan: 36
subsystem: security
tags: [gap-closure, gnet, exchange-log, erasure, privacy, security, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-exchange-log.ts (100-06, 100-34, 100-35): redaction, scrub, safeExchangeId, redactText, row builders"
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-exchange-writer.ts (100-13, 100-14): inbound and outbound writers"
provides:
  - "An erased booking gets new exchange rows with scrubbed bodies, decided at write time (inbound and outbound)"
  - "The inbound read and insert are bounded to 2 seconds, like the outbound write"
  - "Values of our own four GNet credentials are replaced in every stored body and in the message"
  - "A payload that fails validation keeps an id-shaped transaction id"
affects: [100-38, 100-39, 100-27]

estimate:
  tokens: 85000
  tasks: 3
actuals:
  tokens: 10943
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 04045e95bc9146c47d9794bba23343f5468c7530
plan_head_after: 407925830c4f2bb87c374b256f7ca86702a674a3

tech-stack:
  added: []
  patterns:
    - "A privacy decision that needs the database is taken at write time, off the answer path, and fails closed with a code-only log line"
    - "The pure module takes what it cannot find out (erased flag, secret values) as builder options"

key-files:
  created: []
  modified:
    - lib/gnet-exchange-writer.ts
    - lib/gnet-exchange-log.ts
    - app/api/gnet/farmin/route.ts
    - tests/gnet-exchange-writer.test.ts
    - tests/gnet-exchange-log.test.ts
    - tests/gnet-farmin.test.ts

key-decisions:
  - "When bookings.anonymised_at cannot be read, the bodies of the exchange row are scrubbed (fail closed, provisional)"
  - "A row of an erased booking keeps its booking link and the booking's transaction id; only the bodies are scrubbed"
  - "Our own credential values of 8 characters or more are replaced by exact, case-sensitive match, in bodies and in the message"

patterns-established:
  - "A writer test double answers per table: bookings for the erased read, gnet_exchange_log for the insert"

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "A late request or push for an erased booking is stored without personal data and keeps its link"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-writer.test.ts#recordInboundExchange: the booking is asked whether it is erased"
        status: pass
      - kind: unit
        ref: "tests/gnet-exchange-writer.test.ts#recordOutboundExchanges: an erased booking (plan 100-36, SWR-02)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Both writes, their read included, are given up after 2 seconds with one log line"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-writer.test.ts#recordInboundExchange: the read and the insert share 2 seconds (SIN-03)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Our own GNet credential values are never stored in a body or in the message"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-writer.test.ts#our own credential values never reach a stored body"
        status: pass
      - kind: unit
        ref: "tests/gnet-exchange-log.test.ts#the secrets option of the row builders"
        status: pass
    human_judgment: false
  - id: D4
    description: "An invalid request about a known reservation is handed to the writer with its transaction id; no answer changed"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-farmin.test.ts"
        status: pass
    human_judgment: false
  - id: D5
    description: "On production the erased read works: a live exchange of a normal booking keeps its bodies and the log has no erased_check line"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "The read has only run against a test double; a wrong name or a missing right would show only on production"
  - id: D6
    description: "The owner accepts scrubbing when the erased flag cannot be read"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "A provisional data-protection choice that trades evidence for protection"

duration: 8min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 36: Writers of the exchange log after an erasure Summary

**The exchange-log writers now ask at write time whether the booking is erased and scrub its bodies, bound the inbound write to 2 seconds, replace our own GNet credential values, and keep the safe transaction id of a refused payload.**

## Performance

- **Duration:** about 8 min
- **Started:** 2026-12-22T19:34:00Z
- **Completed:** 2026-12-22T19:42:13Z
- **Tasks:** 3
- **Files modified:** 6

## Accomplishments

- SWR-02: a late NEW, UPDATE, CANCEL or push for an erased booking is stored like a row without a booking. The booking link, transaction id, time, direction, kind and HTTP status stay.
- SIN-03: the flag read and the insert share one 2-second budget, inbound and outbound.
- SIN-01 (value half): the writer reads the four credential values and passes them to the builders.
- SIN-05: the Farm In route takes an id-shaped transaction id from the parsed JSON before the schema check.
- The Farm In answer is neither delayed nor changed. The inbound read runs inside `after()`, after the answer. `lib/gnet-push.ts` was not edited.

## Task Commits

1. **Task 1 (tracer): erased booking and bounded inbound write** - `0319557c` (test), `7413c7c4` (security)
2. **Task 2: outbound erased check and own values** - `badf4a36` (test), `55961757` (security)
3. **Task 3: transaction id of a refused payload** - `0b0f6cf1` (test), `40792583` (security)

Tracer gate: the Task 1 verify was run again after its commit (836 of 836) before Task 2.

## Environment values

Read by the writer at call time, values never written here: `GNET_WEBHOOK_KEY`, `GNET_WEBHOOK_SECRET`, `GNET_UID`, `GNET_PW`.

## Log lines

- `[gnet/exchange-log] erased_check failed code=<database code | unknown | exception>` - new; the flag read failed, the bodies were scrubbed. A missing booking row logs nothing.
- `[gnet/exchange-log] write failed code=<...>` - unchanged; `timeout` can now also come from the inbound writer.

## Interface changes

- `buildInboundRow(trace, answer, options?)` and `buildOutboundRow(input, options?)` with the new type `ExchangeRowOptions = { scrub?: boolean; secrets?: readonly string[] }`.
- `redactText(text, secrets?)` and `redactCredentials(value, secrets?)`. Without the new argument all behave as before.

## Tests and checks

- All 42 test files that mention the module, its writer, the push engine, the client or the route: 2407 passed, 2 failed (the two known cancel-dialog cases of `tests/BookingsTable.test.tsx`).
- `npx tsc --noEmit`: 25 errors, the baseline; none in the files of this plan.
- `npx eslint --quiet` on the changed files: clean.
- `lib/gnet-exchange-log.ts` has no `process.env` (grep count 0).
- **No live call to GNet and no database were used.**

**Expectations that changed on purpose:** one existing case of `tests/gnet-farmin.test.ts` now expects `transactionId: 'tx-only'` in the trace of a refused payload (the answer is the same); two cases of `tests/gnet-exchange-writer.test.ts` now expect the `bookings` read before the insert.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Our own values are also replaced in the message, in key names and in numbers**
- **Found during:** Task 2
- **Issue:** the plan names stored bodies. Our own answer message repeats partner input (for example the vehicle type) and is stored in its own column too; a key name or a numeric password would also pass.
- **Fix:** the same exact replacement runs on the inbound message and on key names; a number that writes out a listed value is replaced.
- **Files modified:** lib/gnet-exchange-log.ts, tests/gnet-exchange-log.test.ts
- **Committed in:** `55961757`

**Total deviations:** 1 auto-fixed (missing safeguard). No file outside the plan's list.

## TDD Gate Compliance

Each task has a `test(100-36)` commit with failing cases (14, 15 and 3 failures) before its `security(100-36)` commit.

## Provisional owner choices

1. **Fail closed** when the erased flag cannot be read: the bodies are scrubbed, not kept. The alternative (keep the full body on a failed read) favours evidence over data protection.

No new sentence is shown on screen in this plan.

## Declared limits

- **Window between the read and the insert:** an erasure that commits in those milliseconds leaves that one row with full bodies. Erasure is an admin-confirmed job and can be run again.
- **A credential value shorter than 8 characters is not replaced.**
- A value is matched exactly and case-sensitively. Another form of it stays: URL-encoded, Base64 (a `Basic` header is caught by the older scheme rule), escaped inside a cut JSON text, or cut in two.
- A credential that is an ordinary word of 8 characters or more is replaced wherever that word stands.
- The `transaction_id` column is not searched for our values.
- A write given up after 2 seconds may still land later, or be lost when the platform stops the invocation. A flag read that fails after the budget adds its `erased_check` line to the `timeout` line.

## Issues Encountered

Three test-side mistakes found during the red and green runs (a mock timer started too early; a sample value and a sample key that the key filter redacts by name). Fixed in the tests; no code change was needed.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **100-27 (deploy-day check):** look at one live exchange of a normal booking (bodies present) and at the function log for `erased_check`.
- **100-38 / 100-39:** a row of an erased booking written after the erasure shows `[not stored]` and `[unknown key]` in its bodies; the admin sentence about `[not stored]` should also hold for that case. A refused request of a known reservation now appears in its evidence, without a booking link and scrubbed.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The six changed files and the six task commits exist.
