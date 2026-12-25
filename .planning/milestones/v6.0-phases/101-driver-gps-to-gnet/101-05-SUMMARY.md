---
phase: 101-driver-gps-to-gnet
plan: 05
subsystem: security
tags: [gnet, driver-position, route, security, rate-limit, tdd]

requires:
  - phase: 101-driver-gps-to-gnet
    provides: "101-01: public.driver_position_report; 101-03: the switch and the strict body schema; 101-14: relayPosition"
provides:
  - "POST /api/driver/trip/[token]/position: guards, one database call, a one-word answer, the relay after the answer"
  - "limiter key /api/driver/trip/position, 30 a minute per IP"
affects: [101-06, 101-10, 101-11]

actuals:
  tokens: 8528
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 9d426d7f1b9324a5010261d6565acabd4bc83c83
plan_head_after: b0a596194583e11371597159de562bf1ec19addb

tech-stack:
  added: []
  patterns:
    - "A token route that answers before it calls a partner: the call runs in after(), on an accepted answer only"

key-files:
  created:
    - "app/api/driver/trip/[token]/position/route.ts"
    - tests/driver-trip-position.test.ts
  modified:
    - lib/rate-limit.ts
    - tests/driver-trip-test-mark.test.tsx

key-decisions:
  - "Only the status word of the gate reaches the phone; an unknown gate answer is 500 update_failed"
  - "A database call over its 2 second budget answers wait and writes one code line; a lock wait (55P03) and a function that is not live write none"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "An accepted position is answered accepted at once and relayed after the answer with the arrival time"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-trip-position.test.ts (one accepted position: answered at once, relayed after the answer)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Switch off, limiter, token and strict body guards; limiter and database fail open towards the driver"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-trip-position.test.ts (the guards in front of the gate; a database that fails or is slow)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every gate answer has its HTTP form; no coordinate, id or reason in an answer or a log line"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-trip-position.test.ts (what the gate answers, as the phone is told)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The step route and the position modules stay apart; the driver code reaches the log writer only on two write-only paths"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-trip-position.test.ts (source gates); tests/driver-trip-test-mark.test.tsx (two write-only paths)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The route works on the deployed host: after() runs the relay, the real gate answers, the real limiter counts"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "Database, limiter and GNet are doubles in every test; migration 123 is not applied and no dev server or deployment was used (plans 101-11 and 101-12)."

duration: 8min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 05: The position route Summary

**`POST /api/driver/trip/[token]/position` guards the request, asks `driver_position_report` once, answers the phone with one word and only then relays an accepted position through `relayPosition`; with the switch off or before migration 123 it answers `unavailable` and does nothing else.**

No request was sent to GNet and no database was touched: `fetch`, the service client, the limiter and the exchange writer are doubles.

## Performance

- **Duration:** about 8 min
- **Started:** 2026-12-22T23:45:06Z
- **Completed:** 2026-12-22T23:53Z (project date 2026-12-23)
- **Tasks:** 2
- **Files:** 4 (2 new, 2 changed)

## Task Commits

1. **Task 1 (tracer): one accepted position** - `1210ecc8` (test), `3b0cd983` (security)
2. **Task 2: guards and every answer** - `fa2ae44c` (test), `b0a59619` (security)

TDD: Task 1 RED was 8 failing (7 route cases and the rewritten static case), Task 2 RED 39 failing of 94. The rewritten static case went into the security commit of Task 1, with the route, as the plan asks. The tracer gate (automated verify only) passed before Task 2.

## Request shapes (for plan 101-06)

`POST /api/driver/trip/<trip token>/position`, JSON, at most 1000 bytes. Exactly one of:

| Shape | Fields |
|-------|--------|
| position | `lat` (-90..90, not 0), `lng` (-180..180, not 0), `accuracy` (0..1000 m), `ageMs` (integer 0..60000) |
| state report | `state`: `denied` or `unavailable` |

