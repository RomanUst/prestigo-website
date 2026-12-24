---
phase: 101-driver-gps-to-gnet
plan: 17
subsystem: security
tags: [gnet, driver-position, route, security, body-cap, gap-closure, tdd]

requires:
  - phase: 101-driver-gps-to-gnet
    provides: "101-05: POST /api/driver/trip/[token]/position; 101-14 and 101-16: relayPosition"
provides:
  - "The position body is counted while it is read: 413 past 1000 bytes, 408 after 2 seconds, with or without a content-length header"
  - "A position is relayed only when the gate's accepted answer carries its three ids as non-empty strings"
affects: [101-18, 101-19, 101-23]

actuals:
  tokens: 2893
  tasks: 2
  commits: 4
commits: 4
plan_head_before: b014bacf592b6437001def1161827bd7978b024d
plan_head_after: db399939159054bbe01f7a69ab5525556cefadf1

tech-stack:
  added: []
  patterns:
    - "A token route that reads an anonymous body through a counting reader with its own time budget, inside the route"

key-files:
  created: []
  modified:
    - "app/api/driver/trip/[token]/position/route.ts"
    - tests/driver-trip-position.test.ts

key-decisions:
  - "A missing or unreadable content-length is not refused (no 411): the counted read bounds every request (orchestrator decision, overrides the plan)"
  - "An accepted position without assignment_id, booking_id and transaction_id is answered unavailable, nothing is relayed, one bad_answer log line"

requirements-completed: []

coverage:
  - id: D1
    description: "The position body is never read past the piece that crosses 1000 bytes, whatever the header says or without one"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-trip-position.test.ts (the body is counted while it is read)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A body that has not arrived after 2 seconds is answered 408 and its read is cancelled"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-trip-position.test.ts#gives a body that never ends 2 seconds, not less"
        status: pass
    human_judgment: false
  - id: D3
    description: "An accepted answer without its three ids relays nothing and tells the phone to stop"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/driver-trip-position.test.ts (an accepted answer must name its assignment, booking and reservation)"
        status: pass
    human_judgment: false
  - id: D4
    description: "On the deployed host a real phone's position arrives within the budget and is answered 200"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "The body stream of the hosting platform and a real mobile network are not reachable from a test; nothing was deployed and no dev server ran."

duration: 3min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 17: Body cap and gate ids of the position route Summary

**The position route now reads its body through a counting reader (413 past 1000 bytes, 408 after 2 seconds, header or no header) and relays an accepted position only when the gate names the assignment, the booking and the reservation.**

No request was sent to GNet and no database was reached: `fetch`, the service client, the limiter and the exchange writer are doubles.

## Performance

- **Duration:** about 3 min from the first guard run to the last code commit (reading before it is not counted)
- **Started:** 2026-12-23T01:37:08Z
- **Completed:** 2026-12-23T01:39:23Z
- **Tasks:** 2
- **Files modified:** 2

## Task Commits

1. **Task 1 (tracer): the body is counted while it is read** - `922f569c` (test), `14d0c319` (security)
2. **Task 2: the gate's ids are checked before a relay** - `de1f0f11` (test), `db399939` (security)

TDD: Task 1 RED was 12 failing of 111, Task 2 RED 12 failing of 126 (the twelve broken-id rows). The tracer check (automated verify only) passed before Task 2.

## Answers of the route

Only the rows marked new or changed differ from 101-05-SUMMARY.

| When | HTTP | Body |
|------|------|------|
| declared body over 1000 bytes (unread) | 413 | `{error: 'Payload too large'}` |
| **new:** the read passes 1000 bytes, whatever was declared | 413 | `{error: 'Payload too large'}` |
| **new:** the body has not arrived after 2000 ms | 408 | `{error: 'Request timeout'}` |
| body not JSON, no body, or a read that breaks off | 400 | `{error: 'Invalid JSON'}` |
| body refused by the schema; gate `refused` / `bad_kind` | 400 | `{error: 'Invalid payload'}` |
| switch off; function not live | 200 | `{status: 'unavailable'}` |
| **new:** accepted position without one of its three ids (missing, empty, null or not a text) | 200 | `{status: 'unavailable'}` |
| gate `accepted` with the ids, gate `noted` | 200 | `{status: 'accepted'}` |
| gate `wait`, lock wait, database over its budget | 200 | `{status: 'wait'}` |
| gate `closed` | 200 | `{status: 'closed'}` |
| `refused` / `not_driver`; token not a uuid | 400 | `{error: 'invalid_token'}` |
| over the limit | 429 | `{error: 'Too many requests'}` |
| any other database error or unknown gate answer | 500 | `{error: 'update_failed'}` |

