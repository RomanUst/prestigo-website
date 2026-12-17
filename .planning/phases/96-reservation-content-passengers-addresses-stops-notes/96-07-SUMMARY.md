---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 07
subsystem: api
tags: [gnet, farm-in, webhook, security, contract-test]

requires:
  - phase: 96-01
    provides: "gnet_write_content, gnet_intake_new p_booking.content (migration 109)"
  - phase: 96-02
    provides: "buildReservationContent, leadPassengerColumns, stripUnsafeText, CONTENT_LIMITS, NOTE_SCOPES"
  - phase: 96-03
    provides: "DISPLAY_NOTE_SCOPES in lib/reservation-display.ts"
  - phase: 96-04
    provides: "googleRoutesDistanceKm intermediates option"
provides:
  - "Farm In NEW stores passengers, parts, stops, notes and booked minutes in the one intake RPC (p_booking.content)"
  - "Farm In UPDATE re-writes the content through rpc gnet_write_content (503 on failure)"
  - "QUOTE prices through the stops inside the existing 2.2 s window"
  - "special_requests is NULL for every partner NEW and UPDATE; buildNotes and NOTES_MAX removed"
  - "tests/gnet-content-contract.test.ts: mapper / display / migration 109 contract"
affects: [96-06, 96-08, 96-09, gnet-farmin-route]

actuals:
  tokens: 21000
  tasks: 3
  commits: 3
plan_head_before: c10fe15d25d961dd6a95fc688bccff62483db5ec
plan_head_after: 8240d7b13dfb8293f37822ddc50a63528b2d858a

tech-stack:
  added: []
  patterns:
    - "Sanitize the parsed body (stripUnsafeText) before schema validation so raw_payload and everything derived is clean"
    - "A write that follows a flat update and must not diverge from it answers 503 on failure so the partner retries the idempotent whole"

key-files:
  created:
    - tests/gnet-content-contract.test.ts
  modified:
    - app/api/gnet/farmin/route.ts
    - tests/gnet-farmin.test.ts

key-decisions:
  - "special_requests is written NULL on NEW and UPDATE; the combined partner text is no longer produced (CONTEXT discretion resolved)"
  - "UPDATE content write sits after the not-reopened check and before the price reset, so a refused content write leaves no snapshot and no job"
  - "A stop resolved only through its landmark text is not routed: resolveWaypoint (address or coordinates) decides, an unplaceable stop refuses the QUOTE"

patterns-established:
  - "Contract test reads the latest migration text (latestFunctionBody, latestCheckValues) and compares it with the TypeScript mapper output keys and limits"

requirements-completed: [RECV-04, RECV-05, RECV-06, RECV-07, NOTE-01]

coverage:
  - id: D1
    description: "NEW sends content (3 passengers, parts, 2 stops, notes of every scope, booked_minutes 150) in one intake call with special_requests null and hours 3"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin NEW content (RECV-04..07, NOTE-01, D-03)"
        status: pass
    human_judgment: false
  - id: D2
    description: "NUL and lone surrogates cleaned before validation; 9 passengers on business accepted; 20 stops accepted, 21 refused; logs carry no partner text"
    requirement: "RECV-06"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#content (T-96-18) / (D-03) / (RECV-06) / (T-96-21)"
        status: pass
    human_judgment: false
  - id: D3
    description: "UPDATE calls gnet_write_content once between the flat update and the snapshot; failed or rejected write answers 503 with nothing queued; cancelled booking never reaches it"
    requirement: "RECV-05"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#update content"
        status: pass
    human_judgment: false
  - id: D4
    description: "QUOTE routes through the stops in payload order; an unplaceable stop refuses without calling Google; hourly ignores stops"
    requirement: "RECV-06"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin QUOTE through stops"
        status: pass
    human_judgment: false
  - id: D5
    description: "NOTE_SCOPES, display scopes, left() clamps, 106 CHECK limits and content keys tied to migration 109"
    requirement: "NOTE-01"
    verification:
      - kind: unit
        ref: "tests/gnet-content-contract.test.ts"
        status: pass
    human_judgment: false
  - id: D6
    description: "Behaviour against the live database (real gnet_intake_new / gnet_write_content with a real GNet robot payload)"
    verification: []
    human_judgment: true
    rationale: "Tests mock the RPCs; plan 96-06 applies migration 109 and the post-deploy robot checks prove the live path"

duration: 25min
completed: 2026-12-17
status: complete
---

# Phase 96 Plan 07: Farm In writes the reservation content Summary

**The Farm In route now stores everything a partner sends: a NEW carries passengers, address parts, stops, notes and the exact booked minutes inside the one intake RPC, an UPDATE re-writes them through `gnet_write_content`, a QUOTE prices through the stops, and the combined `special_requests` text is retired.**

## Performance

- **Duration:** about 25 min
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files:** 3 (1 created, 2 modified)

## Accomplishments

