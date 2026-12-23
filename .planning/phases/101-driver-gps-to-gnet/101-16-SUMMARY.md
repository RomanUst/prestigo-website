---
phase: 101-driver-gps-to-gnet
plan: 16
subsystem: security
tags: [gnet, driver-position, security, relay, rate-limit, upstash, redirect, gap-closure, tdd]

requires:
  - phase: 101-driver-gps-to-gnet (plan 13)
    provides: the account slot, one code per answer, the 4-second rule
  - phase: 101-driver-gps-to-gnet (plan 14)
    provides: relayPosition and what it records
  - phase: 101-driver-gps-to-gnet (plan 15)
    provides: migration 123 with the anchored renewal pause and redirect listed as no refusal
provides:
  - "the account slot is taken right before every request to the location service; the repeat after a 401 needs a slot of its own"
  - "no redirect of the location service is followed; a 3xx is the failure code redirect"
affects: [101-23, 101-09, 101-11]

actuals:
  tokens: 5700
  tasks: 2
  commits: 5
commits: 5
plan_head_before: 6121f49f83c96642d5507f10d0b8b3e2cbd83794
plan_head_after: f6a8b699d76835044fcf2d4861a00ba3570976c5

tech-stack:
  added: []
  patterns:
    - "A rate slot is taken as the last step before the request it spaces, with everything else already in hand"
    - "An outgoing request that carries a credential and personal data sets redirect manual"

key-files:
  created: []
  modified:
    - lib/gnet-position.ts
    - tests/gnet-position.test.ts

key-decisions:
  - "Order of a send: cached token or guarded sign-in, 4-second check, account slot, 4-second check, one POST"
  - "A repeat after a 401 takes its own slot and is not waited for: without one the send ends as http_401"
  - "A 3xx answer is never followed and is stored as redirect, which is no refusal"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "The account slot is taken right before each request to the location service; a slow cache read or a sign-in cannot bring two requests closer than a second (review S-WR-02)"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (the account slot; the order of a send; a position that waited more than 4 seconds)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The one repeat after a 401 goes out only with a slot of its own"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (no repeat without a slot; repeats when the renewal took longer than the slot lasts)"
        status: pass
    human_judgment: false
  - id: D3
    description: "No redirect is followed; 301, 302, 307, 308 and an opaque redirect end as redirect after one request (review S-WR-05)"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position.test.ts (every other answer of GNet; what a failing send leaves behind; relayPosition)"
        status: pass
      - kind: other
        ref: "local script on Node v24.14.1: fetch with redirect manual returned 301, 302, 307, 308 as they were; the redirect target got 0 requests"
        status: pass
    human_judgment: false
  - id: D4
    description: "The spacing and the refusal of redirects hold against GNet's real service"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "No request was sent to GNet. How GNet counts its limit and whether its host ever redirects can only be seen there."

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 16: Slot Before Every Request and No Redirects Summary

**The sender now takes the account slot immediately before each request to GNet (the repeat after a 401 needs one of its own) and follows no redirect, so the GNet token and a driver's coordinates go to the configured host only.**

No request was sent to GNet. `fetch` is a double in every test; the one real `fetch` run used two servers on localhost and a dummy token.

## Performance

- **Duration:** about 5 min
- **Completed:** 2026-12-23T01:34Z
- **Tasks:** 2
- **Files modified:** 2

## Task Commits

1. **Task 1 (tracer): the slot right before every request** - `cca165ad` (test, red), `ec9b0da7` (security)
2. **Task 2: no redirect is followed** - `1b9715f1` (test, red), `1bb49738` (security)
3. **Header comment, the limit of the slot** - `f6a8b699` (docs)

Red runs: Task 1, 23 failing of 243; Task 2, 12 failing of 255. No refactor commit. Tracer gate: the Task 1 verify was run again after its commit (288 passed) before Task 2.

## The order of a send now

