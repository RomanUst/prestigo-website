---
phase: 101-driver-gps-to-gnet
plan: 04
subsystem: security
tags: [gnet, exchange-log, driver-position, security, privacy, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-exchange-log.ts (row builders, markers, redaction) and lib/gnet-exchange-writer.ts (bounded insert)"
provides:
  - "Outbound exchange kind position_push, label 'Driver position'"
  - "buildPositionRow and PositionExchangeInput: a row of one position call that cannot hold a coordinate"
  - "recordPositionExchange: one bounded, never rejecting insert of that row"
affects: [101-14, 101-10, 101-11]

actuals:
  tokens: 3993
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 115b1ce5bf3fce20f71f043a3cb6a626c4586b05
plan_head_after: 1398ce039a387f6abece5f96c9343879ea59799d

tech-stack:
  added: []
  patterns:
    - "A value that must never be stored has no parameter in the row builder, so it cannot reach the row"
    - "Text from outside is stored through a keep-list of key and value form, not scrubbed by key names"

key-files:
  created: []
  modified:
    - lib/gnet-exchange-log.ts
    - lib/gnet-exchange-writer.ts
    - tests/gnet-exchange-log.test.ts
    - tests/gnet-exchange-writer.test.ts

key-decisions:
  - "Of GNet's answer to a position only status (one code word) and error (cleaned, decimal numbers masked, 200 characters) are stored; an unknown key loses its name too, because a name can hold a number (provisional)"
  - "A position row is written without an erased-booking read: it holds no personal data whatever the booking's state (provisional)"
  - "The error text is masked before it is cut, so a cut cannot leave the front part of a number"

patterns-established:
  - "position_push is the one outbound kind with no ledger row; outboundExchangeKind still answers status_push and status_update only"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "A position row holds the transaction id, the wire time and the marker in place of both coordinates; the builder has no coordinate input"
    requirement: STAT-08
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-log.test.ts#buildPositionRow: one call to the location service, without the position"
        status: pass
    human_judgment: false
  - id: D2
    description: "Of GNet's answer only a status word and a short reason without decimal numbers are kept"
    requirement: STAT-08
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-log.test.ts#buildPositionRow: what stays of GNet's answer"
        status: pass
    human_judgment: false
  - id: D3
    description: "The writer inserts one row, settles within 2 seconds, never rejects, schedules no after() and reads no booking"
    requirement: STAT-08
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-writer.test.ts#recordPositionExchange: bounded, never rejecting and nothing else touched"
        status: pass
    human_judgment: false
  - id: D4
    description: "The owner accepts the label and the three message texts of a position row in the office view"
    requirement: STAT-08
    verification: []
    human_judgment: true
    rationale: "Provisional owner copy; only the owner can accept the wording"

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 101 Plan 04: Masked exchange-log row for a driver position Summary

**The GNet exchange log has a new outbound kind, `position_push`: a pure builder that takes no coordinate, a two-key keep-list for GNet's answer, and a 2-second writer that never rejects. Nothing calls it yet (plan 101-14 does).**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-22T23:35:19Z
- **Tasks:** 2
- **Files modified:** 4 (no migration, no new package)

## Task Commits

1. **Task 1 (tracer): kind, builder, writer** - `dd7b9ce8` (test), `4f916f98` (security)
2. **Task 2: keep-list and bounds** - `7135a3d9` (test), `1398ce03` (security)

The tracer gate (automated verify only) was re-run after `4f916f98` and passed (537 tests) before Task 2.

## Signatures (for plan 101-14)

```ts
// lib/gnet-exchange-log.ts (pure)
export type PositionExchangeInput = {
  bookingId: string
  transactionId: string
  locationDateTime: string   // the time that went on the wire: YYYY-MM-DDTHH:MM:SSZ
  startedAt: Date            // when the send started
  httpStatus: number | null  // null when the request got no answer
  ok: boolean
  answerText: string | null
}
export function buildPositionRow(
  input: PositionExchangeInput,
  options: Pick<ExchangeRowOptions, 'secrets'> = {},
): ExchangeLogInsert

// lib/gnet-exchange-writer.ts
export async function recordPositionExchange(input: PositionExchangeInput): Promise<void>
```

For 101-14: `locationDateTime` is the one of `buildPositionWireBody(input)`; `startedAt`, `httpStatus`, `ok` and `answerText` are `startedAt`, `httpStatus`, `delivered` and `answerText` of the send result. The sender already takes the GNet token out of `answerText`; the writer replaces the four values of our own credentials.

## What is stored

- **Row:** `direction: 'out'`, `kind: 'position_push'`, `booking_id`, `transaction_id`, `http_status`, `success` = `ok`, `created_at` = `startedAt`.
- **Request body, exactly:** `{ "transactionId": "<id>", "latitude": "[redacted]", "longitude": "[redacted]", "locationDateTime": "<YYYY-MM-DDTHH:MM:SSZ>" }`. A time of another form is `[not stored]`.
- **Message:** `POSITION OK` (ok), `POSITION Failed` (a status, not ok), `POSITION No answer` (no status).

**Keep-list of the answer** (after the module's own parse and credential redaction):

| Key | Stored when | Otherwise |
|-----|-------------|-----------|
| `status` | one code word (letters, digits, `_`, `-`, at most 50) | `[not stored]` |
| `error` | a text: credential pairs redacted, every decimal number (dot or comma) replaced by `[redacted]`, then cut to 200 characters | `[not stored]` |
| any other key | never | stored once as `"[unknown key]": "[not stored]"` |

An answer that is not a JSON object is `[not stored]`; no answer, an empty one or `null` is NULL.

**Limit of the number rule:** a place written in GNet's `error` text without a decimal point or comma (degrees and minutes, or a whole number of micro-degrees) would be kept. GNet's documented error texts hold no position.

## Provisional owner copy

- Label of the kind: `Driver position`.
- Messages: `POSITION OK`, `POSITION Failed`, `POSITION No answer`.

## Provisional owner choices

- No erased-booking read for this kind: a position row of an erased booking still shows its transaction id and GNet's reason.
- Decimal numbers in GNet's error text are masked, also ones that are not coordinates (a version number, for example).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] The kept error text also goes through `redactText`**
- **Found during:** Task 2
- **Issue:** the redaction of a parsed JSON answer does not look for `name=value` credential pairs inside a text; only the text-answer path does.
- **Fix:** `redactText` runs on the kept error text before the number rule.
- **Files modified:** lib/gnet-exchange-log.ts
- **Verification:** `tests/gnet-exchange-log.test.ts` (a written-out password in the error is replaced)
- **Committed in:** `1398ce03`

**Total deviations:** 1 auto-fixed (1 missing critical). No scope change.

## Verification

- 14 test files, 1515 tests passed: the ten of the plan's verify plus `gnet-position`, `gnet-push`, `gnet-push-deliver` and `migration-123`.
- `npx tsc --noEmit`: 25 errors before and after (all in tests/), none in the two modules.
- `npx eslint --quiet` on the four files: clean.
- `from('gnet_exchange_log')` occurs once in the writer.

## Known Stubs

None. `recordPositionExchange` has no caller until plan 101-14, by design of the phase.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for 101-14 (the relay writes the first delivered and the first refused position through `recordPositionExchange`). The column accepts the new kind already (migration 107); no schema change.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-22*

## Self-Check: PASSED
