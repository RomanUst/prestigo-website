---
phase: 101-driver-gps-to-gnet
plan: 03
subsystem: api
tags: [gnet, driver-position, security, upstash, sign-in-guard, zod]

requires:
  - phase: 97-gnet-status-delivery
    provides: "lib/gnet-token.ts, the shared token cache and the two GNet logins"
provides:
  - "lib/gnet-position-rules.ts: the switch, the strict body schema, the bounds, the answer words, the wire body (pure, client-safe)"
  - "lib/gnet-position.ts: sendPosition, a bounded sender to GNet's location service with one sign-in per 15 minutes for the whole account"
  - "lib/gnet-token.ts: readCachedGnetToken(), a cache-only read (additions only)"
affects: [101-05, 101-06, 101-07, 101-08, 101-10, 101-13, 101-14]

actuals:
  tokens: 14000
  tasks: 3
  commits: 7
commits: 7
plan_head_before: 93a6563aaefca2c67586a8c7a0eca3bbf251e55f
plan_head_after: 32d2b31e6feddefced72bb8a9bb51f121d944cbf

tech-stack:
  added: []
  patterns:
    - "One account-wide Upstash guard (SET NX EX) taken before a sign-in and never released"
    - "One fetch double that plays Upstash, both GNet logins and the partner service, with the real token module"

key-files:
  created:
    - lib/gnet-position-rules.ts
    - lib/gnet-position.ts
    - tests/gnet-position.test.ts
  modified:
    - lib/gnet-token.ts
    - tests/gnet-token.test.ts

key-decisions:
  - "A position signs in to GNet only behind the guard prestigo:gnet:position:login (900 s); every answer but a clear OK means no sign-in (A-15)"
  - "After a 401 every send that is not delivered ends as http_401, also when the repeat fails or the deadline passes"
  - "Until plan 101-13, any other non-delivery answer is bad_answer and a request with no answer is timeout"
  - "An empty GNET_LOCATION_URL ends as config; only a missing one gives the default"

patterns-established:
  - "The position path reads the shared token with readCachedGnetToken and never writes or removes it"

requirements-completed: []

coverage:
  - id: D1
    description: "Switch, strict position body, bounds, answer words and the four-key wire body"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (the switch, the body of a position, the body on the wire)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Cache-only read of the shared token; a failed forced sign-in leaves the cached token"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-token.test.ts#readCachedGnetToken never signs in and never writes"
        status: pass
    human_judgment: false
  - id: D3
    description: "At most one GNet sign-in per 15 minutes for the whole account from the position path, none when the guard cannot be read"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (no cached token; refused token; twenty-call cases)"
        status: pass
    human_judgment: false
  - id: D4
    description: "GNet's real location service accepts our call and our login's token"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "No request was sent to GNet. Only the owner's one real call (plan 101-12) can show this."

duration: 8min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 03: Position rules and the bounded sender Summary

**`sendPosition` puts one driver position on GNet's location service and can cost the shared GNet login at most one sign-in per 15 minutes for the whole account, proven against the real token module.**

No request was sent to GNet. `fetch` is a double in every test.

## Performance

- **Duration:** about 8 min (5 min 20 s from the first test file to the last commit, plus reading)
- **Completed:** 2026-12-22T23:25Z (project date 2026-12-23)
- **Tasks:** 3
- **Files:** 3 created, 2 modified

## Task Commits

1. **Task 1 (tracer): rules, cache-only read, one send** - `42566ac8` (test), `04485de1` (security)
2. **Task 2: sign-in guard and 8 s deadline** - `69affccb` (test), `1d5365ee` (security)
3. **Task 3: refused token and static pins** - `d4d2d704` (test), `a5127477` (security)
4. **Test fix** - `32d2b31e` (test positions received "now")

Tracer gate: the task 1 verify was run again after the commit and passed (90 tests); no checkpoint.

## Exports of lib/gnet-position-rules.ts

| Export | Value or signature |
|--------|--------------------|
| `POSITION_SEND_INTERVAL_MS` | 30000 |
| `POSITION_SEND_JITTER_MS` | 3000 |
| `POSITION_FRESH_FIX_AGE_MS` | 20000 |
| `POSITION_MAX_FIX_AGE_MS` | 60000 |
| `POSITION_MAX_ACCURACY_M` | 1000 |
| `POSITION_MAX_LATITUDE` / `POSITION_MAX_LONGITUDE` | 90 / 180 |
| `POSITION_ANSWERS`, type `PositionAnswer` | `['accepted','wait','closed','unavailable']` |
| `POSITION_OFF_STATES`, type `PositionOffState` | `['denied','unavailable']` |
| `isGnetPositionEnabled()` | `boolean`; true only for the cleaned value `on` |
| `positionBodySchema`, type `PositionBody` | strict union: `{lat,lng,accuracy,ageMs}` or `{state}` |
| `isUsableFix({lat,lng,accuracy})` | `boolean`; the same field checks as the schema |
| `isPositionWindowStatus(status)` | `boolean`; `en_route`, `on_location` |
| `buildPositionWireBody({transactionId,lat,lng,receivedAt})`, type `PositionWireBody` | `{transactionId, latitude, longitude, locationDateTime}`, time as `YYYY-MM-DDTHH:MM:SSZ` |

