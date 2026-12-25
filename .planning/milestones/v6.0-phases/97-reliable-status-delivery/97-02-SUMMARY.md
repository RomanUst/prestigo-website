---
phase: 97-reliable-status-delivery
plan: 02
subsystem: api
tags: [gnet, wire-format, timeout, vitest]
status: complete

requires:
  - phase: 95-reliable-intake-partner-mapping
    provides: lib/gnet-client.ts and lib/gnet-token.ts (the outbound GNet client)
provides:
  - lib/gnet-push-state.ts pure, client-safe push vocabulary (codes, ranks, retry constants, decline reasons, comment sanitizer, provider note)
  - explicit EUR base fee line on every priced status body (gnetBaseFee, enforced in buildStatusBody)
  - REJECT status with the office's reason in providerNote
  - 10 second timeout on the status push and both token requests
affects: [97-03, 97-04, 97-05, 97-06, 97-08, phase-98]

plan_head_before: 4b2efa47d9be608848a788c6ed53dffad9a9991b
plan_head_after: 2cdb6d43eab6d3779a73f15a8f6c05cb6e582457

actuals:
  tokens: 6300
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Wire rule inside the body builder: a price cannot be sent without an explicit EUR line, so no caller can forget it"
    - "One shared pure vocabulary module (no I/O, no Next imports) for the engine, routes, screens and the SQL parity test"

key-files:
  created:
    - lib/gnet-push-state.ts
    - tests/gnet-push-state.test.ts
  modified:
    - lib/gnet-client.ts
    - lib/gnet-token.ts
    - tests/gnet-client.test.ts
    - tests/gnet-token.test.ts

key-decisions:
  - "buildStatusBody normalises the price once to amount.toFixed(2); the total and the single base fee line share that string, so the line equals the total to the cent"
  - "A price that is not positive after toFixed(2) (0, negative, NaN, empty, 0.004) sends no totalAmount and no fees, even when the caller passed fee lines"
  - "Timeout surfaces through the existing failure paths (NETWORK_ERROR, token failure reason) with fixed messages that carry no URL or token"
  - "gnet-token keeps its own GNET_TOKEN_TIMEOUT_MS constant because gnet-client imports gnet-token, not the reverse"

patterns-established:
  - "Decline text: fixed English phrase of the picked reason plus the sanitized office comment, never an invented reason"

requirements-completed: [STAT-03, STAT-09, STAT-10]

coverage:
  - id: D1
    description: "Every priced status body carries totalAmount and one EUR base line; unpriced bodies carry neither"
    requirement: STAT-03
    verification:
      - kind: unit
        ref: "tests/gnet-client.test.ts#pushGnetStatus: explicit EUR on every priced body"
        status: pass
  - id: D2
    description: "REJECT status with the decline reason in providerNote and no price, chauffeur or vehicle"
    requirement: STAT-09
    verification:
      - kind: unit
        ref: "tests/gnet-client.test.ts#pushGnetStatus: REJECT; tests/gnet-push-state.test.ts#decline vocabulary"
        status: pass
  - id: D3
    description: "10 second cut-off on the push and both token requests"
    requirement: STAT-10
    verification:
      - kind: unit
        ref: "tests/gnet-client.test.ts#pushGnetStatus: timeout; tests/gnet-token.test.ts (abort signal and timeout cases)"
        status: pass
---

# Phase 97 Plan 02: Status wire format Summary

Every priced GNet status now names EUR explicitly through one all-inclusive base fee line, REJECT can carry the office's decline reason, and no GNet call can hang longer than 10 seconds.

## Accomplishments

- `lib/gnet-push-state.ts` created: chain/terminal/push codes, `gnetChainRank`, predicates, retry and lease constants, decline reasons (phrase and label per reason), `sanitizeDeclineComment`, `declineProviderNote`. Pure, imports nothing.
- `buildStatusBody` attaches `totalAmount` (string `toFixed(2)`) plus fees; caller-supplied lines are kept as given, otherwise one `{ CHARGE, base, 'Transfer, all inclusive', fee, EUR }` line from `gnetBaseFee`.
- `GnetStatus` gains `REJECT`; `GnetPushDetails.providerNote` is sent when non-blank. `prestigoToGnetStatus` still never returns REJECT.
- `AbortSignal.timeout(10 s)` on the push (`GNET_HTTP_TIMEOUT_MS`) and on the Gateway and Core token requests.

## Task Commits

1. Task 1 (tracer): `81db4bcf` feat(97-02) EUR base line on every priced body
2. Task 2: `c74f3bcf` feat(97-02) REJECT with providerNote
3. Task 3: `2cdb6d43` security(97-02) 10 second timeout on every GNet call

## Verification

- `npx vitest run tests/gnet-client.test.ts tests/gnet-token.test.ts tests/gnet-push-state.test.ts tests/gnet-push.test.ts tests/gnet-status-push.test.ts tests/gnet-farmin.test.ts`: 6 files, 225 tests passed.
- `npx tsc --noEmit`: no errors in the changed lib or test files.
- `npx eslint --quiet` on the changed files: clean except one pre-existing `@ts-expect-error` description error in tests/gnet-client.test.ts (the old GnetStatus compile-time test), not touched here.
- Tracer gate (auto mode not asserted, automated-only verify): the tracer `<verify>` was re-run end to end after Task 1 and passed before Tasks 2 and 3 were built.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Consistency] No price means no fees, even when the caller passes fee lines**
- **Found during:** Task 1
- **Issue:** The task action said fees stay unchanged when the price is null, but the must-have truths say a body without a price carries neither totalAmount nor fees.
- **Fix:** Followed the must-have truth: fees are sent only together with a positive price. The only existing caller passing fees (lib/gnet-push.ts CLOSE) already does so with a price.
- **Files modified:** lib/gnet-client.ts
- **Commit:** 81db4bcf

**2. [Process] RED proven in one go, committed per task**
- The failing tests for all three tasks were written first and seen failing (8 failures); the test files were then split by task so each commit is green on its own. No separate `test(...)` RED commits.

## Known Stubs

None.

## Threat Flags

None. T-97-06 (comment sanitization), T-97-07 (timeouts) and T-97-08 (fixed NETWORK_ERROR message, no URL or token) are mitigated and unit-tested.

## Issues Encountered

None.

## Next Phase Readiness

Plan 97-03 and later plans can import the vocabulary from `lib/gnet-push-state.ts` and call `pushGnetStatus('...', 'REJECT', null, { providerNote })`. Nothing was applied to any database or called against a live service.

## Self-Check: PASSED

- lib/gnet-push-state.ts, tests/gnet-push-state.test.ts: found
- commits 81db4bcf, c74f3bcf, 2cdb6d43: found
