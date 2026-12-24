---
phase: 101-driver-gps-to-gnet
plan: 13
subsystem: api
tags: [gnet, driver-position, security, upstash, rate-limit, relay]

requires:
  - phase: 101-driver-gps-to-gnet
    provides: "plan 101-03: sendPosition, the account-wide sign-in guard, the 8 second deadline"
provides:
  - "one account-wide slot per second before anything else of a send, failing closed"
  - "one code per non-delivery after one request; no retry"
  - "the 4-second rule: a position that waited too long is not sent"
  - "PositionSendResult.unauthorized: GNet answered 401 during this send"
affects: [101-05, 101-07, 101-08, 101-09, 101-10, 101-14]

actuals:
  tokens: 6800
  tasks: 2
  commits: 7
commits: 7
plan_head_before: 9a71db00d044e1938a044c3320b7a5096e92fd7c
plan_head_after: 14ead70506269b32ec2524cc119dd6f20a7f675b

tech-stack:
  added: []
  patterns:
    - "One plain SET NX command as an account-wide rate slot, fail closed towards the partner"
    - "setIfAbsent answers taken, held or unknown; the caller decides what unknown means"

key-files:
  created: []
  modified:
    - lib/gnet-position.ts
    - tests/gnet-position.test.ts

key-decisions:
  - "One account slot prestigo:gnet:position:slot (SET NX PX 1000) per send; unreadable means nothing is sent"
  - "The first request to the location service is not started more than 4 seconds after the position arrived"
  - "The sender writes no log line; the relay of plan 101-14 writes the one line of a failed position"
  - "unauthorized is true only when the location service answered 401 during the send, independent of renewed"

patterns-established:
  - "The position test world answers the slot OK by default; a case about the slot sets world.slotFree = false or replaces the command"

requirements-completed: []

coverage:
  - id: D1
    description: "One position per second for the whole account; a taken or unreadable slot sends nothing"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (the account slot)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every other answer of GNet ends in one code after one request, with no retry and no sign-in"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (every other answer of GNet is one request and one code)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A position that waited more than 4 seconds is not sent"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (a position that waited more than 4 seconds is not sent)"
        status: pass
    human_judgment: false
  - id: D4
    description: "sendPosition never rejects; no token in a result, no log line of its own, no coordinate logged"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (sendPosition never rejects; what a failing send leaves behind)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The result says whether GNet answered 401, separately from whether a sign-in happened"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (unauthorized says that the location service answered 401)"
        status: pass
    human_judgment: false
  - id: D6
    description: "One call per second for the whole account is within what GNet's real service accepts"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "GNet does not document the scope of its limit and no request was sent to it. Only GNet's answer can settle it."

duration: 6min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 13: The account slot and every other answer Summary

**`sendPosition` now takes one account-wide slot per second before anything else, ends every refusal or failure in one code after one request, and drops a position that waited more than 4 seconds.**

No request was sent to GNet. `fetch` is a double in every test.

## Performance

- **Duration:** about 6 min (first commit to last, plus reading)
- **Completed:** 2026-12-22T23:32Z (project date 2026-12-23)
- **Tasks:** 2, plus the additive `unauthorized` field
- **Files modified:** 2

## Task Commits

1. **Task 1 (tracer): the account slot** - `0da98c9d` (test), `a4da125a` (security)
2. **Task 2: other answers and the 4-second rule** - `fe9e5dc2` (test), `28f3f067` (security)
3. **`unauthorized` field (orchestrator decision)** - `9f30c052` (test), `d2e1b524` (security)
4. **Comment correction** - `14ead705` (docs)

Tracer gate: the task 1 verify was run again after its commit and passed (161 tests); no checkpoint.

## Result codes of sendPosition

| Code | `httpStatus` | Refusal by GNet | Meaning |
|------|--------------|-----------------|---------|
| `http_401` | 401 | yes | GNet refused the token and no repeat delivered |
| `http_` plus another 4xx (`http_400`, `http_403`, `http_404`, `http_429`, ...) | the status | yes | GNet refused this position |
| `http_5xx` | the status | no | GNet's service failed |
| `network` | null | no | the request got no answer |
| `timeout` | null | no | the 3 s cut-off of the request, or the 8 s deadline |
| `bad_answer` | the status, or null | no | any other answer (a 200 without status OK, 201, 3xx), or an unexpected error |
| `config` | null | no | `GNET_LOCATION_URL` is not https |
| `token` | null | no | the sign-in this call made failed |
| `token_wait` | null | no | no cached token and no permission to sign in now |
| `slot_busy` | null | no | the account's slot of this second is taken |
| `slot_unavailable` | null | no | the slot could not be read |
| `late` | null | no | more than 4 s passed since the position arrived |