## The sender

`lib/gnet-token.ts`: `readCachedGnetToken(): Promise<string | null>` (Upstash, then the in-memory copy; no sign-in, no write).

`lib/gnet-position.ts`:

```ts
sendPosition(input: {
  transactionId: string; lat: number; lng: number; receivedAt: Date; renewAllowed: boolean
}): Promise<PositionSendResult>

type PositionSendResult =
  | { delivered: true;  httpStatus: number;        startedAt: Date; renewed: boolean; answerText: string | null }
  | { delivered: false; code: PositionFailureCode; httpStatus: number | null;
      startedAt: Date; renewed: boolean; answerText: string | null }
```

| Code | Meaning |
|------|---------|
| `http_401` | GNet refused the token; no repeat delivered |
| `bad_answer` | an answer that is not a delivery (a 200 without status OK; for now also any other status) |
| `config` | `GNET_LOCATION_URL` is not https; nothing was requested |
| `token` | the sign-in this call made failed |
| `token_wait` | no cached token and no permission to sign in now |
| `timeout` | the 8 s deadline, or for now any request with no answer |

`renewed` is true only when a sign-in made by this call succeeded. It says nothing about why: it is true after a renewal following a 401 and also after a sign-in because the cache was empty.

**Order of a send:**

1. Address: https only, else `config`.
2. Cache read of the shared token.
3. No token: guard, then `getGnetToken()`. No guard: `token_wait`.
4. One POST to `{base}/saveGPScache`, headers `token` and `Content-Type`, cut off after 3 s.
5. 401 with `renewAllowed`: cache read again; a different token is repeated once, no sign-in.
6. Same or no token: guard (once per call), then `getGnetToken(true)`; repeat once only if the token differs.

**Settings:** `GNET_POSITION_SHARING` (default off; on only for `on`), `GNET_LOCATION_URL` (default `https://location.grdd.net/api/GGPS.svc`).

**Guard:** Upstash `SET prestigo:gnet:position:login 1 NX EX 900`, 1 s cut-off, never released.

## Verification

- The six test files that mention the token module (the new one included): 6 files, 382 tests passed; after the last test edit the position and token files again, 136 passed.
- `tests/migration-redefinition-guard`, `migration-122`, `driver-trip-progress`, `driver-trip-test-mark`: 203 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in `lib/` or the two test files of this plan. ESLint clean on the five files.
- `lib/gnet-token.ts` over this plan: 0 lines removed, additions only. `lib/gnet-client.ts` and `lib/gnet-push.ts` untouched. No existing case of `tests/gnet-token.test.ts` edited.

## Deviations from Plan

**1. [Rule 1 - Bug] Test positions carried a fixed date**
- **Found during:** after Task 3
- **Issue:** `receivedAt` was a fixed time. The 4-second rule of plan 101-13 would drop every such position, so the cases would depend on the day they run.
- **Fix:** each case receives its position "now"; the wire-format case keeps its own fixed date.
- **Files modified:** tests/gnet-position.test.ts
- **Commit:** `32d2b31e`

Otherwise the plan was executed as written.

## Issues Encountered

None.

## Hand-over

- **For 101-14 (needs a decision):** `renewed` is also true after a sign-in caused by an empty cache, with no 401. The 101-14 plan records `http_401` with every delivery that has `renewed` true, so such a delivery would be stored as a refusal GNet never made (it starts that assignment's 15-minute renewal pause and may show in the booking view).
- **For 101-14:** in a rare race (the status push writes the token between our cache read and the guarded `getGnetToken()`), `renewed` is true although nothing signed in.
- **For 101-13:** split `bad_answer` into `http_4xx` / `http_5xx` and `timeout` into `timeout` / `network`. Its account slot changes three kinds of case left here: the two `world.commands()` equalities with a single GET will also see the slot command; the two "Upstash is not configured" cases will end as `slot_unavailable`; the static case "the guard key as its only key" must admit the slot key. Twenty-call cases need the slot answered OK by default.

## Provisional owner choices

- A-15: one sign-in per 15 minutes for the whole account, and none when Upstash cannot be read. Positions are then dropped; the status push is never affected.
- A 200 without status OK is not a delivery.
- No repeat when the renewed token equals the refused one.
- The numbers: 3 s per request, 8 s for the whole send, 1 s for the guard.

## Known Stubs

None.

## Threat Flags

None: the new outbound call, the guard and the settings are all in the plan's threat model.

## Self-Check: PASSED

- Files present: lib/gnet-position-rules.ts, lib/gnet-position.ts, tests/gnet-position.test.ts.
- Commits present: 42566ac8, 04485de1, 69affccb, 1d5365ee, d4d2d704, a5127477, 32d2b31e.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*
