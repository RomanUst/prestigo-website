---
phase: 101-driver-gps-to-gnet
plan: 14
subsystem: security
tags: [gnet, driver-position, relay, security, exchange-log, tdd]

requires:
  - phase: 101-driver-gps-to-gnet
    provides: "101-02: public.driver_position_result; 101-04: recordPositionExchange; 101-03 and 101-13: sendPosition with its codes and the unauthorized fact"
provides:
  - "relayPosition: one bounded call that sends an accepted position, records its outcome as a code and writes at most the first delivery and the first refusal to the exchange log"
affects: [101-05, 101-07, 101-08, 101-10, 101-11]

actuals:
  tokens: 5711
  tasks: 2
  commits: 4
commits: 4
plan_head_before: dcd0e51680c955159fe669c5690f901ce327d985
plan_head_after: d3ea9401c9df12f108b2432ab271e51c4c969b82

tech-stack:
  added: []
  patterns:
    - "An rpc under a 2 second budget: a timer race for the caller and an abort signal of the same length for the database request"

key-files:
  created: []
  modified:
    - lib/gnet-position.ts
    - tests/gnet-position.test.ts

key-decisions:
  - "A delivery is recorded with http_401 only when GNet answered 401 AND a sign-in was made (orchestrator decision, cases a to d)"
  - "An exchange row needs an HTTP status of GNet and a first_delivered or first_refused answer"
  - "One log line per relay at most: codes and the booking id, also when a delivery could not be recorded"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "A delivered position is sent, recorded as a plain delivery and the first one written to the exchange log without a coordinate"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (relayPosition: a delivered position)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The four recording cases of a send that met a 401 or needed a sign-in"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (relayPosition: a delivered position, the four cases)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Each of the fifteen failure codes is recorded as that code with one code-only line; rows only for answers of GNet"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (relayPosition: a send that did not deliver)"
        status: pass
    human_judgment: false
  - id: D4
    description: "A failing database or log writer costs one fact and one line: no retry, no row, no sign-in, no rejection"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (relayPosition: a failing database or log)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The relay works against the real outcome function and the real location service"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "The database and GNet are doubles in every test. The function is not applied anywhere yet (plan 101-11) and no request was sent to GNet."

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 14: The relay of one position Summary

**`relayPosition` in `lib/gnet-position.ts` sends an accepted position, records what came of it as a code through `driver_position_result`, and writes at most the first delivery and the first refusal to the exchange log, without a coordinate. It never rejects and tries nothing again. Nothing calls it yet (plan 101-05).**

No request was sent to GNet and no database was touched: `fetch`, the service client and the exchange writer are doubles.

## Performance

- **Duration:** about 5 min
- **Completed:** 2026-12-22T23:44Z (project date 2026-12-23)
- **Tasks:** 2
- **Files modified:** 2

## Task Commits

1. **Task 1 (tracer): one delivered position** - `58d5e063` (test), `aeb4ecf9` (security)
2. **Task 2: every outcome and the failing parts** - `c4626506` (test), `d3ea9401` (security)

TDD: Task 1 RED was 8 failing of 182, Task 2 RED 35 failing of 231. The tracer gate (automated verify only) was re-run after `aeb4ecf9` and passed (247 tests) before Task 2.

## Signature (for plan 101-05)

```ts
export interface PositionRelayInput extends PositionSendInput {
  // transactionId, lat, lng, receivedAt, renewAllowed from PositionSendInput
  assignmentId: string
  bookingId: string
}
export async function relayPosition(input: PositionRelayInput): Promise<void>
```

Longest run: the send (8 s), the outcome write (2 s) and the log row (2 s), so 12 seconds.

## Result of the send -> what is recorded

| Result of sendPosition | `p_delivered` | `p_error` |
|------------------------|---------------|-----------|
| not delivered, `unauthorized` true (a) | false | `http_401` |
| delivered, `unauthorized` true, `renewed` true (b) | true | `http_401` |
| delivered, `unauthorized` true, `renewed` false (c) | true | NULL |
| delivered, `unauthorized` false (d) | true | NULL |
| not delivered, `unauthorized` false | false | the code of the send |

