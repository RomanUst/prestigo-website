---
phase: 100-certification-tooling-evidence
plan: 13
subsystem: security
tags: [gnet, farm-in, exchange-log, security, after, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-exchange-log.ts (100-06): newFarmInTrace, buildInboundRow, redaction, scrub and size cap"
  - phase: 95-reliable-intake-partner-mapping
    provides: gnet_exchange_log (migration 107, live, empty before this code)
provides:
  - "lib/gnet-exchange-writer.ts: recordInboundExchange, the server writer of inbound exchange rows"
  - "Farm In POST is a wrapper around handleFarmIn(req, trace): one row per authenticated request"
affects: [100-14, 100-19, 100-20, 100-22, 100-26, 100-27]

estimate:
  tokens: 80000
  tasks: 3
actuals:
  tokens: 7872
  tasks: 3
  commits: 5
commits: 5
plan_head_before: f320bee58619b3c50100518e5906c32934176f09
plan_head_after: a430d997ed348c4e13047dc6c9f420d81a42606d

tech-stack:
  added: []
  patterns:
    - "A writer module owns its after(), service client and try/catch; callers hand over facts and never schedule the write"
    - "Capture by wrapper: the handler only fills a trace, so no return point knows about the log"

key-files:
  created:
    - lib/gnet-exchange-writer.ts
    - tests/gnet-exchange-writer.test.ts
  modified:
    - app/api/gnet/farmin/route.ts
    - tests/gnet-farmin.test.ts

key-decisions:
  - "The trace kind follows the branch order of the handler: CANCEL first, then QUOTE, then UPDATE, else NEW"
  - "An answer that cannot be copied or read writes no row (code-only log line); an answer that is not JSON gives a row without an answer body"
  - "No extra lookup for the log: an UPDATE refused before the stored booking is read keeps its transaction id only"

patterns-established:
  - "Route tests mock @/lib/gnet-exchange-writer, so the route's own after() counts stay exact"

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "One request and its answer become one row after the answer, and nothing in the writer can throw into the request"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-exchange-writer.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every authenticated NEW, UPDATE, CANCEL, QUOTE and invalid request is handed to the writer with its kind, transaction id and booking id; 401, 413 and GET are not"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#exchange record: the wrapper, what each request leaves"
        status: pass
    human_judgment: false
  - id: D3
    description: "No answer of the route changed, also when the recorder throws"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-farmin.test.ts (every earlier case unchanged)"
        status: pass
    human_judgment: false
  - id: D4
    description: "A real request on production leaves a row in gnet_exchange_log"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "The insert has only run against a test double; no database is available to the executor"

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 13: Inbound exchange record Summary

**Every authenticated Farm In request now leaves one gnet_exchange_log row with the request and our answer, written after the answer by a new writer module, with no change to any answer of the route.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T05:50:31Z
- **Completed:** 2026-12-22T05:54:37Z
- **Tasks:** 3
- **Files:** 4 (2 created, 2 modified)

## Accomplishments

- `lib/gnet-exchange-writer.ts` records one inbound exchange after the answer and never throws into its caller.
- The Farm In `POST` is a thin wrapper around `handleFarmIn(req, trace)` and returns the handler's own `Response` object.
- Each path of the route has a test for what it records; the unauthenticated paths and `GET` record nothing.

**No answer of the route changed:** no return statement, answer text, status or header was edited, and every earlier case of `tests/gnet-farmin.test.ts` passes unchanged, including the exact `after()` counts.

## Task Commits

1. **Task 1 (tracer): writer** - `8fbed374` (test), `68440af1` (security)
2. **Task 2: route wrapper** - `fd731b97` (test), `f223e8d8` (security)
3. **Task 3: cases per request kind** - `a430d997` (test)

Tracer gate: the Task 1 verify was re-run after its commit (189 of 189 passed) before the expansion tasks.

## Signature

```ts
// lib/gnet-exchange-writer.ts
export function recordInboundExchange(trace: FarmInTrace, res: Response | null): void
```

`res` is null when the handler threw (row: http 500, message `exception`). The only log line is `[gnet/exchange-log] write failed code=<code>`, where the code is the database error code, `unknown`, `exception` or `schedule`.

## Trace fields and where each is set

| Field | Set in app/api/gnet/farmin/route.ts |
|---|---|
| `receivedAt` | `newFarmInTrace()` at the start of `POST` |
| `authenticated` | in `handleFarmIn`, right after Basic Auth passed |
| `requestBody` | after `stripUnsafeText(await req.json())` succeeded; stays undefined for a body that is not JSON |
| `kind` | after the payload passed validation: `cancel`, `quote`, `update` or `new`; else it stays `invalid` |
| `transactionId` | at the same point as `kind` |
| `bookingId` | CANCEL: after the lookup found the booking. NEW replay: from the replay hit. UPDATE: at the start of `applyUpdate`. Intake: after `runIntake` answered created or duplicate |

The declarations of `action` and `isQuote` moved up to just after validation so that `kind` is set once; their expressions are unchanged.

## Decisions Made

See `key-decisions`. A request that is both `action: CANCEL` and `reservationType: QUOTE` is recorded as `cancel`, because that is what the handler does with it.

## Deviations from Plan

None in scope or behaviour.

## TDD Gate Compliance

- Task 1: `8fbed374` (test, 17 of 17 failed on assertions against a throwaway stub that was never committed) before `68440af1`.
- Task 2: `fd731b97` (test, 4 failed; the two "records nothing / error unchanged" guards passed by design) before `f223e8d8`.
- Task 3 has a test commit only: the plan puts the trace assignments in Task 2, so its cases passed on first run and no route fix was needed. To show they can fail, the `trace.kind` and `trace.bookingId` assignments were removed temporarily (15 cases failed) and the route was restored.

The implementation commits carry the `security(100-13):` prefix instead of `feat`, as the plan requires.

## Verification

- `npx vitest run` on gnet-farmin, gnet-exchange-writer, gnet-exchange-log, gnet-test-flag and gnet-farmin-latency-script: 434 passed.
- `npx tsc --noEmit`: 25 errors (baseline), none in the route or the writer.
- `npx eslint --quiet` on the changed files: clean.

## Provisional owner choices

1. **A-04 effect on early refusals:** an UPDATE refused before the stored booking is read (vehicle type not offered, unreadable pickup time, unresolved coordinates, a failed read) is stored with the transaction id only and therefore with names and notes removed, although a booking may exist. Linking it would need an extra lookup on the answer path.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **Apply order for 100-26:** `gnet_exchange_log` is live, so this code writes rows as soon as it is deployed. Erasure reaches those rows only after migration 119, so apply 119 before or with the deploy.
- **Readers (100-19, 100-20):** some rows of an existing booking carry only the transaction id (see Provisional owner choices), so read by booking id or transaction id (D-22).
- **Plan 100-14:** the outbound writer goes into `lib/gnet-exchange-writer.ts`; `insertRow` there takes any `ExchangeLogInsert`.
- **Live check after deploy:** one authenticated request should leave one row; the insert has only run against a test double.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The four files and the five task commits exist.