1. Address: https only, else `config` (no request of any kind).
2. Cache read of the shared token. With no token: guard, then sign-in.
3. 4-second check, else `late` (no slot is taken).
4. Account slot: `SET prestigo:gnet:position:slot 1 NX PX 1000`, else `slot_busy` or `slot_unavailable`.
5. 4-second check again, else `late`.
6. One POST to `{base}/saveGPScache`, redirects not followed.
7. Only after a 401 with `renewAllowed`: cache read again (same or no token: guard, forced sign-in), a slot of its own, one repeat. No slot: no repeat, result `http_401`.

After the 8 second deadline no request is started, also when a slot answers late.

## Result codes of sendPosition (sixteen)

The sixteen are the rows of the relay's test table, which names five 4xx statuses one by one. Only the 4xx codes are refusals by GNet.

| # | Code | Refusal by GNet | Meaning |
|---|------|-----------------|---------|
| 1 | `http_400` | yes | GNet refused this position |
| 2 | `http_401` | yes | GNet refused the token and no repeat delivered |
| 3 | `http_403` | yes | GNet refused this position |
| 4 | `http_404` | yes | GNet refused this position |
| 5 | `http_429` | yes | GNet refused this position |
| 6 | `http_5xx` | no | GNet's service failed |
| 7 | `redirect` | no | a 3xx answer, or an opaque redirect (no HTTP status); never followed |
| 8 | `network` | no | the request got no answer |
| 9 | `timeout` | no | the 3 s cut-off of the request, or the 8 s deadline |
| 10 | `bad_answer` | no | any other answer (a 200 without status OK, 201), or an unexpected error |
| 11 | `config` | no | `GNET_LOCATION_URL` is not https |
| 12 | `token` | no | the sign-in this call made failed |
| 13 | `token_wait` | no | no cached token and no permission to sign in now |
| 14 | `slot_busy` | no | the account's slot of this second is taken |
| 15 | `slot_unavailable` | no | the slot could not be read |
| 16 | `late` | no | more than 4 s passed since the position arrived |

Any other 4xx is stored the same way, as `http_` plus the status, and is also a refusal.

## Upstash cost of a send

- An ordinary position: one cache read and one slot (plus the limiter check in the route). The same commands as before, in a new order.
- A position that finds the slot held now costs the cache read as well (accepted in the plan).
- A `late` position before the slot costs the cache read and no slot.
- A repeat after a 401: one more cache read and one more slot.
- No cached token: one guard command, plus what the token module sends to write the new token.

## Files Created/Modified

- `lib/gnet-position.ts` - order of a send, `takeSlot` and `isLate`, the repeat's slot, `redirect: 'manual'`, the code `redirect`, header comment.
- `tests/gnet-position.test.ts` - new cases for spacing, the repeat without a slot, late-before-slot, deadline during the slot, redirects; the pins below changed.

## Tests changed deliberately

**Task 1** (eight existing cases and one helper, all of them the old order). No other existing case needed a change.

| Old case | Now |
|---|---|
| makes exactly one request to GNet, the documented one, and signs in nowhere | Upstash commands are cache read, then slot |
| neither signs in nor sends when Upstash is not configured: there is no slot | renamed "... there is no guard"; `token_wait` instead of `slot_unavailable` |
| renews nothing when the caller does not allow it | cache read, then slot |
| the account slot: is the first command of a send ... | "is the command directly before the request ..." |
| helper `expectOnlyTheSlot` (used by the taken-slot case and the six unreadable-slot rows) | `expectNothingBeyondTheSlot`: cache read, slot, nothing at GNet |
| ends as slot_unavailable without any request when Upstash is not configured | "ends as token_wait ... no token is in memory" (the token of that case sits in the unreachable store) |
| is asked for once per call, also when a 401 leads to a repeat | "is asked for once per request: twice when a 401 leads to a repeat, each time right before it" |
| when every fetch throws synchronously | `token_wait` |
| the order of a send: is the slot, the cache read, then the request | is the cache read, the slot, then the request |

**Task 2**

| Old pin | Now |
|---|---|
| `OTHER_ANSWERS`: 302 ends as `bad_answer` | 302 ends as `redirect`; rows for 301, 307 and 308 added |
| what a failing send leaves behind: table without status 302 | table without the `redirect` rows; four redirect cases of their own that repeat the token |
| the table holds the fifteen codes of the sender | sixteen, with a `redirect` row in `FAILED_SENDS` |

