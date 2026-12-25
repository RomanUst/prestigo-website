---
phase: 98-chauffeur-vehicle-closing-charges
plan: 09
subsystem: api
tags: [driver, stops, geolocation, security, headers, rpc]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: migration 115 (public.driver_mark_stop, public.booking_stop_marks); written in 98-03, live apply is plan 98-17
provides:
  - strict stop_mark request variant on the driver progress route schema
  - lib/stop-marks.ts (parseStopGeo, markStop, loadStopMarksForDriver, DriverStopMarkView)
  - stop_mark branch of POST /api/driver/trip/[token]/progress
  - Permissions-Policy geolocation=(self) on /driver/:path* only
affects: [98-13, 98-16, 98-17]

actuals:
  tokens: 14000
  tasks: 2
  commits: 2
plan_head_before: bba023c5f00cf5e31c67ad4a2bc3ea1a40470013
plan_head_after: f29c68f504fadf1a3d6b75c1d75b27bb585d45cb

tech-stack:
  added: []
  patterns:
    - "A bad position is dropped, never refused: geo is z.unknown() in the schema and parseStopGeo returns null, so the mark is still sent without coordinates (D-16)"
    - "No time on the wire: the request variant is strict, the RPC has no time parameter, so the only time is the server now()"
    - "Answers and logs carry times and booleans only; the only logged value on failure is the database error code"

key-files:
  created:
    - lib/stop-marks.ts
    - tests/driver-stop-marks.test.ts
  modified:
    - lib/driver-trip-step.ts
    - app/api/driver/trip/[token]/progress/route.ts
    - next.config.ts
    - tests/next-config-headers.test.ts

key-decisions:
  - "geo needs all three of lat, lng and accuracy to count as a position; a position without an accuracy is dropped (the plan's must_haves list all three)"
  - "bad_event from the RPC (unreachable through the strict schema) answers 400 Invalid payload; any other unknown RPC answer is 500 update_failed"
  - "The RPC error log prints only error.code, so no request value can reach a log line"
  - "The driver Permissions-Policy is added to the existing /driver/:path* entry (listed after the global one), so /driver/sw.js and the manifest also carry it; no new header entry"

requirements-completed: [STAT-06]

coverage:
  - id: D1
    description: "stop_mark request variant: stop 1..20 integer, arrive|leave, optional geo; any other key (time, at, amount) or value is 400 Invalid payload before any Supabase call"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/driver-stop-marks.test.ts (route cases: strict schema, no time parameter reaches the RPC)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Route behaviour: RPC call arguments, saved/replay 200, not_on_board/not_arrived/unknown_stop 409, not_driver 400 invalid_token, RPC error 500 update_failed, 429 before any read with the literal rate-limit key, no coordinate in an answer or log"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/driver-stop-marks.test.ts, tests/driver-trip-progress.test.ts, tests/driver-trip-step.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Geolocation allowed on /driver/* only; every other path (/, /embed, /admin, /manage, /quote, /drivers) keeps geolocation=()"
    requirement: STAT-06
    verification:
      - kind: unit
        ref: "tests/next-config-headers.test.ts (Phase 98 describe, 59 cases in the file)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The stop mark against the live database and a real phone: the RPC on migration 115, the browser permission prompt, the header on the deployed driver pages"
    requirement: STAT-06
    verification: []
    human_judgment: true
    rationale: "Tests use a stand-in service client; migration 115 is not live until plan 98-17, and the header is verified with a live curl -sI after deploy"

duration: 6min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 09: Driver stop marks API and geolocation header Summary

**The driver's "at the stop" and "left the stop" taps now reach migration 115 through the existing token-guarded progress route as one more strict variant: the server stamps the time, a bad or missing position is dropped and the mark is still saved, no coordinate appears in an answer or a log line, and the browser may read its position on /driver/* pages only.**

## Accomplishments