- `stripUnsafeText` runs on the body right after `req.json()`, before `GnetPayloadSchema.safeParse`, so a NUL or lone surrogate is removed from `raw_payload` and the content instead of making the intake raise forever (T-96-18).
- NEW: `content = buildReservationContent(parsed.data)` goes under `p_booking.content`; `special_requests: null`; `client_*` from `leadPassengerColumns` (first passenger, first phone, placeholders only for missing values). `hours` is still `ceil(minutes/60)`; the exact minutes travel as `content.booked_minutes`. No fetch, no pricing config, same reply shape.
- UPDATE: flat update has `special_requests: null` and the lead columns; `rpc('gnet_write_content', { p_booking_id, p_content })` runs after the not-reopened check and before the price reset, snapshot and job. A DB error or a rejected call answers HTTP 503 `Internal error (update)` and logs only `update content failed code=...`. Office visibility switches are kept by the SQL writer (D-08); the route adds nothing.
- QUOTE: every stop goes through `resolveWaypoint` in payload order; one unplaceable stop gives `Price not available right now` without a Google call; resolved stops are passed as `intermediates` to the one Google call inside the 2.2 s window. Hourly quotes ignore stops.
- `buildNotes` and `NOTES_MAX` deleted.
- `tests/gnet-content-contract.test.ts`: `NOTE_SCOPES` equals the live `booking_notes_scope_check` list; `DISPLAY_NOTE_SCOPES` equals `NOTE_SCOPES`; every text `CONTENT_LIMITS` value appears as `left(btrim(t.e->>'key'), N)` in `gnet_write_content` and fits the migration 106 column CHECKs; every key the mapper emits (top level, passenger, part, stop, note) is read by the writer.

## Task Commits

1. **Task 1 (tracer): NEW content in the intake call, special_requests null** - `ee65b073` (security)
2. **Task 2: UPDATE re-writes content, 503 on failure, buildNotes removed** - `da573fa2` (security)
3. **Task 3: QUOTE through stops + contract test** - `8240d7b1` (security)

## Verification

- `npx vitest run tests/gnet-*.test.ts tests/status-writers-gate.test.ts`: 18 files, 502 passed (includes tests/gnet-farmin.test.ts, gnet-content-contract, gnet-reservation-content, gnet-farmin-latency-script, gnet-geo).
- Mutation check: removing `stripUnsafeText` from the route makes the T-96-18 test fail.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the route, the lib files or the touched tests. `npx eslint --quiet` on the three files: clean.
- Scoped quality checks were run by hand (tsc, eslint, no `€` literal, no secrets staged, explicit paths only) instead of the full `verify` skill, because the orchestrator runs the full suite after the wave.
- Not run: the real RPCs (no Supabase access in the executor).

## Deviations from Plan

### Auto-fixed / judgment calls

**1. [Rule 3 - test harness] serveUpdate now answers rpc**
- **Issue:** the UPDATE branch now calls `supabase.rpc`, and `mockRpc` returned `undefined` in the UPDATE tests, which my defensive code treats as a failed write.
- **Fix:** `serveUpdate` installs a `mockRpc` implementation for `gnet_write_content` and records call order (`flat`, `content`, `reset`, `snapshot`, `enqueue`). The two existing order assertions were updated to the new full order.
- **Files:** tests/gnet-farmin.test.ts (in plan list).

**2. [Judgment] Contract and QUOTE assertions observe Google through the fetch body**
- The route tests stub global `fetch`, so "googleRoutesDistanceKm called with intermediates" is asserted on the request body `intermediates` array (length and order) plus a source check of the call site.

**3. [Process] Branch namespace check skipped**
- The orchestrator pinned the run to `docs/96-context`; protected-branch check holds.

None of these change a requirement.

## Observations for the orchestrator (not changed here)

- **Landmark-only stops:** `resolveWaypoint` (lib/gnet-geo.ts, plan 96-04) resolves a stop from coordinates or `address` only. A stop that has just a `landmark` text is therefore treated as unplaceable and refuses the QUOTE with `Price not available right now` (never a guessed price). If the robot sends landmark-only stops in QUOTEs, extend `resolveWaypoint` to fall back to the landmark; the plan wording ("address, landmark or coordinates") suggests that may have been intended.
- **`stripUnsafeText` and `__proto__` keys:** it copies objects with `out[key] = ...` (lib/gnet-farmin-schema.ts, plan 96-02). A JSON body with an own `"__proto__"` key sets the prototype of that copy instead of creating a key. It is not global pollution and zod ignores inherited keys, so I left it; a `Object.defineProperty` copy would close it if desired.
- **Live smoke needed (96-06 / post-deploy):** the first real NEW exercises `gnet_intake_new` with `p_booking.content`; migration 109 must be applied before this route is deployed, otherwise an unknown `content` key is ignored by the old function but an UPDATE would call a function that does not exist and answer 503.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-96-18..21 mitigated and tested).

## Self-Check: PASSED

- Files present: app/api/gnet/farmin/route.ts, tests/gnet-farmin.test.ts, tests/gnet-content-contract.test.ts.
- Commits ee65b073, da573fa2, 8240d7b1 present on `docs/96-context`; `buildNotes` / `NOTES_MAX` absent from the route.