The rule is stated in the module comment under "WHAT THE RELAY RECORDS".

## When a log row is written

All three must hold: the send has an HTTP status (GNet answered), the outcome was recorded, and the database answered `first_delivered` or `first_refused` as `true`. So `slot_busy`, `slot_unavailable`, `token_wait`, `late`, `network`, `timeout`, `token` and `config` never write a row. At most one row per relay.

The row carries `bookingId`, `transactionId`, the wire time of `buildPositionWireBody`, and `startedAt`, `httpStatus`, `delivered` and `answerText` of the send.

## Log line format

One `console.error` line at most per relay; a recorded delivery writes none.

- `[gnet/position] not delivered code=<code> booking=<bookingId>`
- `[gnet/position] not delivered code=<code> record=<why> booking=<bookingId>` (the outcome was not recorded either)
- `[gnet/position] delivered, not recorded record=<why> booking=<bookingId>`

`<why>` is the database error code (for example `55P03` for a lock wait), `unknown`, `timeout`, `bad_answer` (any answer but `recorded`, `not_found` included) or `exception`.

The exchange writer keeps its own line for a failed insert (`[gnet/exchange-log] write failed code=...`).

## Provisional owner choices

- A delivery after a sign-in spent on a refused token is recorded with the code `http_401`, so the booking view can show http_401 next to a delivery that succeeded.
- A lost outcome write is not repeated: the delivery count and the first stamps miss that one position, and if it was the first, the next one of its kind gets the log row.
- A delivery whose outcome could not be recorded writes one line with the booking id.

No new on-screen sentence in this plan.

## Decisions Made

The orchestrator decision for this plan (cases a to d) replaces the plan's "renewed true" rule.

One narrow corner follows the flags rather than their cause: the cache is empty, the send signs in, GNet refuses that fresh token, and the repeat succeeds with a token renewed by someone else. `unauthorized` and `renewed` are both true, so it counts as case (b) and pauses the assignment for 15 minutes, although the sign-in was not spent on the refusal. The pause only withholds a sign-in, so this errs on the safe side.

## Deviations from Plan

**1. [Orchestrator decision] Recording rule by `unauthorized` and `renewed`**
- The plan records `http_401` for a delivery when `renewed` is true. Built as cases (a) to (d), each with a test.
- **Commits:** `58d5e063`, `aeb4ecf9`, `d3ea9401`

No auto-fixed issues.

## Verification

- `gnet-position`, `gnet-exchange-writer`, `gnet-token`, `driver-trip-test-mark`, `driver-trip-progress`: 5 files, 407 tests passed.
- `gnet-farmin`, `gnet-push-engine`, `migration-redefinition-guard`, `migration-122`: 4 files, 464 tests passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the two files. ESLint clean.
- `lib/gnet-token.ts`, `lib/gnet-client.ts`, `lib/gnet-push.ts`, `lib/gnet-exchange-writer.ts`, `lib/gnet-exchange-log.ts` and `tests/driver-trip-test-mark.test.tsx` are untouched. The relay names no shared token key and no `gps_` column.
- No case of plans 101-03 and 101-13 was edited.

## Known Stubs

None. `relayPosition` has no caller until plan 101-05, by design of the phase.

## Issues Encountered

None.

## User Setup Required

None.

## Next Phase Readiness

Ready for 101-05: the route calls `relayPosition` after its answer with the `assignment_id`, `booking_id`, `transaction_id` and `renew_allowed` of `driver_position_report`. The route imports `lib/gnet-position.ts` only, never the exchange writer.

STAT-08 is shared by several plans of this phase: it is not finished by this plan.

## Self-Check: PASSED

- Files present: lib/gnet-position.ts, tests/gnet-position.test.ts.
- Commits present: 58d5e063, aeb4ecf9, c4626506, d3ea9401.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*
