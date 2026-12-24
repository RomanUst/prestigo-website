---
phase: 100-certification-tooling-evidence
plan: 14
subsystem: security
tags: [gnet, status-push, exchange-log, security, observer, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-exchange-log.ts (100-06): buildOutboundRow, ExchangeAttempt; lib/gnet-exchange-writer.ts (100-13): insert and code-only log line"
  - phase: 97-status-push-lifecycle
    provides: "drainGnetPushes and the lease-fenced ledger (lib/gnet-push.ts)"
provides:
  - "lib/gnet-client.ts: onAttempt on GnetPushDetails and the GnetHttpAttempt type"
  - "lib/gnet-exchange-writer.ts: recordOutboundExchanges, bounded to 2 seconds, never rejecting"
  - "lib/gnet-push.ts: recordExchanges dependency; every push writes its HTTP attempts after the ledger record"
affects: [100-19, 100-20, 100-22, 100-23, 100-24, 100-26, 100-27]

estimate:
  tokens: 80000
  tasks: 3
actuals:
  tokens: 10450
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 59ea42c7ad16135cec956ebb2a24df9445621dbb
plan_head_after: 3eed3bff5ab36a25ed3834ee7fb96fa125887214

tech-stack:
  added: []
  patterns:
    - "Capture by observer: the client reports, the caller stores; an observer can never change delivery"
    - "A write that a delivery path awaits is raced against a fixed budget and logs one code-only line"

key-files:
  created: []
  modified:
    - lib/gnet-client.ts
    - lib/gnet-exchange-writer.ts
    - lib/gnet-push.ts
    - tests/gnet-client.test.ts
    - tests/gnet-exchange-writer.test.ts
    - tests/gnet-push-engine.test.ts

key-decisions:
  - "The client reads GNet's answer from a copy of the response; the attempt and the error detail share that one read"
  - "A token GNet writes back into its answer is replaced by [redacted] before the answer is cut and reported"
  - "The attempts are written also when ledger.record throws, not only when it answers"

patterns-established:
  - "setup() of the engine test passes a no-op recordExchanges; the default writer is mocked at file level"

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "Every HTTP attempt of a push is reported with the sent body and GNet's answer, without the token and without any effect on delivery"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-client.test.ts#pushGnetStatus: onAttempt, one report per HTTP attempt"
        status: pass
    human_judgment: false
  - id: D2
    description: "Attempts become rows in one insert that settles within 2 seconds and never rejects"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-exchange-writer.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The drain writes the attempts after the ledger record; delivery, ledger calls and alerts are unchanged, also when the writer fails"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-push-engine.test.ts#exchange rows: the drain writes the HTTP attempts of a push after the ledger record"
        status: pass
    human_judgment: false
  - id: D4
    description: "A real status push on production leaves one row per attempt in gnet_exchange_log"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "The array insert has only run against a test double; no database is available to the executor"

duration: 8min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 14: Outbound exchange record Summary

**Every GNet status and price push now leaves one gnet_exchange_log row per HTTP attempt, with the body we sent and GNet's answer, written after the ledger record, with the wire body and the delivery results unchanged.**

## Performance

- **Duration:** about 8 min
- **Started:** 2026-12-22T15:26:23Z
- **Completed:** 2026-12-22T15:34:37Z
- **Tasks:** 3
- **Files modified:** 6

## Accomplishments

- The client reports each POST (the first, the retry after a 401, the retry after a non-GUID 400) to an optional observer, also a network failure.
- `recordOutboundExchanges` turns the attempts into rows in one insert call and cannot block or fail its caller.
- The drain collects the attempts of each push and writes them after `ledger.record`, before the next claim. A push that failed before any HTTP call writes nothing (D-29).

**The wire body and the delivery results are unchanged:** the JSON sent to GNet is byte for byte the same with and without an observer (test), every earlier case of `tests/gnet-client.test.ts` passes with no line changed, and a failing writer gives the same drain result, ledger calls and alerts (test).

## Attempt type

```ts
// lib/gnet-client.ts
export type GnetHttpAttempt = {
  startedAt: Date
  body: Record<string, unknown>   // the object that was serialised to the wire
  httpStatus: number | null       // null for a network failure
  ok: boolean
  responseText: string | null     // cut to 4000 characters; '' when unreadable; null when there was no answer
}
// GnetPushDetails.onAttempt?: (attempt: GnetHttpAttempt) => void
```

It is structurally an `ExchangeAttempt` of `lib/gnet-exchange-log.ts`; there is no token field.

## Changed assertion of the engine test

`STAT-09: a REJECT row sends the decline note only, no price, chauffeur or vehicle` compared the details object exactly. It is now `expect.objectContaining` with the same three fields, plus a check that the details hold those three keys and `onAttempt` and nothing else.

## Task Commits

1. **Task 1 (tracer): client observer** - `1214fec7` (test), `98646852` (security)
2. **Task 2: outbound writer** - `174b8eec` (test), `3451014a` (security)
3. **Task 3: drain wiring** - `16a0c23e` (test), `3eed3bff` (security)

Tracer gate: the Task 1 verify was re-run after its commit (88 of 88 passed, no type error in the client) before the expansion tasks.

## Decisions Made

See `key-decisions`. The writer's log line is `[gnet/exchange-log] write failed code=<code>`, where the code is the database error code, `unknown`, `exception`, `schedule` (inbound only) or `timeout` (outbound only).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] A token echoed by GNet would have entered the attempt**
- **Found during:** Task 1
- **Issue:** the token is in a header only, but GNet's answer text is reported and stored as data; an answer that repeats the token would put it in the log (T-100-60, critical).
- **Fix:** `observedText` replaces the token used for that call before the 4000 character cut. A "token" of letters only is a message getToken2 answered with and stays, as in `describeToken`. The error detail of the client is not changed.
- **Files modified:** lib/gnet-client.ts, tests/gnet-client.test.ts
- **Committed in:** `98646852`

**2. [Rule 2 - Missing critical] A throwing ledger record would have lost the row**
- **Found during:** Task 3
- **Issue:** "one row per HTTP attempt" would not hold when `ledger.record` throws after a sent push, which is the case where the log matters most (the watchdog sends the code again).
- **Fix:** the write sits in a `finally` around the record call. The drain's result is the same as before.
- **Files modified:** lib/gnet-push.ts, tests/gnet-push-engine.test.ts
- **Committed in:** `3eed3bff`

**3. [Rule 1 - Bug] Reading the response body itself broke an existing client case**
- **Found during:** Task 1
- **Issue:** `tests/gnet-client.test.ts` answers both POSTs of the 400 retry with one `Response` object; consuming its body left the error detail empty.
- **Fix:** the body is read from `res.clone()` (the other option the research names). Two of the new body-read cases were reworded to not depend on how the body is read.
- **Committed in:** `98646852`

---

**Total deviations:** 3 auto-fixed (2 missing safeguards, 1 bug). No scope change, no file outside the plan's list.

## TDD Gate Compliance

Each task has a `test(100-14)` commit before its `security(100-14)` commit (the prefix the plan and the project rule require instead of `feat`). RED runs: Task 1, 11 failed on assertions (the wire-body equality guard passed by design); Task 2, 9 failed on assertions against a stub that was never committed (the empty-list and no-timer guards passed by design); Task 3, 8 failed on assertions (the "not recorded" and "failing writer" guards passed by design).

## Verification

- `npx vitest run` on gnet-client, gnet-push-engine, gnet-push, gnet-push-deliver, gnet-exchange-writer and gnet-test-flag: 299 passed. The D-04 source pin is green.
- All 35 test files that mention the changed modules: 1663 passed, 2 failed. The two are the known cancel-dialog cases of `tests/BookingsTable.test.tsx`.
- `npx tsc --noEmit`: 25 errors (baseline), none in the changed files.
- `npx eslint --quiet`: clean on the three source files, the writer test and the engine test. `tests/gnet-client.test.ts` keeps one earlier `ban-ts-comment` error on an unchanged line.

## Provisional owner choices

None.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **For 100-26 (apply day and deploy):** `gnet_exchange_log` is live, so outbound rows are written as soon as this code deploys, and they hold the chauffeur's name and phone. Erasure reaches the log only after migration 119: apply 119 before or with the deploy (same as the inbound rows of 100-13). After deploy, check that one status push leaves one row per attempt.
- **For 100-22 (readers):** an outbound row's message is `{push code} {OK|Failed|No answer}`. A GNet answer longer than 4000 characters is stored as a cut text, not as JSON.
- A push waits at most 2 seconds for its log write, after the ledger record; the lease is not affected.
- Unchanged and outside this plan: `last_push_error` still holds GNet's error text as GNet sent it.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The six modified files and the six task commits exist.