No other key is accepted. `ageMs` must be an integer and a fix coarser than 1000 m is refused with 400, so the phone filters with `isUsableFix` and rounds the age before it sends.

## Answers

| When | HTTP | Body |
|------|------|------|
| gate `accepted`, gate `noted` | 200 | `{status: 'accepted'}` |
| gate `wait` (EN_ROUTE pending, paced), lock wait 55P03, database call aborted or over 2 s | 200 | `{status: 'wait'}` |
| gate `closed` (any reason) | 200 | `{status: 'closed'}` |
| switch off; function not live (`PGRST202`, `42883`) | 200 | `{status: 'unavailable'}` |
| gate `refused` / `not_driver`; token not a uuid | 400 | `{error: 'invalid_token'}` |
| body not JSON | 400 | `{error: 'Invalid JSON'}` |
| body refused by the schema; gate `refused` / `bad_kind` | 400 | `{error: 'Invalid payload'}` |
| declared body over 1000 bytes | 413 | `{error: 'Payload too large'}` |
| over the limit | 429 | `{error: 'Too many requests'}` |
| any other database error, a thrown call, an unknown gate answer | 500 | `{error: 'update_failed'}` |

A state report is answered `accepted` when the gate says `noted`; the phone reads it as "heard" and nothing more. `accepted` for a position means this server took it, not that GNet received it.

## Order of the guards

1. arrival time taken
2. body cap (1000 bytes, by the declared length)
3. switch
4. limiter (`/api/driver/trip/position`, client IP, 1.5 s, fail-open)
5. token is a uuid
6. body is JSON and one of the two shapes
7. `driver_position_report` (2 s, abort signal)
8. on `accepted` of a position: `after(() => relayPosition(...))`
9. answer

## Log lines of the route

A tag and a code, nothing else:

- `[driver/position] report failed code=<database code | unknown | exception | timeout | bad_answer>`
- `[driver/position] schedule failed`

The relay and the exchange writer keep their own lines (101-14, 101-04).

## Deploy order (for plan 101-11)

- Switch off (`GNET_POSITION_SHARING` anything but `on`): 200 `unavailable` after the body cap. No Upstash command, no database call, no request to GNet.
- Switch on before migration 123: 200 `unavailable`. Each request still costs the limiter check and one refused database call.
- So the code may be deployed before the migration and before the switch.

## Verification

- `driver-trip-position`, `driver-trip-progress`, `driver-stop-marks`, `driver-trip-test-mark`, `rate-limit`, `next-config-headers`, `gnet-position`: 7 files, 528 tests passed.
- Every test file that mentions `rate-limit`: 57 files, 1993 passed, 10 skipped, 5 todo.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the files of this plan. ESLint clean on the route, `lib/rate-limit.ts` and the new test.
- No commit of this plan and no uncommitted edit touches the step route, `lib/driver-trip-step.ts`, `next.config.ts`, `middleware.ts`, `lib/gnet-token.ts` or `lib/gnet-position.ts`.

## Provisional owner choices

- 30 requests a minute per IP under the route's own key.
- The limiter has 1.5 seconds, then the request is let through.
- The database call has 2 seconds and an abort signal, then the phone is told `wait`.
- `maxDuration` is 20 seconds.

No new on-screen sentence in this plan.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

- The body cap is the project's `enforceMaxBody`, which reads the declared `content-length` only. A body without that header is not stopped by size; the strict schema still refuses anything but the two shapes. Nothing was changed.

## Known Stubs

None.

## User Setup Required

None in this plan. The switch and the live apply stay with plans 101-11 and 101-12.

## Next Phase Readiness

Ready for 101-06 (the phone). STAT-08 is shared by several plans of this phase: it is not finished by this plan.

## Self-Check: PASSED

- Files present: the route, `tests/driver-trip-position.test.ts`, `lib/rate-limit.ts`, `tests/driver-trip-test-mark.test.tsx`.
- Commits present: `1210ecc8`, `3b0cd983`, `fa2ae44c`, `b0a59619`.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*