Added without changing an expectation: the redirect option in "makes exactly one request" and in "repeats once with a different token", a redirect row in "stays http_401 when the repeat is", and "redirect is no refusal" against the pattern read from migration 123. "every code fits the database column" picks up `redirect` through `OTHER_ANSWERS`.

## Verification

- `gnet-position`, `driver-trip-position` (unedited), `gnet-token`, `gnet-client`, `rate-limit`, `driver-trip-test-mark`, `gnet-position-check-script`, `migration-123`, `gnet-position-info`: 9 files, 721 passed. These are all the test files that name the sender.
- `npx tsc --noEmit`: 25 errors (the baseline), none in the changed files. ESLint clean on both.
- `lib/gnet-token.ts`, `lib/gnet-client.ts`, `lib/gnet-push.ts`, `lib/gnet-position-rules.ts` not touched. The relay half of the sender is unchanged apart from the header sentence.

## Decisions Made

Followed the plan. One comment was added beyond it: the limit of the slot described under Known limits.

## Deviations from Plan

None in behaviour. Additions:

- Two cases the plan did not list: the deadline passing while a slot is being asked for (first request and repeat).
- A localhost check of the real `fetch` with `redirect: 'manual'`, because the test double cannot show it.
- A docs commit `f6a8b699` for the header comment.

## Known limits

- **The slot bounds our send moments, not GNet's arrival times.** Its second counts from when Upstash set the key, while the request starts when the answer is back. If one slot answer is slow and the next fast, the two requests are closer than one second by that difference (normally milliseconds; less than the 1 s cut-off of the slot). The plan's truth "at least one second apart, however long a cache read or a sign-in took" holds for the cache read and the sign-in, not for this. Closing it needs a longer `PX` than the 1000 that A-05 fixes; not changed here.
- **The cases (b) and (c) of the relay become rare.** The repeat now goes out only when more than a second has passed between taking the first slot and asking for the second (the 401 answer plus the renewal). A faster renewal, including a token the status push had just renewed, is recorded as a failed position `http_401` (case (a)), which starts the renewal pause and can show `Last error: http_401.` until the next position is delivered.

## Provisional owner choices

- The slot is taken right before each request, so a position can be dropped as `slot_busy` after its token was read.
- The repeat after a refused token happens only when a slot is free, which in practice means when the renewal took longer than a second; otherwise the next position uses the new token.
- A deployment without Upstash sends nothing.
- A 3xx answer is never followed and is stored as `redirect`, which the booking view can show as "Last error: redirect."

No new or changed on-screen sentence. `redirect` is a new failure code inside the existing sentence.

## For plan 101-23

In owner words:

1. We wait for our turn immediately before each message to GNet. A position whose turn is taken is thrown away, even though everything else was ready.
2. When GNet refuses our login key, we get a new one but usually do not resend that position. It is resent only if more than a second has passed; otherwise the next position, about 30 seconds later, uses the new key.
3. Without the Upstash service no position is sent at all.
4. If GNet's address answers "moved elsewhere", we do not follow it. The booking view shows "Last error: redirect.", which means the address setting needs checking.

Lines of `101-OWNER-ACTIONS.md` to check:

- Item 24 (lines 208-215): "the site signed in again and the repeat succeeded" now happens only when the repeat got a slot.
- Item 27 (lines 228-234): "the only repeat is after a refused token" needs "and only when a slot is free".
- Item 12 (lines 124-129) is still true.
- The `redirect` code and the limit of the slot (Known limits) are not on the page yet.

## Issues Encountered

None.

## Known Stubs

None.

## Threat Flags

None: the slot, the repeat and the redirect are in the plan's threat model.

## User Setup Required

None.

## Next Phase Readiness

- Plan 101-17 can follow; the relay, the route and the database were not changed here.
- STAT-08 is shared with the remaining gap plans and is not marked complete.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*

## Self-Check: PASSED

- Files present: `lib/gnet-position.ts`, `tests/gnet-position.test.ts`, this summary.
- Commits present: `cca165ad`, `ec9b0da7`, `1b9715f1`, `1bb49738`, `f6a8b699`.