- `driverTripRequestSchema` gains `{action: 'stop_mark', stop: int 1..20, event: 'arrive' | 'leave', geo?: unknown}` as a strict last variant. A `time`, `at` or `amount` key, a stop of 0 or 21, a fractional or string stop, or an event like `stay` is a 400 `Invalid payload` before any database call.
- `lib/stop-marks.ts`:
  - `parseStopGeo(raw)` returns `{lat, lng, accuracy}` only when all three are finite numbers in range (lat -90..90, lng -180..180, accuracy 0..100000), else `null`; extra fields are dropped.
  - `markStop` calls `rpc('driver_mark_stop', {p_assignment_id, p_stop, p_event, p_lat, p_lng, p_accuracy})` with the trip's assignment id and maps the answer: `saved` -> 200 `{ok, stop, arrivedAt, leftAt, arrivalPosition, leavePosition}`; `replay` -> same plus `replay: true`; `not_on_board` / `not_arrived` / `unknown_stop` -> 409 `{error}`; `not_driver` -> 400 `invalid_token`; RPC error or an unexpected answer -> 500 `update_failed`.
  - `loadStopMarksForDriver(supabase, bookingId)` returns `[{position, arrivedAt, leftAt, hasArrivalPosition, hasLeavePosition}]`, times and booleans only, `[]` on error (ready for the driver sheet, plan 98-13).
- The progress route adds `case 'stop_mark'`; it keeps the body-size guard, the literal `'/api/driver/trip/progress'` rate-limit key, the uuid token check, `hasTripIdentity`, and still has no `bookings` query. The header comment records the new variant.
- `next.config.ts`: the existing `/driver/:path*` entry now also sets `Permissions-Policy: camera=(), microphone=(), geolocation=(self)`. It is listed after the global entry, so it wins for `/driver/*`; the global value `geolocation=()` and every other entry are unchanged. `geolocation=(self)` appears once in the file.

## Task Commits

1. **Task 1 (tracer): schema variant, route branch, RPC wrapper, answers** - `5200bead` (security)
2. **Task 2: geolocation on the driver pages only** - `f29c68f5` (security)

## Tracer gate

The tracer `<verify>` (`npx vitest run tests/driver-stop-marks.test.ts tests/driver-trip-step.test.ts tests/driver-trip-progress.test.ts`, automated only) was green (139 tests) after the task. Logged: "Tracer verified end-to-end - expanding". The wider grep-related set (7 files, 307 tests) was also green.

## Verification run

- `npx vitest run tests/driver-stop-marks.test.ts tests/driver-trip-step.test.ts tests/driver-trip-progress.test.ts` - 139 passed.
- `npx vitest run tests/next-config-headers.test.ts` - 59 passed.
- Tests that mention the progress route or the step module (`driver-no-show`, `driver-trip-cash`, `payments-engine-gates`, `payments-policy-lifecycle` and the three above) - 307 passed.
- `npx eslint --quiet` on every changed file - clean. `npx tsc --noEmit` filtered to the touched files - no errors.
- `grep -nE "console\.(log|error|warn)\(.*(lat|lng|accuracy)" lib/stop-marks.ts` prints nothing.
- The full vitest run and full tsc are left to the orchestrator between waves, as instructed.

## Prohibition check (STAT-06)

"MUST NOT accept a time from the driver's phone for a mark": verified by test. The strict schema rejects `time` and `at`, and the RPC arguments are exactly `p_assignment_id, p_stop, p_event, p_lat, p_lng, p_accuracy` (a test asserts the key list), with a source gate that no `p_time`, `p_at`, `p_arrived_at` or `p_left_at` appears in `lib/stop-marks.ts`.

## Deviations from Plan

None - plan executed as written.

## Auth gates

None.

## Known Stubs

None. `loadStopMarksForDriver` has no caller yet by design; plan 98-13 wires it into the driver sheet.

## Threat Flags

None. The only new surface is the one the plan's threat model covers (T-98-26 to T-98-29); the CSRF prefix `/api/driver/trip` in `middleware.ts` is unchanged and still covers the route.

## PENDING for the orchestrator

- ORCHESTRATOR_MCP_REQUIRED: migration 115 must be live (plan 98-17) before a real mark can be saved; until then the RPC answers an error and the route answers 500 `update_failed`.
- After deploy: `curl -sI https://rideprestigo.com/driver/rides` should show `permissions-policy: camera=(), microphone=(), geolocation=(self)`, and `curl -sI https://rideprestigo.com/` should still show `geolocation=()`.

## Self-Check: PASSED

- lib/stop-marks.ts, tests/driver-stop-marks.test.ts: found
- commits 5200bead and f29c68f5: found on docs/97-context