Every result also carries `startedAt`, `renewed`, `unauthorized` and `answerText`.

## Order of a send

1. Address: https only, else `config` (no request of any kind).
2. Account slot: `SET prestigo:gnet:position:slot 1 NX PX 1000`, 1 s cut-off. `slot_busy` or `slot_unavailable` end here.
3. Cache read of the shared token; with no token: guard, then sign-in (plan 101-03).
4. The 4-second check, else `late`.
5. One POST to `{base}/saveGPScache`.
6. Only after a 401 with `renewAllowed`: the one repeat of plan 101-03.

**Upstash key of the slot:** `prestigo:gnet:position:slot`, held for 1 second, never released by hand.

## Verification

- `gnet-position`, `gnet-token`, `gnet-client`, `rate-limit`, `gnet-push-alert`, `gnet-push-state`, `gnet-push-engine`, `migration-redefinition-guard`, `migration-122`, `driver-trip-test-mark`: 10 files, 615 tests passed. After the last comment edit `gnet-position` again: 174 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the two files. ESLint clean.
- `lib/gnet-token.ts`, `lib/gnet-client.ts`, `lib/gnet-push.ts` not touched. The sender names no shared token key, sends no delete command and names no `gps_` column.

## Deviations from Plan

**1. [Orchestrator decision] Additive field `unauthorized`**
- Not in the plan; added as the hand-over of plan 101-03 asked. True only when the location service answered 401 during the send.
- One existing case that compares the whole result with `toEqual` gained the line `unauthorized: false`.
- **Commits:** `9f30c052`, `d2e1b524`

**2. Expected edits to existing 101-03 cases (listed in the brief)**
- The two single-GET equalities now include the slot command.
- "Upstash is not configured" left the `it.each` table of the guard cases and is its own case; both such cases end as `slot_unavailable` with nothing sent.
- The static key case admits the slot key.
- The world of the test file answers the slot OK by default (`slotFree`).

**3. No log line in the sender**
- The plan allows at most one line per failure. The sender writes none, because plan 101-14 requires exactly one line with the booking id, which only the relay knows. The test pins zero lines.

**Also:** the two Upstash `SET NX` calls now share one helper, `setIfAbsent`; the guard behaves as before.

**Impact on plan:** no scope change.

## Issues Encountered

None.

## Hand-over

- **For 101-14, record `http_401` by `unauthorized`, not by `renewed`.** The plan text says "renewed true"; the orchestrator decision overrides it.
- **For 101-14, one case the decision does not spell out:** a delivery with `unauthorized` true and `renewed` false (the repeat used a token the status push had just renewed). "Only when unauthorized" allows `http_401` there; it would start the assignment's 15-minute pause although no sign-in was made.
- **For 101-14:** the sender logs nothing; the one log line of a failed position belongs to `relayPosition`.
- **For 101-14:** the failure code type is now `http_${number}` plus the fixed words above.
- A late position that needed a sign-in still signs in (behind the guard) before it is dropped: the check sits right before the location request, as the plan orders the steps. The token stays in the cache for the next position.

## Provisional owner choices

- The slot fails closed: an Upstash outage (or a used-up quota) pauses positions and affects neither the driver's steps nor status delivery.
- A deployment without Upstash sends nothing.
- A position that finds the slot taken is dropped, not delayed.
- Other 4xx statuses are stored as `http_` plus the status.
- A position that waited more than 4 seconds is dropped as `late`.

## Known Stubs

None.

## Threat Flags

None: the slot and the failure paths are in the plan's threat model.

## Self-Check: PASSED

- Files present: lib/gnet-position.ts, tests/gnet-position.test.ts.
- Commits present: 0da98c9d, a4da125a, fe9e5dc2, 28f3f067, 9f30c052, d2e1b524, 14ead705.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*