There is no 411 answer. A state report needs no ids and is answered as before.

## Order of the route

1. arrival time taken
2. declared length above 1000: 413
3. switch
4. limiter (1.5 s, fail-open)
5. token is a uuid
6. body, counted (413, 408), then JSON
7. strict schema
8. `driver_position_report` (2 s)
9. on an accepted position: the three ids, then `after(() => relayPosition(...))`
10. answer

## What the cap holds, exactly

The read stops at the first piece that takes the total past 1000 bytes and cancels the stream. So the route keeps at most 1000 bytes of text; the one piece that crosses the line has already arrived, and its size is set by the platform. In the test, with pieces of 400 bytes, 1200 bytes were pulled from a 40 000 byte body.

## Tests changed deliberately

- The helper `post` of `tests/driver-trip-position.test.ts` now passes a stream body through as it is and sets `duplex: 'half'`. It adds **no** content-length header (the plan wanted one; without the 411 rule it is not needed). So the existing cases now run as requests that declare no length.
- No existing case changed its expectation or its input.

## Decisions Made

- No 411 (see Deviations).
- A stream that errors during the read is answered `Invalid JSON`, as the old `request.json()` did.
- The cancel of the reader is not awaited, so a cancel that never settles cannot hold the answer.

## Deviations from Plan

### 1. [Orchestrator decision] No 411 for a missing or unreadable content-length

- **Plan:** decision 1, must-have 1 and the Task 1 behaviour: a request without a plain content-length is refused with 411 `Length required` before anything else.
- **Done instead:** nothing is refused for the header's absence or form. A declared length above 1000 is refused at once; every request is then read through the counting reader (413 at 1000 bytes, 408 at 2 seconds).
- **Why:** it cannot be proven here that the platform hands the phone's content-length to the function, and a wrong guess would refuse every position.
- **Cost:** a request without the header costs at most 1000 bytes and 2 seconds, after the limiter and token checks.
- **Plan checks that no longer apply:** `grep -q "Length required"` in the verify of Task 1, the `contains: "Length required"` entries and the key link with pattern `411`. All other commands of the plan passed.
- **Tests adapted:** a request without the header and a small valid body is accepted; a large one is refused 413 after the crossing piece; the six unreadable header values refuse nothing by themselves.
- **Commits:** `922f569c`, `14d0c319`

**Total deviations:** 1 (directed by the orchestrator). **Impact:** the gap S-WR-01 is closed by the counter alone; the disposition's "Require the header (411)" is not implemented.

## Verification

- `driver-trip-position`, `driver-trip-test-mark`, `driver-cabinet-security`, `gnet-position`, and the five admin test files that mention `request-guards`: 9 files, 603 tests passed. After the last comment edit the first three ran again: 166 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the files of this plan. ESLint clean on both files.
- No commit of this plan touches `lib/request-guards.ts`, the sender, the rules, the limiter, a GNet status module or the step route.
- Project quality gate (`verify` skill, scoped to this plan): PASS before the first code commit.

## Provisional owner choices

- A request that declares no length is accepted and counted while it is read (not refused).
- The body has 2 seconds to arrive.
- A gate answer without its ids stops sharing for the page load.

No new on-screen sentence in this plan.

## For plan 101-23

Deploy-day check, in owner words: "During the test trip, open the request log of the hosting and look at the first position the phone sends (the path ending in /position). It must be answered 200. An answer 408 means the position did not arrive within 2 seconds; 413 means it was larger than expected. Tell us which one you see."

- There is **no 411 check**: the route never answers 411. The verify command of 101-23-PLAN.md greps the owner page for `411` and needs to change with this.

## Issues Encountered

- 101-19-PLAN.md lists 411 among the statuses the phone treats as a refused send. The route never sends it; a phone-side test of it is harmless.
- A state report answered 408 is read by the phone as `skipped`. The re-send rule of C-WR-01 names fetch failure, 5xx, abort and 429, so plan 101-18 or 101-19 should decide whether 408 belongs there.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

Ready for 101-18. STAT-08 is shared by several plans of this phase and is not marked complete.

## Self-Check: PASSED

- Files present: the route and `tests/driver-trip-position.test.ts`.
- Commits present: `922f569c`, `14d0c319`, `de1f0f11`, `db399939`.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*
